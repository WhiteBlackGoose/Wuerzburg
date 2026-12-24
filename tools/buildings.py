"""Würzburg CityGML / DOM20 -> 500 m WebGL chunks. See main() for CLI.

All geometry here is (east, south, height) in metres, i.e. a LEFT handed
basis. Only the normal components are written in shader (east, up, south)
order. Source rings need no duplicate closing vertex after ingestion.
"""

import os

# Prevent nested BLAS thread pools inside the ten geometry workers.
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import json
import math
import multiprocessing as mp
from pathlib import Path
import re
import time
import zlib

from lxml import etree
import mapbox_earcut as ear
import numpy as np
from numba import njit
import rasterio
from rasterio.warp import transform
import scipy.ndimage as ndi
import shapely as sh
from shapely import Polygon, LineString

VERT = np.dtype(
    [
        (name, fmt)
        for name, fmt in (
            s.split(":")
            for s in (
                "x:<i2 z:<i2 y:<u2 seed:<u2 nx:i1 ny:i1 nz:i1 kind:u1 "
                "u:<u2 v:<u2 len:<u2 eave:<u2 class:u1 floors:u1 flags:u1 spare:u1"
            ).split()
        )
    ]
)
assert VERT.itemsize == 24
QUAD = np.array([[0, 1, 2], [0, 2, 3]])
ORIGIN = np.array([567000.0, 5516000.0, 0.0])
SCALE = np.array([1.0, -1.0, 1.0])
EMPTY = np.empty((0, 3, 3))
GID = "{http://www.opengis.net/gml}id"


def polygons(g):
    if not g.is_empty:
        if g.geom_type == "Polygon":
            yield g
        elif hasattr(g, "geoms"):
            for child in g.geoms:
                yield from polygons(child)


def rings(p):
    return [np.asarray(r.coords)[:-1, :2] for r in (p.exterior, *p.interiors)]


def indices(a, ends):
    return ear.triangulate_float64(a, np.asarray(ends, np.uint32)).reshape(-1, 3)


def triangulate(rs):
    a = np.concatenate(rs)
    ix = indices(a[:, :2], np.cumsum(list(map(len, rs))))
    # earcut's 2D winding is positive, up is negative
    return a[ix[:, ::-1]]


def join(arrays):
    return np.concatenate(arrays) if arrays else EMPTY


def surfaces(b, tag):
    for surface in b.iter("{*}" + tag + "Surface"):
        for p in surface.iter("{*}Polygon"):
            rs = []
            for r in p.iter("{*}LinearRing"):
                s = r.findtext("{*}posList") or " ".join(v.text for v in r.iter("{*}pos"))
                a = (np.fromstring(s, sep=" ").reshape(-1, 3) - ORIGIN) * SCALE
                if len(a) > 1 and (a[0] == a[-1]).all():
                    a = a[:-1]
                if len(a) >= 3:
                    rs.append(a)
            if rs:
                yield rs


def parse_tile(path):
    records = []
    for _, b in etree.iterparse(
        str(path),
        events=("end",),
        tag="{*}Building",
        huge_tree=True,
        resolve_entities=False,
        no_network=True,
    ):
        # Descendant search includes all BuildingParts in this one seed.
        walls = list(surfaces(b, "Wall"))
        roof = join([triangulate(rs) for rs in surfaces(b, "Roof")])
        ground = list(surfaces(b, "Ground"))
        if (walls or len(roof)) and (ground or len(roof)):
            ps = [Polygon(r[0][:, :2], [a[:, :2] for a in r[1:]]) for r in ground]
            if not ps:
                ps = [Polygon(t[:, :2]) for t in roof]
            fp = (
                ps[0]
                if len(ps) == 1
                else sh.union_all([p if p.is_valid else p.buffer(0) for p in ps])
            )
            if not fp.is_valid:
                fp = fp.buffer(0)
            if not fp.is_empty:
                base = b.findtext('.//{*}stringAttribute[@name="HoeheGrund"]/{*}value')
                if not base:
                    base = min(
                        (rs[0][:, 2].min() for rs in ground or walls),
                        default=roof[:, :, 2].min(initial=999),
                    )
                key = b.get(GID) or str(zlib.crc32(fp.wkb))
                # A composite Building may have a separate ground datum per
                # part. Retain all contact points, independent of ring order.
                if len(ground) > 1:
                    base = (float(base), set(tuple(v) for rs in ground for r in rs for v in r))
                else:
                    base = float(base)
                records.append(
                    (
                        key,
                        fp,
                        base,
                        b.findtext(".//{*}function", ""),
                        b.findtext(".//{*}roofType", ""),
                        roof,
                        walls,
                    )
                )
        parent = b.getparent()
        b.clear()
        while b.getprevious() is not None:
            del parent[0]
    return records


# Only files complete at startup are eligible throughout the run.
@lru_cache(maxsize=32)
def dem(i, j):
    p = TILES.get(("dgm", i, j))
    if p:
        with rasterio.open(p) as ds:
            return ds.read(1)


@lru_cache(maxsize=8)
def dom(i, j):
    p = TILES.get(("dom", i, j))
    if p:
        return rasterio.open(p)


def window(x, z, w, h):
    """Integer pixel window, seamless across km boundaries."""
    a = np.full((h, w), np.nan, "f")
    for i in range(x // 5000, (x + w - 1) // 5000 + 1):
        for j in range(z // 5000, (z + h - 1) // 5000 + 1):
            ds = dom(i, j)
            if ds is None:
                continue
            u, v = i * 5000 - x, j * 5000 - z
            left, t, r, b = max(0, u), max(0, v), min(w, u + 5000), min(h, v + 5000)
            a[t:b, left:r] = ds.read(1, window=((t - v, b - v), (left - u, r - u)))
    a[(a < 50) | (a > 900)] = np.nan
    return a


def terrain(p, default):
    x, z = np.floor(p).astype(int).T
    i, j = x // 1000, z // 1000
    a = np.full(len(p), default, dtype=float)
    for k in np.unique(i * 100 + j):
        m = i * 100 + j == k
        f = m.argmax()
        tile = dem(i[f], j[f])
        if tile is not None:
            vals = tile[z[m] % 1000, x[m] % 1000]
            a[m] = np.where((vals > 50) & (vals < 900), vals, default)
    return a


@njit
def roof_height(tris, p):
    h = np.full(len(p), -1.0)
    for t in tris:
        x, z, y = t[0]
        u, v, w = t[1] - t[0]
        s, r, q = t[2] - t[0]
        det = u * r - v * s
        if abs(det) < 1e-10:
            continue
        for i in range(len(p)):
            dx, dz = p[i, 0] - x, p[i, 1] - z
            a, b = (dx * r - dz * s) / det, (dz * u - dx * v) / det
            if a >= -1e-6 and b >= -1e-6 and a + b <= 1.000001:
                h[i] = max(h[i], y + a * w + b * q)
    return h


@njit
def raster_roof(tris, x0, z0, h, w):
    out = np.zeros((h, w), np.float32)
    facet = np.full((h, w), -1, np.int32)
    for k, t in enumerate(tris):
        x, z, y = t[0]
        u, v, d = t[1] - t[0]
        s, r, q = t[2] - t[0]
        det = u * r - v * s
        if abs(det) < 1e-10:
            continue
        left = max(0, int(np.floor((min(x, x + u, x + s) - x0) * 5)))
        right = min(w, 1 + int(np.ceil((max(x, x + u, x + s) - x0) * 5)))
        top = max(0, int(np.floor((min(z, z + v, z + r) - z0) * 5)))
        bottom = min(h, 1 + int(np.ceil((max(z, z + v, z + r) - z0) * 5)))
        for j in range(top, bottom):
            dz = z0 + j * 0.2 - z
            for i in range(left, right):
                dx = x0 + i * 0.2 - x
                a, b = (dx * r - dz * s) / det, (dz * u - dx * v) / det
                if a >= -1e-7 and b >= -1e-7 and a + b <= 1.0000001:
                    val = y + a * d + b * q
                    if val > out[j, i]:
                        out[j, i] = val
                        facet[j, i] = k
    return out, facet


def residual(fp, roof):
    if not len(roof):
        return 0, None
    x, z, r, b = fp.bounds
    x, z, r, b = (
        math.floor(x * 5) - 2,
        math.floor(z * 5) - 2,
        math.ceil(r * 5) + 3,
        math.ceil(b * 5) + 3,
    )
    w, h = r - x, b - z
    if not any(
        ("dom", i, j) in TILES
        for i in range(x // 5000, (r - 1) // 5000 + 1)
        for j in range(z // 5000, (b - 1) // 5000 + 1)
    ):
        return 0, None
    data = window(x, z, w, h)
    if not np.isfinite(data).any():
        return 0, None
    start = np.array([x + 0.5, z + 0.5]) * 0.2
    surf, facet = raster_roof(roof, *start, h, w)
    inside = sh.contains_xy(
        fp.buffer(-0.25, quad_segs=2),
        start[0] + np.arange(w) * 0.2,
        start[1] + np.arange(h)[:, None] * 0.2,
    )
    valid = inside & (surf > 0) & np.isfinite(data)
    delta = data - surf
    sample = delta[valid]
    if len(sample) < 7:
        return 0, None
    low, med, high = np.percentile(sample, [25, 50, 75])
    if abs(med) > 6:
        return 0, "mismatch"
    offset = float(med) if 0.25 <= abs(med) <= 4 and high - low < 0.85 else 0.0
    surf += offset
    delta -= offset
    delta[(surf <= 0) | ~np.isfinite(delta)] = -100.0
    smooth = ndi.median_filter(delta, size=3)
    return offset, (start, valid, surf, facet, delta, smooth)


def classify(code, fp, roof, base):
    f = code.split("_")[-1]
    if isinstance(base, tuple):
        base = base[0]
    height = roof[:, :, 2].max(initial=base) - base
    if (
        f in ("3038", "3041", "3042", "3043", "3046", "3048")
        or LANDMARKS.query(fp.representative_point(), predicate="within").size
    ):
        return 2
    if f.startswith("1") and code.startswith("31001"):
        return 0
    if f in ("2461", "2463", "2465", "2523", "2072") or (
        f in ("2000", "9998") and (height < 4.6 or fp.area < 30 or fp.area > 1200)
    ):
        return 3
    return 1


class Mesh:
    """Batches of triangles with per-vertex shader parameters."""

    def __init__(self, key, cls):
        self.seed = zlib.crc32(key.encode()) & 65535
        self.cls = cls
        self.parts = []
        self.count = 0

    def add(self, tris, kind, uv=None, length=0, eave=0, floors=0, flags=0):
        if not len(tris):
            return
        a = np.empty((len(tris), 3, 12))
        a[:, :, :3] = tris
        a[:, :, 3:] = (self.seed, kind, 0, 0, length, eave, self.cls, floors, flags)
        if uv is not None:
            a[:, :, 5:7] = uv
        self.parts.append(a)
        self.count += len(tris) * 3


def pack(parts, cx, cz):
    if not parts:
        return np.empty(0, VERT)
    a = np.concatenate(parts)
    p = a[:, :, :3]
    coords = np.rint((p - [cx, cz, 0]) * 50)

    # Quantization can collapse or invert slivers. Compute the actual GPU
    # normals after snapping and discard those faces in both LODs.
    def normals(q):
        return np.cross(q[:, 2] - q[:, 0], q[:, 1] - q[:, 0])

    n = normals(coords)
    ok = np.einsum("ij,ij->i", n, normals(p)) > 0
    ok &= ~np.isin(a[:, 0, 4], [0, 3, 5]) | (n[:, 2] > 0)
    ok &= (a[:, 0, 4] != 6) | (n[:, 2] < 0)
    ok &= ~((a[:, 0, 4] == 1) & (np.hypot(n[:, 0], n[:, 1]) < 1))
    n = n[ok]
    n *= 127 / np.linalg.norm(n, axis=1)[:, None]
    p = coords[ok].reshape(-1, 3)
    a = a[ok].reshape(-1, 12)
    out = np.zeros(len(a), VERT)
    if np.any(abs(p[:, :2]) > 32767) or np.any((p[:, 2] < 0) | (p[:, 2] > 65535)):
        raise ValueError(f"chunk {cx},{cz} overflows vertex coordinate range")
    out["x"], out["z"], out["y"] = p.T
    out["nx"], out["nz"], out["ny"] = np.rint(n).repeat(3, axis=0).T
    for name, i in zip(("seed", "kind", "class", "floors", "flags"), (3, 4, 9, 10, 11)):
        out[name] = a[:, i]
    out["u"], out["v"], out["len"], out["eave"] = np.rint(a[:, 5:9] * 50).clip(0, 65535).T
    return out


def facades(walls):
    # The signed area vector of each CityGML exterior ring points out.
    # Its horizontal tangent points right as viewed from the street.
    groups = []
    endpoints = defaultdict(list)
    for rs in walls:
        r = rs[0]
        nxt = np.roll(r, -1, axis=0)
        t = (r[:, :2] - nxt[:, :2]).T @ (r[:, 2] + nxt[:, 2] - 2 * r[0, 2])
        size = math.hypot(*t)
        if size < 0.001:
            continue
        t /= size
        u = r[:, :2] @ t
        p, q = r[u.argmin(), :2], r[u.argmax(), :2]
        if (q - p) @ t < 0.018:
            continue
        keys = [tuple(np.rint(v * 100).astype(int)) for v in (p, q)]
        matches = []
        for key in keys:
            for g in endpoints[key]:
                if (
                    g[1]
                    and t @ g[0] > 0.99985
                    and all(abs((x - g[2]) @ g[3]) < 0.045 for x in (p, q))
                ):
                    if all(m is not g for m in matches):
                        matches.append(g)
        if matches:
            g = matches[0]
            g[1].append(rs)
            for other in matches[1:]:
                g[1].extend(other[1])
                other[1].clear()
                for k in other[4]:
                    endpoints[k].append(g)
                g[4].extend(other[4])
        else:
            g = [t, [rs], p, np.array([-t[1], t[0]]), []]
            groups.append(g)
        for key in keys:
            endpoints[key].append(g)
            g[4].append(key)
    for t, faces, _, normal, _ in groups:
        if faces:
            pts = np.concatenate([r[0][:, :2] for r in faces])
            u = pts @ t
            a, b = pts[u.argmin()], pts[u.argmax()]
            length = math.hypot(*(b - a))
            if length > 0.018:
                yield faces, a, (b - a) / length, length, normal


@njit
def top_line(r, u):
    heights = np.full(len(u), -1.0)
    for j in range(len(r)):
        x, y = r[j - 1]
        s, t = r[j]
        if s == x:
            continue
        for k in range(len(u)):
            f = (u[k] - x) / (s - x)
            if 0 <= f <= 1:
                heights[k] = max(heights[k], y + f * (t - y))
    return heights


def make_walls(mesh, walls, fp, ground, shift, neighbours, stats):
    contact = None
    if isinstance(ground, tuple):
        ground, contact = ground
    groups = list(facades(walls))
    if not groups:
        return
    # One terrain lookup batch per building. Midpoint samples don't hit
    # the neighbours on either side of short return walls.
    probes = []
    for faces, a, t, length, n in groups:
        count = max(3, math.ceil(length / 0.65))
        u = (np.arange(count) + 0.5) * (length / count)
        probes.append((u, a + u[:, None] * t + n * 0.055))
    levels = terrain(np.concatenate([p for _, p in probes]), ground)
    pos = 0
    for (faces, a, t, length, n), (u, p) in zip(groups, probes):
        level = levels[pos : pos + len(u)]
        pos += len(u)
        foot = float(level.min())
        # Correct reversed source faces when the footprint gives an
        # unambiguous answer. Interior stepped walls keep their winding.
        mid = a + t * (length / 2)
        if sh.contains_xy(fp, *(mid + n * 0.06)) and not sh.contains_xy(fp, *(mid - n * 0.06)):
            a, t, n = a + t * length, -t, -n
            p = a + u[:, None] * t + n * 0.055
        items = []
        top = np.full_like(u, -1.0)
        eave = math.inf
        for rs in faces:
            xyz = np.concatenate(rs)
            low = abs(xyz[:, 2] - ground) < 0.06
            if contact:
                low |= np.array([tuple(v) in contact for v in xyz])
            # Preserve elevated party walls between different roof planes.
            if not low.any() and xyz[:, 2].min() <= ground + 0.4:
                low = xyz[:, 2] <= xyz[:, 2].min() + 0.02
            xyz[~low, 2] += shift
            if low.all():
                continue
            eave = min(eave, xyz[~low, 2].min())
            uv = np.column_stack((((xyz[:, :2] - a) @ t).clip(0, length), xyz[:, 2]))
            if neighbours:
                top = np.maximum(top, top_line(uv[: len(rs[0])], u))
            items.append((xyz, uv, low, rs))
        if not items:
            continue
        flag = 0
        if neighbours:
            other = np.full_like(u, -1.0)
            for tris, offset in neighbours:
                other = np.maximum(other, roof_height(tris, p) + offset)
            if (top > 0).all() and (other >= top - 0.025).all():
                stats["hidden"] += 1
                continue
            covered = np.clip((other - foot) / np.maximum(top - foot, 0.1), 0, 1)
            flag = int(covered.mean() > 0.87)
            stats["party"] += flag

        eh = max(0, eave - foot)
        floors = max(1, min(100, round(eh / (3.15 if mesh.cls == 0 else 3.6))))
        for xyz, uv, low, rs in items:
            # Keep a row at v=0 so the buried skirt does not stretch
            # windows. Add it only under ground-contact edges.
            skirt = []
            size = len(rs[0])
            if low.any():
                base = min(foot, xyz[~low, 2].min() - 0.025)
                xyz[low, 2] = uv[low, 1] = base
                bottom = min(base, foot) - 1.5
                for j in range(size):
                    k = (j + 1) % size
                    if low[j] and low[k] and abs(uv[j, 0] - uv[k, 0]) > 0.01:
                        left, r = (j, k) if uv[j, 0] < uv[k, 0] else (k, j)
                        quad = xyz[[left, r, r, left]]
                        quad[:2, 2] = bottom
                        skirt.append((quad[QUAD], uv[[left, r, r, left]][QUAD]))
            ix = indices(uv, np.cumsum(list(map(len, rs))))
            uv[:, 1] = np.maximum(0, uv[:, 1] - foot)
            mesh.add(xyz[ix], 1, uv[ix], length, eh, floors, flag)
            for tris, coords in skirt:
                coords[:, :, 1] = 0
                mesh.add(tris, 1, coords, length, eh, floors, flag)
        stats["merged"] += len(faces) - 1


# Marching squares at the half-value of a binary component. Emit a closed
# chain per boundary using doubled integer coordinates. The two ambiguous
# cases preserve foreground 4-connectivity, as in scipy.ndimage.label.
@njit
def march(mask):
    h, w = mask.shape
    stride = 2 * w + 1
    links = np.full((2 * h + 1) * stride, -1, np.int32)
    for j in range(h + 1):
        for i in range(w + 1):
            a = j > 0 and i > 0 and mask[j - 1, i - 1]
            b = j > 0 and i < w and mask[j - 1, i]
            c = j < h and i < w and mask[j, i]
            d = j < h and i > 0 and mask[j, i - 1]
            if a == b == c == d:
                continue
            k = 2 * j * stride + 2 * i
            e = (k - stride, k + 1, k + stride, k - 1)
            v = (a, b, c, d)
            for edge in range(4):
                if v[edge] and not v[(edge + 1) % 4]:
                    m = (edge - 1) % 4
                    while v[m]:
                        m = (m - 1) % 4
                    links[e[edge]] = e[m]
    pts = np.empty((len(links), 2), np.float64)
    ends = []
    count = 0
    for i in range(len(links)):
        if links[i] < 0:
            continue
        j = i
        while links[j] >= 0:
            pts[count, 0] = (j % stride - 1) * 0.1
            pts[count, 1] = (j // stride - 1) * 0.1
            count += 1
            k = links[j]
            links[j] = -1
            j = k
        ends.append(count)
    return pts[:count], ends


def contour(mask, origin):
    pts, ends = march(mask)
    pts += origin
    rs = [pts[i:j] for i, j in zip([0] + ends, ends)]
    return Polygon(rs[0], rs[1:])


def extrusion(rs, low, high):
    # Outer CCW and inner CW in x,z: with this ordering a bottom edge
    # followed by an upward edge faces inward, so reverse that edge.
    sides = []
    for i, r in enumerate(rs):
        b = np.column_stack((r, low(r)))
        t = np.column_stack((r, high(r)))
        q = np.stack((np.roll(b, -1, axis=0), b, t, np.roll(t, -1, axis=0)), 1)
        if sh.is_ccw(sh.LinearRing(r)) == (i != 0):
            q = q[:, ::-1]
        sides.append(q[:, QUAD].reshape(-1, 3, 3))
    return join(sides)


def direction(facet, roof, point, edges):
    # A pitched facet's contours follow its eave. Flat panels use the
    # building direction (not arbitrary interior triangulation diagonals).
    v = roof[facet]
    n = np.cross(v[1] - v[0], v[2] - v[0])
    t = np.array([n[1], -n[0]])
    length_n = math.hypot(*t)
    if length_n > abs(n[2]) * 0.12:
        t /= length_n
    else:
        origins, vec, length = edges
        at = np.clip(np.sum((point - origins) * vec, axis=1), 0, length)
        delta = origins + at[:, None] * vec - point
        # Prefer meaningful eaves to tiny survey segments at corners.
        dist = np.sum(delta**2, axis=1) + np.maximum(0, 1.5 - length) ** 2
        t = vec[dist.argmin()]
    return np.array([t, [-t[1], t[0]]]).T


def regularize(poly, axes):
    pts = np.asarray(poly.exterior.coords)[:-1] @ axes
    lo, hi = pts.min(0), pts.max(0)
    # First try the exact enclosing box, then a trimmed box to ignore
    # small attached pixels / outliers. Compare actual polygon IoU.
    rect = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])
    if poly.area > 0.72 * np.prod(hi - lo):
        return Polygon((lo + rect * (hi - lo)) @ axes.T), True
    if len(pts) > 24 and poly.area > 0.50 * np.prod(hi - lo):
        lo, hi = np.percentile(pts, [4, 96], axis=0)
        box = Polygon((lo + rect * (hi - lo)) @ axes.T)
        common = box.intersection(poly).area
        if common > 0.72 * (poly.area + box.area - common):
            return box, True
    return poly.simplify(0.12), False


def fit_cap(p, y, axes):
    centre = p.mean(0)
    uv = (p - centre) @ axes
    coeff = np.array([np.median(y), 0.0, 0.0, 0.0])
    ridge = -1
    if len(p) > 37 and np.ptp(y) > 0.25:
        X = np.column_stack((np.ones(len(p)), uv))
        err = np.mean((y - coeff[0]) ** 2)
        for k in (-1, 0, 1):
            A = X if k < 0 else np.column_stack((X, abs(uv[:, k])))
            c = np.linalg.lstsq(A, y, rcond=None)[0]
            if np.linalg.norm(c[1:3]) > 1.55 or (k >= 0 and not -2.0 < c[3] < -0.18):
                continue
            mse = np.mean((y - A @ c) ** 2)
            if mse + 0.003 < err * (0.85 if k < 0 else 0.7):
                err, ridge = mse, k
                coeff[: len(c)] = c

    # Limit extrapolation at corners outside the sampled contour.
    bottom, top = y.min() - 0.22, y.max() + 0.22

    def height(a):
        u = (a - centre) @ axes
        return np.clip(coeff[0] + u @ coeff[1:3] + coeff[3] * np.abs(u[:, ridge]), bottom, top)

    return height, ridge, centre


def cap_pieces(poly, axis, c):
    # Clip at the fitted ridge so no cap triangle spans both pitches.
    tangent = np.array([-axis[1], axis[0]])
    a, b = c - tangent * 1000, c + tangent * 1000
    for v in (axis * 1000, -axis * 1000):
        yield from polygons(poly.intersection(Polygon([a, b, b + v, a + v])))


@njit
def seat_edges(roof, r, h, shift):
    # The roof under a long, straight cheek can dip at a valley or a
    # step. Tuck both ends of that edge below the valley without extra
    # visible vertices. Usually there is just one supporting plane.
    for j in range(len(r)):
        a, b = r[j - 1], r[j]
        count = int(math.hypot(b[0] - a[0], b[1] - a[1]) / 0.35)
        if not count:
            continue
        p = np.empty((count, 2))
        for i in range(count):
            f = (i + 1) / (count + 1)
            p[i] = a + f * (b - a)
        y = roof_height(roof, p)
        gap = 0.0
        for i in range(count):
            if y[i] > 0:
                f = (i + 1) / (count + 1)
                gap = max(gap, (1 - f) * h[j - 1] + f * h[j] - y[i] - shift + 0.04)
        h[j - 1] -= gap
        h[j] -= gap
    return h


def fitted_solid(poly, p, y, axes, roof, shift):
    high, k, c = fit_cap(p, y, axes)
    pieces = list(cap_pieces(poly, axes[:, k], c)) if k >= 0 else [poly]
    caps = []
    for piece in pieces:
        rs = rings(piece)
        caps.append(triangulate([np.column_stack((r, high(r))) for r in rs]))
    # Include the cap ridge intersections in the side edges too.
    outline = sh.union_all(pieces) if k >= 0 else poly

    def low(r):
        h = roof_height(roof, r)
        h[h < 0] = y.min() - 1 - shift
        h = np.minimum(h + shift - 0.12, high(r) - 0.08)
        return seat_edges(roof, np.ascontiguousarray(r), h, shift)

    return extrusion(rings(outline), low, high), join(caps)


def tower(p, y, axes, roof, shift):
    """Loft horizontal sections of a tall coherent return. Trim outliers
    separately at each elevation so a weather vane can't widen a spire."""
    uv = (p - p.mean(0)) @ axes
    lo, hi = np.percentile(y, [8, 99.7])
    levels = lo + (hi - lo) * np.array([0, 0.27, 0.54, 0.75, 0.9, 0.98])
    profiles = []
    for h in levels:
        pts = uv[y >= h - 0.12]
        if len(pts) < 4:
            break
        a, b = np.percentile(pts, [1, 99], axis=0)
        size = np.maximum(0.25, b - a + 0.18)
        # Chamfer the section corners according to measured roundness.
        fill = len(pts) * 0.04 / size.prod()
        d = np.clip((0.96 - fill) * 1.6, 0.035, 0.42)
        shape = np.array(
            [[d, 0], [1 - d, 0], [1, d], [1, 1 - d], [1 - d, 1], [d, 1], [0, 1 - d], [0, d]]
        )
        ring = ((shape - 0.5) * size + (a + b) * 0.5) @ axes.T + p.mean(0)
        profiles.append(np.column_stack((ring, np.full(8, h))))
    if len(profiles) < 2:
        return None
    bottom = profiles[0].copy()
    f = roof_height(roof, bottom[:, :2])
    f[f < 0] = lo - 1 - shift
    bottom[:, 2] = np.minimum(lo - 0.1, f + shift - 0.25)
    sides = []
    for a, b in zip([bottom] + profiles, profiles):
        q = np.stack((np.roll(a, -1, 0), a, b, np.roll(b, -1, 0)), 1)
        sides.append(q[:, QUAD].reshape(-1, 3, 3))
    last = profiles[-1]
    apex = last.mean(0)
    apex[2] = hi
    top = np.stack((np.roll(last, -1, 0), last, np.tile(apex, (8, 1))), 1)
    # Sloping upper sections are roof cladding, upright bands are cheeks.
    walls = join(sides)
    n = np.cross(walls[:, 2] - walls[:, 0], walls[:, 1] - walls[:, 0])
    pitched = n[:, 2] > 0.32 * np.linalg.norm(n, axis=1)
    return walls[~pitched], np.concatenate((walls[pitched], top))


def details(mesh, info, roof, shift, fp, stats):
    start, valid, surf, facet, raw, d = info
    candidates = valid & (d > 0.45)
    if np.any(candidates & (d > 2)):
        # Returns from an existing, slightly misregistered tower or
        # party wall must not turn into a second tower on its lower roof.
        upper = ndi.maximum_filter(surf, size=9)
        candidates &= ~((upper - surf > 1.8) & (surf + d < upper + 0.38))
    labels, n = ndi.label(candidates)
    if not n:
        return
    sizes = np.bincount(labels.ravel())
    boxes = ndi.find_objects(labels)
    ext = np.asarray(
        fp.exterior.coords if fp.geom_type == "Polygon" else fp.convex_hull.exterior.coords
    )
    edges = np.diff(ext, axis=0)
    lengths = np.linalg.norm(edges, axis=1)
    nonzero = lengths > 1e-6
    frame = (ext[:-1][nonzero], edges[nonzero] / lengths[nonzero, None], lengths[nonzero])
    for i in sorted(range(1, n + 1), key=lambda j: -sizes[j]):
        count = sizes[i]
        if count < 7 or mesh.count > 1476:
            break
        cut = boxes[i - 1]
        mask = labels[cut] == i
        zz, xx = np.nonzero(mask)
        z, x = zz + cut[0].start, xx + cut[1].start
        delta = d[z, x]
        height = surf[z, x] + delta
        tall = delta.max() > 6
        large = count > 1500 or tall
        # Foliage has high local second differences even on steep slopes.
        # Also screen isolated tall returns with almost no support.
        noise = abs(raw[z, x] - delta)
        if (
            (noise > 0.34).mean() > 0.24
            or (noise > 0.16).mean() > 0.46
            or (tall and count < 25)
            or (np.ptp(height) > 5 and count < 35)
        ):
            stats["rough"] += 1
            continue
        # A narrow band along a depth discontinuity is not a solid.
        if tall and (
            min(np.ptp(x), np.ptp(z)) < 4 or (np.percentile(delta, 85) < 2 and np.ptp(height) > 5)
        ):
            continue
        p = start + np.column_stack((x, z)) * 0.2
        k = np.bincount(facet[z, x]).argmax()
        axes = direction(k, roof, p.mean(0), frame)
        area = count * 0.04
        poly = contour(mask, start + np.array([cut[1].start, cut[0].start]) * 0.2)
        measured = poly
        poly, box = regularize(poly, axes)
        if box and not fp.covers(poly):
            poly, box = measured.simplify(0.12), False
        spread = np.ptp(np.percentile(height, [5, 99]))
        if not box and (poly.area < 0.22 or poly.length > 12 * math.sqrt(area)):
            continue
        solid = None
        if (
            large
            and spread > 2.8
            and np.percentile(delta, 85) > 4
            and area > 3
            and poly.area > 0.68 * poly.convex_hull.area
        ):
            solid = tower(p, height, axes, roof, shift)
            if solid:
                stats["towers"] += 1
        if not solid:
            if spread > 3 and np.percentile(delta, 75) > 2.5 and not box and count < 80:
                continue
            if large:
                # Broad low residuals are often a slightly misplaced roof
                # plane. Approximate a smooth plane or a folded pair.
                poly = poly.simplify(0.24)
            solid = fitted_solid(poly, p, height, axes, roof, shift)
        sides, top = solid
        if mesh.count + 3 * (len(sides) + len(top)) > 1500:
            continue
        mesh.add(sides, 2)
        mesh.add(top, 3)
        stats["details"] += 1
        stats["boxes"] += int(box)


def read_osm(path):
    elems = json.loads(Path(path).read_bytes())["elements"]
    lines, areas, landmarks = [], [], []
    for e in elems:
        t = e.get("tags", {})
        g = e.get("geometry")
        if not g or len(g) < 2 or any(v is None for v in g):
            continue
        monument = t.get("building") in (
            "church",
            "cathedral",
            "chapel",
            "castle",
            "monastery",
            "tower",
        ) or t.get("historic") in ("monument", "castle")
        area = t.get("man_made") == "bridge"
        line = t.get("bridge", "no") not in ("no", "construction") and (
            "highway" in t or "railway" in t
        )
        if not (monument or area or line):
            continue
        x, y = transform(4326, 25832, *zip(*[(v["lon"], v["lat"]) for v in g]))
        p = np.column_stack((np.asarray(x) - 567000, 5516000 - np.asarray(y)))
        if len(p) > 3 and (area or monument):
            for poly in polygons(Polygon(p).buffer(0)):
                if area:
                    areas.append((poly, t, e["id"]))
                elif monument:
                    landmarks.append(poly)
        elif line:
            lines.append((LineString(p), t, e["id"]))
    return areas, lines, sh.STRtree(landmarks)


def chunk(x, z):
    return math.floor((x + 5000) / 500), math.floor((z + 5000) / 500)


def render_chunk(task):
    (i, j), ids, bridges = task
    stats = Counter()
    cx, cz = i * 500 - 4750, j * 500 - 4750
    far, near = [], []
    offsets = {}
    surroundings = {}
    # Precompute shifts for shared walls. Each worker has independent GDAL
    # handles and a bounded block cache. No worker writes another's chunk.
    for idx in ids:
        key, fp, base, code, rt, roof, walls = RECORDS[idx]
        cls = classify(code, fp, roof, base)
        shift, info = (0, None) if code.startswith(("52", "53")) else residual(fp, roof)
        offsets[idx] = shift
        if info is not None:
            stats["sampled"] += 1
            if isinstance(info, str):
                stats["mismatch"] += 1
            else:
                detail = Mesh(key, cls)
                details(detail, info, roof, shift, fp, stats)
                near.extend(detail.parts)
        if shift:
            stats["shifted"] += 1
        shell = Mesh(key, cls)
        shell.add(roof + [0, 0, shift], 4 if code.startswith(("52", "53")) else 0)
        far.extend(shell.parts)
        ids2 = TREE.query(fp, predicate="dwithin", distance=0.16)
        surroundings[idx] = [k for k in ids2 if k != idx and len(RECORDS[k][5])]
    for idx in ids:
        key, fp, base, code, rt, roof, walls = RECORDS[idx]
        shell = Mesh(key, classify(code, fp, roof, base))
        neighbours = []
        for k in surroundings[idx]:
            r = RECORDS[k]
            if k not in offsets:
                offsets[k] = residual(r[1], r[5])[0]
            neighbours.append((r[5], offsets[k]))
        make_walls(shell, walls, fp, base, offsets[idx], neighbours, stats)
        if code.startswith(("52", "53")):
            for batch in shell.parts:
                batch[:, :, 4] = 4
                batch[:, :, 10:] = 0
        far.extend(shell.parts)
        stats["buildings"] += 1
    for bridge in bridges:
        far.extend(make_bridge(*bridge).parts)
        stats["bridges"] += 1
    a, b = pack(far, cx, cz), pack(near, cx, cz)
    if not len(a):
        return None, stats
    name = f"{i}_{j}"
    with (OUT / (name + ".bin")).open("wb") as f:
        a.tofile(f)
        b.tofile(f)
    entry = dict(f=name, cx=cx, cz=cz, far=len(a), near=len(b))
    for k, low, high, c in [
        ("x", "minx", "maxx", cx),
        ("z", "minz", "maxz", cz),
        ("y", "y0", "y1", 0),
    ]:
        entry[low] = (50 * c + min(int(a[k].min()), int(b[k].min()) if len(b) else 99999)) / 50
        entry[high] = (50 * c + max(int(a[k].max()), int(b[k].max()) if len(b) else -99999)) / 50
    return entry, stats


def main():
    global TILES, RECORDS, TREE, OUT, LANDMARKS
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("raw", type=Path)
    ap.add_argument("osm", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("bounds", nargs="*", type=int, metavar="KM")
    args = ap.parse_args()
    if args.bounds and len(args.bounds) != 4:
        ap.error("expected E0 N0 E1 N1 in km")
    e0, n0, e1, n1 = args.bounds or (562, 5511, 572, 5521)
    e0, n0, e1, n1 = max(562, e0), max(5511, n0), min(572, e1), min(5521, n1)
    if e1 <= e0 or n1 <= n0:
        ap.error("empty bounds")
    OUT = args.out
    OUT.mkdir(exist_ok=True, parents=True)
    t0 = time.monotonic()

    def report(*a):
        print(f"{time.monotonic() - t0:6.1f}s", *a, flush=True)

    def accept(x, z):
        return (e0 - 567) * 1000 <= x < (e1 - 567) * 1000 and (5516 - n1) * 1000 <= z < (
            5516 - n0
        ) * 1000

    TILES = {}
    files = []
    for mark in sorted(args.raw.glob("*.ok")):
        path = mark.with_suffix("")
        if not path.is_file():
            continue
        m = re.fullmatch(r"lod2_citygml_(\d+)_(\d+).gml", path.name)
        if m:
            e, n = map(int, m.groups())
            if e < e1 and n < n1 and e + 2 > e0 and n + 2 > n0:
                files.append(path)
        for tag, pattern in [
            ("dom", r"dom20_DOM_32(\d+)_(\d+)_20_DOM.tif"),
            ("dgm", r"dgm_dgm1_(\d+)_(\d+).tif"),
        ]:
            m = re.fullmatch(pattern, path.name)
            if m:
                e, n = map(int, m.groups())
                TILES[tag, e - 567, 5515 - n] = path
    report(len(files), "GML, complete rasters", Counter(i[0] for i in TILES))
    workers = min(10, os.cpu_count() or 1)
    ctx = mp.get_context("fork")
    RECORDS = []
    ids = defaultdict(list)
    spans = defaultdict(list)
    seen = set()
    # LoD2 also contains traffic structures. A second flat LoD2 bridge
    # here would cover the modelled deck and receive bogus roof details.
    gml_bridges = []
    with ctx.Pool(min(workers, max(1, len(files)))) as pool:
        for records in pool.imap(parse_tile, files):
            for r in records:
                if r[0] in seen:
                    continue
                seen.add(r[0])
                if r[3] == "53001_1800":
                    gml_bridges.append(r)
                    continue
                x, z = r[1].centroid.coords[0]
                if accept(x, z):
                    ids[chunk(x, z)].append(len(RECORDS))
                RECORDS.append(r)
    TREE = sh.STRtree([r[1] for r in RECORDS])
    report(len(RECORDS), "records parsed")
    areas, lines, LANDMARKS = read_osm(args.osm)
    osm_bridges = list(bridge_list(areas, lines))
    mapped = sh.STRtree([p.buffer(2) for p, t, key in osm_bridges])
    for key, fp, _, _, _, roof, _ in gml_bridges:
        if not mapped.query(fp, predicate="intersects").size:
            for poly in polygons(fp):
                osm_bridges.append((poly, {"gml_deck": roof}, key))
    for bridge in osm_bridges:
        x, z = bridge[0].centroid.coords[0]
        if accept(x, z):
            spans[chunk(x, z)].append(bridge)
    # JIT once before fork, including the stride variants used
    # for section intersections.
    dummy = np.zeros((1, 3, 3))
    raster_roof(dummy, 0.0, 0.0, 1, 1)
    roof_height(dummy, np.zeros((2, 2)))
    roof_height(dummy, dummy[0, :, :2])
    top_line(np.zeros((2, 2)), np.zeros(1))
    seat_edges(dummy, np.zeros((2, 2)), np.zeros(2), 0.0)
    march(np.ones((2, 2), bool))
    work = [(k, ids[k], spans[k]) for k in sorted(ids.keys() | spans.keys())]
    work.sort(key=lambda t: -len(t[1]))
    report(len(work), "chunks ready")
    stats = Counter()
    chunks = []
    with ctx.Pool(workers) as pool:
        for entry, counts in pool.imap_unordered(render_chunk, work):
            stats.update(counts)
            if entry:
                chunks.append(entry)
            if len(chunks) % 40 == 0:
                report(len(chunks), "chunks", stats["buildings"], "buildings")
    chunks.sort(key=lambda c: (c["cx"], c["cz"]))
    (OUT / "index.json").write_text(json.dumps(dict(chunks=chunks), indent=1) + "\n")
    report(dict(sorted(stats.items())))
    report(
        len(chunks),
        "chunks",
        sum(c["far"] for c in chunks),
        "far",
        sum(c["near"] for c in chunks),
        "near",
    )


def number(s, default):
    m = re.match(r"[0-9]+(?:[.,][0-9]+)?", str(s))
    return float(m[0].replace(",", ".")) if m else default


def bridge_list(areas, lines):
    """Deduplicate roads, tracks and pavements covered by mapped outlines."""
    tree = sh.STRtree([p.buffer(1.6) for p, t, key in areas])
    yield from areas
    strips = []
    for line, t, key in lines:
        if line.length < 1.5:
            continue
        road = t.get("highway")
        if road in ("footway", "path", "cycleway", "steps", "bridleway"):
            width = 2.8
        elif road in ("service", "track", "residential", "pedestrian"):
            width = 4.8
        elif "railway" in t:
            width = 4.4
        else:
            width = number(t.get("lanes"), 1 if t.get("oneway") == "yes" else 2) * 3.25 + 1.4
        width = np.clip(number(t.get("width"), width), 1.2, 38)
        candidates = tree.query(line, predicate="intersects")
        if len(candidates):
            covered = sh.union_all(tree.geometries[candidates])
            if line.intersection(covered).length > line.length * 0.65:
                continue
            line = line.difference(covered.buffer(-1.7))
        if line.length > 1.5:
            strips.append((line.buffer(width / 2, cap_style="flat", join_style="mitre"), t, key))
    # Union touching fragments of a single crossing, including parallel
    # tracks. Respect layer so stacked interchanges remain separate.
    for layer in sorted(set(t.get("layer", "1") for p, t, key in strips)):
        group = [(p, t, key) for p, t, key in strips if t.get("layer", "1") == layer]
        footprints = [g[0] for g in group]
        tree = sh.STRtree(footprints)
        for p in polygons(sh.union_all(footprints)):
            if p.area < 2:
                continue
            j = max(sorted(tree.query(p)), key=lambda i: p.intersection(footprints[i]).area)
            yield p.simplify(0.06), group[j][1], group[j][2]


def dom_samples(points):
    """Sparse queries along bridge cross sections, grouped by source block."""
    px = np.floor(points * 5).astype(int)
    out = np.full(len(px), np.nan)
    block = px % 5000 // 256
    tile = px // 5000
    code = ((tile[:, 0] * 100 + tile[:, 1]) * 20 + block[:, 0]) * 20 + block[:, 1]
    order = np.argsort(code)
    for group in np.split(order, np.flatnonzero(np.diff(code[order])) + 1):
        if not len(group):
            continue
        k = group[0]
        if dom(*tile[k]) is None:
            continue
        corner = tile[k] * 5000 + block[k] * 256
        u, v = (px[group] - corner).T
        a = window(*corner, int(u.max()) + 1, int(v.max()) + 1)
        out[group] = a[v, u]
    return out


def bridge_axes(poly):
    a = np.array(poly.minimum_rotated_rectangle.exterior.coords)
    edges = np.diff(a, axis=0)
    t = edges[np.argmax(np.linalg.norm(edges, axis=1))]
    t /= math.hypot(*t)
    if t[0] < 0:
        t = -t
    axes = np.array([t, [-t[1], t[0]]]).T
    uv = rings(poly)[0] @ axes
    lo, hi = uv.min(0), uv.max(0)
    origin = np.array([lo[0], (lo[1] + hi[1]) * 0.5]) @ axes.T
    return origin, axes, hi - lo


def deck_profile(poly, origin, axes, dims, old, gml):
    length, width = dims
    s = np.linspace(0.18, length - 0.18, max(4, math.ceil(length / 2) + 1))
    v = np.linspace(-width * 0.5, width * 0.5, int(np.clip(width * 2.5, 12, 300)))
    grid = origin + s[:, None, None] * axes[:, 0] + v[None, :, None] * axes[:, 1]
    mask = sh.contains_xy(poly, grid[:, :, 0], grid[:, :, 1])
    rows = np.zeros_like(mask, dtype=float)
    rows[mask] = dom_samples(grid[mask])
    mid = np.zeros(len(s))
    half = np.zeros(len(s))
    y = np.full(len(s), np.nan)
    for i, m in enumerate(mask):
        # Widest contiguous cross section, avoiding vehicles and railings.
        changes = np.diff(np.r_[False, m, False].astype(int))
        left, right = np.where(changes == 1)[0], np.where(changes == -1)[0]
        if not len(left):
            continue
        k = np.argmax(right - left)
        lo, r = left[k], right[k] - 1
        mid[i] = (v[lo] + v[r]) * 0.5
        half[i] = (v[r] - v[lo] + v[1] - v[0]) * 0.5
        sample = rows[i, m & (abs(v - mid[i]) < half[i] * 0.78)]
        sample = sample[np.isfinite(sample)]
        if len(sample):
            y[i] = np.percentile(sample, 32)
    centre = origin + s[:, None] * axes[:, 0] + mid[:, None] * axes[:, 1]
    ground = terrain(centre, 168.0)
    valid = np.isfinite(y) & (y >= ground - 1.5)
    fallback = np.linspace(ground[0], ground[-1], len(s)) + 0.18
    if old:
        fallback = 174.6 + 2.25 * np.sin(np.pi * s / length)
    else:
        fallback = np.maximum(fallback, np.min(ground) + min(length / 11, 7))
    if gml is not None:
        h = roof_height(gml, centre)
        fallback[h > 0] = h[h > 0]
    if valid.any():
        fallback[valid] = y[valid]
        a = np.flatnonzero(valid)
        # Interpolate across small holes and favour known approaches for
        # partial tiles. Median and grade filters reject trees / traffic.
        use = np.unique(np.r_[0, a, len(y) - 1])
        y = np.interp(s, s[use], fallback[use])
        y = ndi.median_filter(y, 5, mode="nearest")
        for u in (y, y[::-1]):
            for k in range(1, len(u)):
                u[k] = min(u[k], u[k - 1] + 0.16 * (s[1] - s[0]))
        y = ndi.gaussian_filter1d(y, 1.35, mode="nearest")
    else:
        y = fallback

    def deck(p):
        return np.interp((p - origin) @ axes[:, 0], s, y)

    return deck, s, mid, half, ground


def slab(mesh, poly, low, high, kind=5, bottom=True):
    rs = rings(poly)
    mesh.add(triangulate([np.column_stack((r, high(r))) for r in rs]), kind)
    if bottom:
        mesh.add(triangulate([np.column_stack((r, low(r))) for r in rs])[:, ::-1], 6)
    mesh.add(extrusion(rs, low, high), 4)


def arch_bridge(mesh, deck):
    # Stationing measured from the west end of OSM way 165981867.
    # Eight unequal segmental barrels, with triangular upstream noses.
    o = np.array([-442.7, -16.45])
    t = np.array([1.0, -0.125])
    t /= np.linalg.norm(t)
    n = np.array([-t[1], t[0]])
    stations = np.array([0, 21.8, 45.4, 69.2, 93.1, 116.3, 139.2, 161.4, 180.7])
    widths = np.array([3.5, 7.2, 7.3, 7.8, 7.3, 6.8, 6.5, 4.8, 3.8])
    for i, (start_station, r) in enumerate(zip(stations, stations[1:])):
        start, end = start_station + widths[i] * 0.5, r - widths[i + 1] * 0.5
        half = (end - start) * 0.5
        rise = min(5.65, half * 0.74)
        radius = (half**2 + rise**2) / (2 * rise)
        theta = math.asin(half / radius)
        angles = np.linspace(-theta, theta, 19)
        c = o + t * (start + half)
        p = c + np.sin(angles)[:, None] * radius * t
        intrados = deck(c[None])[0] - 1.42 + radius * (np.cos(angles) - 1)
        upper = deck(p) - 0.42
        # The longitudinal wall on the +normal side runs west to east.
        for sign in (-1, 1):
            q = p + sign * 3.67 * n
            a, b = np.column_stack((q, intrados)), np.column_stack((q, upper))
            wall = np.stack((a[:-1], a[1:], b[1:], b[:-1]), 1)
            if sign < 0:
                wall = wall[:, ::-1]
            mesh.add(wall[:, QUAD].reshape(-1, 3, 3), 4)
        a, b = [np.column_stack((p + side * n, intrados)) for side in (-3.67, 3.67)]
        vault = np.stack((a[:-1], a[1:], b[1:], b[:-1]), 1)
        mesh.add(vault[:, QUAD].reshape(-1, 3, 3), 6)
    for i, (s, w) in enumerate(zip(stations, widths)):
        c = o + t * s
        # Full-depth pier with a pointed cutwater and polygonal downstream end.
        w *= 0.5
        h = 3.67 if i in (0, 7, 8) else 6.5
        d = 0 if i in (0, 7, 8) else 3.6
        shape = np.array(
            [
                [-w, -h],
                [-0.65 * w, -h - d * 0.39],
                [0, -h - d * 0.53],
                [0.65 * w, -h - d * 0.39],
                [w, -h],
                [w, h],
                [0, h + d],
                [-w, h],
            ]
        )
        poly = Polygon(c + shape[:, 0:1] * t + shape[:, 1:] * n)
        slab(mesh, poly, lambda p: np.full(len(p), 163.6), lambda p: deck(p) - 0.46, 4, False)
        if 1 <= i <= 6:
            # Twelve small monuments on the projecting refuges. Use the
            # local DOM high points for the height of each stone silhouette.
            for side in (-6.45, 7.45):
                centre = c + side * n + t * max(0, (i - 3) * 0.2)
                base = deck(centre[None])[0]
                delta = np.arange(-1.0, 1.05, 0.2)
                samples = (centre + delta[:, None, None] * t + delta[None, :, None] * n).reshape(
                    -1, 2
                )
                heights = dom_samples(samples)
                peak = np.clip(
                    heights[np.isfinite(heights)].max(initial=base + 3.0) - base, 3.0, 4.7
                )
                plinth(mesh, centre, t, n, base, peak)


def plinth(mesh, c, t, n, base, peak):
    profile = [
        (-0.12, 0.8),
        (0.33, 0.8),
        (0.39, 0.66),
        (1.32, 0.56),
        (1.37, 0.68),
        (1.51, 0.68),
        (1.53, 0.39),
        (peak - 0.57, 0.28),
        (peak - 0.4, 0.17),
        (peak - 0.27, 0.2),
        (peak, 0.12),
    ]
    octagon = np.array(
        [[-0.7, -1], [0.7, -1], [1, -0.7], [1, 0.7], [0.7, 1], [-0.7, 1], [-1, 0.7], [-1, -0.7]]
    )
    section = octagon @ np.array([t, n])
    levels = [np.column_stack((c + r * section, np.full(8, base + h))) for h, r in profile]
    for a, b in zip(levels, levels[1:]):
        q = np.stack((np.roll(a, -1, 0), a, b, np.roll(b, -1, 0)), 1)
        mesh.add(q[:, QUAD].reshape(-1, 3, 3), 4)
    mesh.add(triangulate([levels[-1]]), 4)


def make_bridge(poly, tags, key):
    mesh = Mesh("osm" + str(key), 1)
    old = tags.get("name") == "Alte Mainbrücke"
    origin, axes, dims = bridge_axes(poly)
    length, width = dims
    deck, s, mid, half, ground = deck_profile(poly, origin, axes, dims, old, tags.get("gml_deck"))
    depth = 0.68 if old else np.clip(length * 0.012, 0.46, 2.4)
    if length > 100:
        depth = 0.68 if old else max(depth, 1.5)

    def low(p):
        return deck(p) - depth

    # Slice the deck transversely so earcut cannot shortcut a cambered
    # longitudinal profile with a single end-to-end triangle.
    stations = np.linspace(-0.01, length + 0.01, math.ceil(length / 3) + 1)
    a = origin + stations[:, None] * axes[:, 0]
    offset = axes[:, 1] * (width * 0.5 + 0.5)
    cells = sh.polygons(
        np.stack((a[:-1] - offset, a[1:] - offset, a[1:] + offset, a[:-1] + offset), 1)
    )
    tops, bases = [], []
    for clip in sh.intersection(cells, poly):
        for piece in polygons(clip):
            rs = rings(piece)
            tops.append(triangulate([np.column_stack((r, deck(r))) for r in rs]))
            bases.append(triangulate([np.column_stack((r, low(r))) for r in rs])[:, ::-1])
    mesh.add(join(tops), 5)
    mesh.add(join(bases), 6)
    outline = rings(poly.segmentize(2.5))
    mesh.add(extrusion(outline, low, deck), 4)
    # Continuous offsets with open ends at approaches. Keep the outlines
    # of refuges and cutwaters on the historic bridge.
    for r in outline:
        e = np.roll(r, -1, 0) - r
        along = abs(e @ axes[:, 0]) > 0.47 * np.linalg.norm(e, axis=1)
        if old:
            u = (r - origin) @ axes[:, 0]
            along |= (u > 3) & (u < length - 3)
        segments = np.stack((r, np.roll(r, -1, 0)), 1)[along]
        if len(segments):
            curves = sh.line_merge(sh.multilinestrings(segments))
            for rail in polygons(curves.buffer(0.175, cap_style="flat", join_style="mitre")):
                slab(
                    mesh,
                    rail.segmentize(2),
                    lambda p: deck(p) - 0.08,
                    lambda p: deck(p) + 0.9,
                    4,
                    False,
                )
    if old:
        arch_bridge(mesh, deck)
    elif length > 35:
        count = int(np.clip(round(length / 52), 2 if length > 95 else 1, 5))
        for u in np.linspace(0, length, count + 2)[1:-1]:
            k = abs(s - u).argmin()
            c = origin + u * axes[:, 0] + mid[k] * axes[:, 1]
            base = ground[k] - 1.65
            if half[k] < 0.45 or deck(c[None])[0] - depth < base:
                continue
            size = max(0.5, half[k] * 0.66)
            t = np.clip(length / 160, 0.48, 1.4)
            end = axes[:, 1] * max(0.01, size - t)
            pier = LineString([c - end, c + end]).buffer(t, quad_segs=3)
            slab(mesh, pier, lambda p: np.full(len(p), base), lambda p: low(p) + 0.13, 4, False)
    return mesh


if __name__ == "__main__":
    main()
