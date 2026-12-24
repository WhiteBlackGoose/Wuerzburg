"""Surroundings to +-41 km: Copernicus DEM 30 m and the clearest summer Sentinel-2 scenes, on the local grid.  usage: python -I far.py RAWDIR"""
import json,sys,urllib.request,numpy as np,rasterio
from rasterio.vrt import WarpedVRT
from rasterio.transform import from_origin
from rasterio.enums import Resampling as R
from concurrent.futures import ThreadPoolExecutor
H=40960; OX,OY=567000,5516000; out=sys.argv[1]
def rd(u,res,rs,node=False,bands=1):
    n=int(2*H/res); s0=res/2 if node else 0
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_HTTP_MAX_RETRY='4',AWS_NO_SIGN_REQUEST='YES'),rasterio.open(u) as s,WarpedVRT(s,crs='EPSG:25832',transform=from_origin(OX-H-s0,OY+H+s0,res,res),width=n,height=n,resampling=rs) as v: return v.read(list(range(1,bands+1)))
def dem():
    a=None
    for la in(49,50):
        for lo in(9,10):
            k=f'Copernicus_DSM_COG_10_N{la}_00_E{lo:03d}_00_DEM'; x=rd(f'https://copernicus-dem-30m.s3.amazonaws.com/{k}/{k}.tif',16,R.bilinear,True)[0]; a=x if a is None else np.where(a>0,a,x)
    np.save(f'{out}/far_dem.npy',a.astype('f4')); print('dem',a.shape,(a<=0).mean(),a.min(),a.max(),flush=True)
def s2():
    b={"collections":["sentinel-2-l2a"],"bbox":[9.37,49.42,10.5,50.17],"datetime":"2025-06-10T00:00:00Z/2025-08-31T00:00:00Z","query":{"eo:cloud_cover":{"lt":4}},"limit":80,"sortby":[{"field":"properties.eo:cloud_cover","direction":"asc"}]}
    F=json.load(urllib.request.urlopen(urllib.request.Request('https://earth-search.aws.element84.com/v1/search',json.dumps(b).encode(),{'content-type':'application/json'}),timeout=60))['features']
    pick={}
    for f in F:
        g=f['id'].split('_')[1]; pick.setdefault(g,[]).append(f)
    for v in pick.values(): v.sort(key=lambda f:abs(int(f['id'].split('_')[2])-20250811))
    print({g:[(f['id'],round(f['properties']['eo:cloud_cover'],2)) for f in v[:3]] for g,v in pick.items()},flush=True)
    U=[f['assets']['visual']['href'] for v in pick.values() for f in v[:2]]
    a=None
    with ThreadPoolExecutor(6) as ex:
        for x in ex.map(lambda u:rd(u,12.8,R.average,False,3),U): a=x if a is None else np.where(a.max(0)>0,a,x)
    np.save(f'{out}/far_rgb.npy',a); print('rgb',a.shape,(a.max(0)==0).mean(),flush=True)
with ThreadPoolExecutor(2) as ex: [f.result() for f in [ex.submit(dem),ex.submit(s2)]]
