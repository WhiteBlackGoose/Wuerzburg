"""Survey data -> streamed tiles.  usage: python -I terrain.py WORKDIR OUTDIR [fields|ortho|all]
Local world: x=E-567000, z=5516000-N, y=height a.s.l.
h/{l}/{ix}_{iz}.bin : 256x256 nodes, spacing 0.5*2^l m, gzip, 8 byte planes: height lo, hi (u16*50), normal x, normal z (i8), object height*4, class, shadow top above ground*4, sky view
o/{l}/{ix}_{iz}.jpg : 512 px, 0.2*2^l m;  t/{i}_{j}.bin : trees per 500 m chunk
classes: 0 grass 1 asphalt 2 field/vineyard 3 woodland floor 4 water 5 building 6 gravel 7 paving 8 ballast 9 bridge"""
import mmap,sys,os,json,re,glob,gzip,time,numpy as np,rasterio
from numba import njit,prange
from scipy import ndimage as N
from PIL import Image
from shapely.geometry import Polygon,LineString; from shapely import make_valid
from rasterio import features
from rasterio.transform import from_origin
from rasterio.warp import transform
from concurrent.futures import ThreadPoolExecutor,ProcessPoolExecutor
from functools import lru_cache
wd,out=sys.argv[1:3]; what=sys.argv[3] if len(sys.argv)>3 else 'all'; R=wd+'/raw/'
OX,OY=567000,5516000; H=5120; C=.5; M=int(2*H/C)+1; SUN=(118.5,41.2); t0=time.time()
def log(*a): print(f'{time.time()-t0:6.0f}s',*a,flush=True)
ok=lambda f:os.path.exists(f+'.ok')
def tiles(pat): return [(e,n,f) for e in range(562,572) for n in range(5511,5521) if ok(f:=R+pat.format(e=e,n=n))]
lin=lambda a:(a.astype('f4')/255)**2.2; srgb=lambda a:(np.clip(a,0,1)**(1/2.2)*255+.5).astype('u1')

def far_nodes(cell,h,j0=0,i0=0,m=None):      # outer terrain sampled on nodes
    d=np.load(wd+'/far_dem.npy',mmap_mode='r'); n=int(2*h/cell)+1 if m is None else m; kj=((np.arange(n)+j0)*cell-h+40960)/16; ki=((np.arange(n)+i0)*cell-h+40960)/16
    a,b=int(kj[0]),int(ki[0]); d=np.asarray(d[max(a-1,0):int(kj[-1])+3,max(b-1,0):int(ki[-1])+3]); return N.map_coordinates(d,np.meshgrid(kj-max(a-1,0),ki-max(b-1,0),indexing='ij'),order=1,mode='nearest',output='f4')
K=int(1000/C); SH={}                      # full-size arrays in shared memory, inherited by the worker processes; heights as cm
def mm(name,dt=None,ch=()):
    if dt is not None: SH[name]=np.frombuffer(mmap.mmap(-1,int(np.prod((M,M)+ch))*np.dtype(dt).itemsize),dt).reshape((M,M)+ch)
    return SH[name]
cm=lambda a:(np.clip(a,0,655)*100+.5).astype('u2'); me=lambda a:a.astype('f4')*.01
def km(e,n): return int((OY-(n+1)*1000+H)/C),int((e*1000-OX+H)/C)
def load_km(t):
    e,n=t; j0,i0=km(e,n); m=K+1; g=far_nodes(C,H,j0,i0,m)
    def rd(f,cell):
        with rasterio.open(f) as s: z=s.read(1)
        bad=z<-900
        if bad.any(): z=np.where(bad,np.median(z[~bad]) if (~bad).any() else 170,z)
        if cell<C: z=N.uniform_filter(z,3,mode='nearest')
        k=np.clip(np.arange(m)*C/cell-.5,0,z.shape[0]-1); return N.map_coordinates(z,np.meshgrid(k,k,indexing='ij'),order=1,output='f4')
    if ok(f:=f'{R}dgm_dgm1_{e}_{n}.tif'): g=rd(f,1.)
    s=rd(f,.2) if ok(f:=f'{R}dom20_DOM_32{e}_{n}_20_DOM.tif') else g
    q=np.s_[j0:j0+m,i0:i0+m]; mm('dtm')[q]=cm(g); mm('dsm')[q]=cm(s)
    for nm in('dop20','dop40'):
        if ok(f:=f'{R}{nm}_data_32{e}_{n}.tif'):
            with rasterio.open(f) as s: mm('rgb')[j0:j0+K,i0:i0+K]=s.read([1,2,3],out_shape=(3,K,K),resampling=rasterio.enums.Resampling.average).transpose(1,2,0)
            break
    return 1
def edge(t):                                  # rim outside the survey tiles
    j,i=t; m,n=min(2048,M-j),min(2048,M-i); a=cm(far_nodes(C,H,j,i,2048)[:m,:n]); q=np.s_[j:j+m,i:i+n]; mm('dtm')[q]=a; mm('dsm')[q]=a
BL=[(j,i) for j in range(0,M,2048) for i in range(0,M,2048)]; MG=64
def cut(j,i): a,b=max(j-MG,0),max(i-MG,0); return np.s_[a:min(j+2048+MG,M),b:min(i+2048+MG,M)],np.s_[j-a:j-a+min(2048,M-j),i-b:i-b+min(2048,M-i)],np.s_[j:min(j+2048,M),i:min(i+2048,M)]
def lum_of(q): c=mm('rgb')[q].astype('f4'); s=c.sum(-1)+1; return c,(2*c[...,1]-c[...,0]-c[...,2])/s,s/765
def base_block(t):
    q,k,o=cut(*t); _,exg,lum=lum_of(q); mm('cls')[o]=np.where(lum<=.005,0,np.where(N.uniform_filter(exg,5)>.045,0,1))[k]
def gml(f):

    pat=re.compile(rb'<bldg:GroundSurface.*?</bldg:GroundSurface>',re.S); pl=re.compile(rb'<gml:(exterior|interior)>.*?<gml:posList[^>]*>([^<]*)',re.S); o=[];i=[]
    for m in pat.finditer(open(f,'rb').read()):
        for k,v in pl.findall(m[0]):
            v=np.array(v.split(),float).reshape(-1,3)[:,:2]-(OX,OY); (o if k==b'exterior' else i).append(Polygon(v))
    return o,i
def block(t):                                 # what stands on the ground
    q,k,o=cut(*t); rgb,exg,lum=lum_of(q); dtm=me(mm('dtm')[q]); nd=np.clip(me(mm('dsm')[q])-dtm,-3,120); cls=mm('cls')[q].copy(); wood=mm('wood')[q]; bld=mm('bld')[q]>0; water=mm('water')[q]>0
    br=(mm('br')[q]>0)&(N.maximum_filter(nd,5)>1.6); water=water&~br&~bld
    exs=N.uniform_filter(exg,7); tall=N.binary_opening(nd>2.4,iterations=1)
    veg=tall&~N.binary_dilation(bld,iterations=1)&~br&((exs>.02)|(lum<.16))&~water
    gx=abs(nd-N.uniform_filter(nd,5)); veg&=(N.uniform_filter(gx,7)>.10); veg=N.binary_closing(veg,iterations=1)&~bld&~br
    ng=N.binary_dilation(veg|bld|br,iterations=3); low=np.where(ng|water,0,np.clip(nd-.18,0,2.3)); low=np.where((nd>3.2)|np.isin(cls,(1,6,7,8)),0,low)   # streets stay flat: what stands on them is cars
    V=cars((nd>.65)&(nd<3.4)&~N.binary_dilation(veg|bld|br,iterations=1)&~water&np.isin(cls,(0,1,6,7)),nd,rgb,cls,dtm,q,k)
    G=dtm+np.where(ng|water,0,N.gaussian_filter(low,.6)).astype('f4')
    obj=np.where(bld|br|veg|(tall&~water),np.clip(nd,0,63),0).astype('f4')
    cls=np.where(bld,5,np.where(water,4,np.where(br,9,np.where((wood>0)|(N.uniform_filter(veg.astype('f4'),21)>.6),np.where(np.isin(cls,(1,6,7)),cls,3),cls)))).astype('u1')
    G=np.where(water,N.minimum_filter(dtm,5),G).astype('f4'); surf=np.where(water,G,dtm+np.clip(nd,0,120)).astype('f4')
    for n_,a in(('G',G),('obj',(obj*4).astype('u1')),('cls2',cls),('surf',cm(surf))): mm(n_)[o]=a[k]
    top=N.gaussian_filter(np.where(veg,nd,0),1.3).astype('f4'); T=crowns(top,nd.astype('f4')); st=(veg.mean(),bld.mean(),water.mean())
    if len(T)==0: return np.zeros((0,9)),st,V
    j,i=T[:,0].astype(int),T[:,1].astype(int); a,b=k; m=(j>=a.start)&(j<a.stop)&(i>=b.start)&(i<b.stop); T,j,i=T[m],j[m],i[m]; h,rr=T[:,2],T[:,3]
    l=(lum>.2).astype('f4'); cn=N.uniform_filter(l,5)[j,i]; col=np.stack([N.uniform_filter(rgb[...,c]*l,5)[j,i] for c in range(3)],-1)/np.maximum(cn,.08)[:,None]; col=np.where(cn[:,None]>.1,col,(70,92,48)).clip(0,255)
    dark=col.sum(1)/3; bg=col[:,2]/(col[:,1]+1); kind=np.where(h<4.2,2,np.where((bg>.80)&(dark<82)&(h>9),1,np.where((h>13)&(rr<.15*h),3,0)))
    return np.column_stack([(i+q[1].start)*C-H,(j+q[0].start)*C-H,dtm[j,i],h,rr,col,kind]),st,V

def cars(m,nd,rgb,cls,dtm,q,k):               # vehicle-sized objects on streets and yards: x,z,y,heading,length,width,height,colour
    lb,n=N.label(m); o=[]
    for i,s in enumerate(N.find_objects(lb),1):
        if s[0].stop-s[0].start>90 or s[1].stop-s[1].start>90: continue
        b=lb[s]==i; a=b.sum()*C*C
        if a<4 or a>260: continue
        j,i_=np.nonzero(b); j=j+s[0].start; i_=i_+s[1].start
        if (cls[j,i_]==0).mean()>.5: continue
        P=np.column_stack([i_,j])*C; best=None
        for t in np.radians(np.arange(0,90,5)):                # smallest rectangle around the blob
            R_=np.array([[np.cos(t),-np.sin(t)],[np.sin(t),np.cos(t)]]); Q=P@R_; lo,hi=np.percentile(Q,2,0)-C/2,np.percentile(Q,98,0)+C/2; e=hi-lo
            if best is None or e.prod()<best[0]: best=(e.prod(),t,lo,hi)
        ar,t,lo,hi=best
        if a/ar<.62: continue
        e=hi-lo; L=int(e[1]>e[0]); l,w=e[L],e[1-L]; ax=t+(np.pi/2 if L else 0)
        if 3.1<=l<=6.6 and 1.3<=w<=2.9: nn,along,cl,cw=1,1,l,w
        elif l>6.6 and 1.4<=w<=2.8: nn,along,cl,cw=max(1,round(l/5.4)),1,4.5,w       # one behind the other
        elif l>=4.4 and 3.7<=w<=6.2: nn,along,cl,cw=max(1,round(l/2.55)),0,min(w,4.9),1.85 # side by side
        else: continue
        for u in range(nn):
            c=np.zeros(2); c[L]=lo[L]+(u+.5)*l/nn; c[1-L]=(lo[1-L]+hi[1-L])/2; R_=np.array([[np.cos(t),-np.sin(t)],[np.sin(t),np.cos(t)]]); x,z=(R_@c)/C; jj,ii=int(z+.5),int(x+.5)
            if not(k[0].start<=jj<k[0].stop and k[1].start<=ii<k[1].stop) or not m[jj,ii]: continue
            f=np.s_[max(jj-2,0):jj+3,max(ii-2,0):ii+3]; h=float(np.percentile(nd[f],80)); pc=rgb[f].reshape(-1,3); pc=pc[np.argsort(pc.sum(1))[len(pc)//3:]].mean(0)
            o.append((x*C+q[1].start*C-H,z*C+q[0].start*C-H,dtm[jj,ii],ax if along else ax+np.pi/2,min(cl,6.2),np.clip(cw,1.7,2.1),np.clip(h,1.35,2.9),int(pc[0])*65536+int(pc[1])*256+int(pc[2])))
    return np.array(o).reshape(-1,8)

def fields():
    for n_,d,c in(('dtm','u2',()),('dsm','u2',()),('wood','u1',()),('water','u1',()),('br','u1',()),('bld','u1',()),('rgb','u1',(3,)),('cls','u1',()),('G','f4',()),('obj','u1',()),('cls2','u1',()),('surf','u2',())): mm(n_,d,c)
    with ProcessPoolExecutor(7) as ex:
        list(ex.map(edge,[t for t in BL if min(t)==0 or max(t)+2048>=M-300])); log('rim'); n=sum(ex.map(load_km,[(e,n) for e in range(562,572) for n in range(5511,5521)])); log('rasters',n)
        list(ex.map(base_block,BL)); fp=[ex.submit(gml,f) for f in glob.glob(R+'lod2_*.gml') if ok(f)]; vectors(fp)
        r=list(ex.map(block,BL))
    V=np.concatenate([x[2] for x in r]).astype('<f4'); V.tofile(out+'/cars.bin'); log('cars',len(V))
    log('veg, buildings, water share',np.mean([x[1] for x in r],0)); T=np.concatenate([x[0] for x in r]); x,z,y,h,rr=T[:,:5].T; col=T[:,5:8]; kind=T[:,8].astype(int); log('trees',len(T),np.bincount(kind))
    os.makedirs(out+'/t',exist_ok=True); ci=((x+5000)//500).astype(int); cj=((z+5000)//500).astype(int)
    dt=np.dtype([('x','<u2'),('z','<u2'),('y','<u2'),('h','u1'),('r','u1'),('c','u1',3),('k','u1')]); od=np.lexsort((-h,ci*100+cj)); key=(ci*100+cj)[od]
    for a in range(20):
        for b_ in range(20):
            q=od[np.searchsorted(key,a*100+b_):np.searchsorted(key,a*100+b_+1)]; v=np.zeros(len(q),dt); v['x']=(x[q]+5000-a*500)*100; v['z']=(z[q]+5000-b_*500)*100; v['y']=y[q]*50; v['h']=np.clip(h[q]*4,0,255); v['r']=np.clip(rr[q]*10,8,255); v['c']=col[q]; v['k']=kind[q]; v.tofile(f'{out}/t/{a}_{b_}.bin')
    G=mm('G'); surf=mm('surf'); sh=sweep(me(surf),SUN[0],SUN[1],C); st=np.empty((M,M),'u1')
    for j in range(0,M,1024): st[j:j+1024]=np.ceil(np.clip(sh[j:j+1024]-G[j:j+1024],0,63.7)*4)
    del sh; log('shadows'); sv=skyview(me(surf[::4,::4]),2.); ao=np.empty((M,M),'u1'); f=np.arange(M)/4; fi=np.minimum(f.astype(int),sv.shape[0]-2); fr=(f-fi).astype('f4')
    for j in range(M):
        r_=sv[fi[j]]*(1-fr[j])+sv[fi[j]+1]*fr[j]; ao[j]=(r_[fi]*(1-fr)+r_[fi+1]*fr)*255
    log('sky view'); pyramid([np.asarray(G),np.asarray(mm('obj')),np.asarray(mm('cls2')),st,ao])
def vectors(fp):
    cls=mm('cls')
    J=json.load(open(wd+'/osm.json'))['elements']; ps=[];TR=from_origin(-H-C/2,H+C/2,C,C)   # raster axes: x, -z
    lon=[];lat=[];idx=[]
    def ring(gm): 
        a=len(lon); lon.extend(p['lon'] for p in gm); lat.extend(p['lat'] for p in gm); return (a,len(lon))
    for e in J:
        t=e.get('tags',{})
        if e['type']=='way' and 'geometry' in e: idx.append((t,'way',[ring(e['geometry'])]))
        elif e['type']=='relation':
            for role in('outer','inner'):
                seg=[[(p['lon'],p['lat']) for p in m['geometry']] for m in e.get('members',[]) if m.get('role')==role and m.get('geometry')]; rings=[]
                while seg:
                    c=seg.pop(0); go=True
                    while go and c[0]!=c[-1]:
                        go=False
                        for q in range(len(seg)):
                            if seg[q][0]==c[-1]: c=c+seg.pop(q)[1:]; go=True;break
                            if seg[q][-1]==c[-1]: c=c+seg.pop(q)[::-1][1:]; go=True;break
                    if c[0]==c[-1] and len(c)>3: rings.append(ring([{'lon':a,'lat':b} for a,b in c]))
                if rings: idx.append((t,role,rings))
    xs,ys=transform('EPSG:4326','EPSG:25832',lon,lat); xy=np.stack([np.array(xs)-OX,np.array(ys)-OY],1)

    def paint(shapes,arr,val=None):
        if shapes: features.rasterize(shapes if val is None else [(s,val) for s in shapes],out=arr,transform=TR)
    polys=lambda f,role=None:[make_valid(Polygon(xy[a:b])) for t,r_,rr in idx if f(t) and (r_!='inner' if role is None else r_==role) for a,b in rr if b-a>3 and tuple(xy[a])==tuple(xy[b-1])]
    lines=lambda f:[(t,LineString(xy[a:b])) for t,r_,rr in idx if r_=='way' and f(t) for a,b in rr if b-a>1]
    paint(polys(lambda t:t.get('landuse') in('farmland','vineyard','orchard','allotments')),cls,2)
    paint(polys(lambda t:t.get('landuse') in('grass','meadow','cemetery','recreation_ground') or t.get('leisure') in('park','garden','pitch','golf_course') or t.get('natural')=='grassland'),cls,0)
    wood=mm('wood'); paint(polys(lambda t:t.get('natural') in('wood','scrub') or t.get('landuse')=='forest'),wood,1)
    paint(polys(lambda t:t.get('landuse')=='railway'),cls,8)
    wd_={'motorway':11,'trunk':9,'primary':8.5,'secondary':7.5,'tertiary':7,'residential':6,'unclassified':5.5,'living_street':5.5,'service':4,'pedestrian':5,'motorway_link':6,'trunk_link':6,'primary_link':6,'cycleway':2.5}
    roads=lines(lambda t:'highway' in t and t.get('tunnel')!='yes'); cob=('sett','cobblestone','paving_stones','unhewn_cobblestone')
    G6=[l.buffer(1.1 if t['highway'] in('path','footway') else 1.5) for t,l in roads if t['highway'] in('path','track','footway','steps','bridleway') and t.get('surface') not in('asphalt','concrete','paving_stones','sett')]
    G1=[l.buffer(wd_[t['highway']]/2) for t,l in roads if t['highway'] in wd_ and t.get('surface') not in cob]; G7=[l.buffer(wd_.get(t['highway'],2.4)/2) for t,l in roads if t.get('surface') in cob]
    paint(G6,cls,6);paint(G1,cls,1);paint(G7,cls,7);paint(polys(lambda t:t.get('highway')=='pedestrian'),cls,7)
    paint([l.buffer(1.7) for t,l in lines(lambda t:t.get('railway')=='rail' and t.get('tunnel')!='yes')],cls,8)
    water=mm('water'); isw=lambda t:t.get('natural')=='water' or t.get('waterway')=='riverbank' or t.get('leisure')=='swimming_pool'
    paint(polys(isw),water,1); paint(polys(isw,'inner'),water,0)
    br=mm('br'); paint(polys(lambda t:t.get('man_made')=='bridge'),br,1); paint([l.buffer(wd_.get(t.get('highway'),4)/2+1.2) for t,l in lines(lambda t:t.get('bridge') and ('highway' in t or 'railway' in t))],br,1)
    bld=mm('bld')
    for f in fp: o,i=f.result(); paint([p for p in o if p.area>1],bld,1); paint([p for p in i if p.area>1],bld,0)
    log('land types')
def pyramid(A):
    # ---- pyramid by decimation (levels share nodes, so meshes of different detail meet exactly)
    def tile(l,ix,iz,A,h):
        c=C*2**l; i0=int((ix*256*c+h)/c); j0=int((iz*256*c+h)/c); s=np.s_[j0:j0+256,i0:i0+256]; g=A[0]
        if j0<0 or i0<0 or j0+256>g.shape[0] or i0+256>g.shape[1]: return 0
        J0,I0=np.arange(j0,j0+256),np.arange(i0,i0+256); cl=lambda k,n:np.clip(k,0,n-1); n=g.shape[0]
        gx=(g[np.ix_(J0,cl(I0+1,n))]-g[np.ix_(J0,cl(I0-1,n))])/(2*c); gz=(g[np.ix_(cl(J0+1,n),I0)]-g[np.ix_(cl(J0-1,n),I0)])/(2*c); q=127/np.sqrt(1+gx*gx+gz*gz)
        u=np.round(g[s]*50).astype('<u2'); d=u.copy(); d[:,1:]-=u[:,:-1]
        raw=(d&255).astype('u1').tobytes()+(d>>8).astype('u1').tobytes()+(-gx*q).round().astype('i1').tobytes()+(-gz*q).round().astype('i1').tobytes()+b''.join(a[s].astype('u1').tobytes() for a in A[1:])
        open(f'{out}/h/{l}/{ix}_{iz}.bin','wb').write(gzip.compress(raw,6,mtime=0)); return 1
    for l in range(0,9):
        os.makedirs(f'{out}/h/{l}',exist_ok=True)
        if l==5:                              # from 16 m cells on, the surroundings join in
            h=40960; F=far_nodes(16,h); f=h-H; k=f//16; n=A[0].shape[0]; e=(np.minimum.reduce(np.meshgrid(np.arange(n),np.arange(n))),); d=np.minimum(np.arange(n),np.arange(n)[::-1]); d=np.minimum(d[:,None],d[None]); w=np.clip((d*16-120)/400,0,1)
            F[k:k+n,k:k+n]=F[k:k+n,k:k+n]*(1-w)+A[0]*w; B=[F.astype('f4')]
            for a,v in zip(A[1:],(0,0,0,235)): b=np.full(F.shape,v,'u1'); b[k:k+n,k:k+n]=np.where(w>.5,a,v); B.append(b)
            A=B; Hh=h
        elif l<5: Hh=H
        c=C*2**l; q=int(Hh/(256*c)+.999); 
        with ThreadPoolExecutor(14) as ex: k=sum(ex.map(lambda t:tile(l,*t,A,Hh),[(i,j) for i in range(-q,q) for j in range(-q,q)]))
        log('height level',l,k); A=[a[::2,::2] for a in A]

@njit(parallel=True,cache=False)
def _rows(prev,sp,o,shift,drop):
    n=prev.size
    for j in prange(n):
        p=j+shift; k=int(p); f=p-k
        if k+1>=n: k=n-2;f=1.
        a=prev[k]*(1-f)+prev[k+1]*f; b=sp[k]*(1-f)+sp[k+1]*f; o[j]=max(a,b)-drop
def sweep(s,az,el,c):                         # height of the shadow volume above every node, marching away from the sun (sun in the east-south-east)
    ex,sz=np.sin(np.radians(az)),-np.cos(np.radians(az)); shift=sz/ex; drop=c/ex*np.tan(np.radians(el)); s=np.ascontiguousarray(s.T); o=np.full(s.shape,-1e3,'f4')
    for i in range(s.shape[0]-2,-1,-1): _rows(o[i+1],s[i+1],o[i],shift,drop)
    return o.T
@njit(parallel=True,cache=False)
def skyview(s,c):
    n,m=s.shape;o=np.zeros((n,m),np.float32);st=np.array([1,2,3,5,8,13,22,36])
    for j in prange(n):
        for i in range(m):
            t=0.
            for a in range(12):
                dx,dz=np.cos(a*np.pi/6),np.sin(a*np.pi/6);q=0.
                for k in st:
                    y,x=int(j+dz*k+.5),int(i+dx*k+.5)
                    if 0<=y<n and 0<=x<m: q=max(q,(s[y,x]-s[j,i])/(k*c))
                t+=1/(1+q*q)
            o[j,i]=t/12
    return o
@njit(cache=False)
def crowns(t,nd):
    n,m=t.shape;r=[]
    for j in range(12,n-12):
        for i in range(12,m-12):
            h=t[j,i]
            if h<1.8: continue
            w=2 if h<6 else 3 if h<12 else 4 if h<20 else 5; ok=True
            for b in range(-w,w+1):
                for a in range(-w,w+1):
                    if a*a+b*b<=w*w and (t[j+b,i+a]>h or (t[j+b,i+a]==h and (b<0 or (b==0 and a<0)))): ok=False;break
                if not ok:break
            if not ok: continue
            s=0.                              # crown radius: how far the canopy carries on before it drops or rises again
            for q in range(12):
                dx,dz=np.cos(q*np.pi/6),np.sin(q*np.pi/6);p=h;k=1
                while k<18:
                    y,x=int(j+dz*k+.5),int(i+dx*k+.5)
                    if y<0 or x<0 or y>=n or x>=m: break
                    v=t[y,x]
                    if v<h*.45 or v>p+.25: break
                    p=min(p,v);k+=1
                s+=k*.5
            mx=0.
            for b in range(-2,3):
                for a in range(-2,3): mx=max(mx,nd[j+b,i+a])
            r.append((float(j),float(i),max(h,mx),min(max(s/12+.25,.7),.42*h+.8)))
    return np.array(r) if len(r)>0 else np.zeros((0,4))

# ---------------- photo pyramid
@lru_cache(12)
def _open(f): return rasterio.open(f)
def grab(l,ix,iz):                            # source pixels for one tile, linear light; returns rgb, valid
    px=.2*2**l; n=512; X,Z=ix*n*px,iz*n*px; a=np.zeros((n,n,3),'u1'); v=np.zeros((n,n),bool); nm,pp=('dop20',.2) if l==0 else ('dop40',.4); k=int(1000/pp+.5)
    for e in range(int((X+OX)//1000),int((X+OX+n*px-.01)//1000)+1):
        for m in range(int((OY-Z-n*px+.01)//1000),int((OY-Z-.01)//1000)+1):
            f=f'{R}{nm}_data_32{e}_{m}.tif'
            if not ok(f): continue
            c0=round((X-(e*1000-OX))/px); r0=round((Z-(OY-(m+1)*1000))/px); c1,r1=max(c0,0),max(r0,0); c2,r2=min(c0+n,k),min(r0+n,k)
            if c2<=c1 or r2<=r1: continue
            a[r1-r0:r2-r0,c1-c0:c2-c0]=_open(f).read([1,2,3],window=((r1,r2),(c1,c2))).transpose(1,2,0); v[r1-r0:r2-r0,c1-c0:c2-c0]=True
    return a,v
def leaf(t):
    l,ix,iz=t; a,v=grab(l,ix,iz)
    if not v.any() and not (l and any(os.path.exists(f'{out}/o/{l-1}/{ix*2+q%2}_{iz*2+q//2}.jpg') for q in range(4))): return None
    p=f'{out}/o/{l}/{ix}_{iz}'
    if l>0:                                    # sharper children win where they exist
        for q in range(4):
            c=f'{out}/o/{l-1}/{ix*2+q%2}_{iz*2+q//2}.jpg'
            if os.path.exists(c):
                b=lin(np.asarray(Image.open(c))).reshape(256,2,256,2,3).mean((1,3)); w=np.asarray(Image.open(c[:-4]+'.png')).reshape(256,2,256,2).min((1,3))>0 if os.path.exists(c[:-4]+'.png') else np.ones((256,256),bool); s=np.s_[(q//2)*256:(q//2)*256+256,(q%2)*256:(q%2)*256+256]; a[s][w]=srgb(b)[w]; v[s]|=w
    Image.fromarray(a).save(p+'.jpg',quality=89 if l==0 else 90,subsampling=0 if l==0 else 1)
    if not v.all(): Image.fromarray((v*255).astype('u1')).save(p+'.png')
    return t
def ortho():
    for l in range(10): os.makedirs(f'{out}/o/{l}',exist_ok=True)
    S=lambda l:512*.2*2**l; have={}
    with ProcessPoolExecutor(14) as ex:
        for l in(0,1):
            q=int(5000/S(l))+1; have[l]={t[1:] for t in ex.map(leaf,[(l,i,j) for i in range(-q,q) for j in range(-q,q)],chunksize=16) if t}; log('photo level',l,len(have[l]))
    far=lin(np.load(wd+'/far_rgb.npy').transpose(1,2,0)); near=np.zeros((1600,1600,3),'f4'); nv=np.zeros((1600,1600),'f4')
    load=lambda l,i,j:(lin(np.asarray(Image.open(f'{out}/o/{l}/{i}_{j}.jpg'))),(np.asarray(Image.open(p))>0) if os.path.exists(p:=f'{out}/o/{l}/{i}_{j}.png') else np.ones((512,512),bool))
    def merge(l,i,j,cur):
        a=np.zeros((512,512,3),'f4'); v=np.zeros((512,512),'f4')
        for q in range(4):
            k=(i*2+q%2,j*2+q//2)
            if k in cur: b,w=cur[k]; w=w.astype('f4'); W=w.reshape(256,2,256,2).mean((1,3)); s=np.s_[(q//2)*256:(q//2)*256+256,(q%2)*256:(q%2)*256+256]; a[s]=(b*w[...,None]).reshape(256,2,256,2,3).mean((1,3))/np.maximum(W,1e-3)[...,None]; v[s]=W>.5
        return a,v>0
    cur={k:load(1,*k) for k in have[1]}; L={1:cur}
    for l in range(2,7): cur={(i,j):merge(l,i,j,cur) for i,j in {(a//2,b//2) for a,b in cur}}; L[l]=cur
    # match the satellite colours to the aerial photos where both exist
    A=[];B=[]
    for (i,j),(a,v) in L[6].items():
        x0=int((i*512*12.8+40960)/12.8); z0=int((j*512*12.8+40960)/12.8); f=far[z0:z0+512,x0:x0+512]; A.append(np.log(a[v]+.003)); B.append(np.log(f[v]+.003))
    if A:                                      # (nothing to match while the photos are still downloading)
        A,B=np.concatenate(A),np.concatenate(B); m=(A.mean(0),A.std(0),B.mean(0),B.std(0)); far=(np.exp((np.log(far+.003)-m[2])/m[3]*m[1]*.9+m[0])-.003).clip(0,1); log('colour match',m)
    def write(l,i,j):
        a,v=L.get(l,{}).get((i,j),(None,None)); px=.2*2**l
        if a is None or not v.all():
            k=((np.arange(512)+.5)*px+i*512*px+40960)/12.8-.5; kz=((np.arange(512)+.5)*px+j*512*px+40960)/12.8-.5; g=np.meshgrid(kz,k,indexing='ij'); f=np.stack([N.map_coordinates(far[...,c],g,order=1,mode='nearest') for c in range(3)],-1)
            if a is None: a=f
            else:
                d=N.distance_transform_edt(v)*px; w=np.clip(d/90,0,1)[...,None]; a=a*w+f*(1-w)
        Image.fromarray(srgb(a)).save(f'{out}/o/{l}/{i}_{j}.jpg',quality=91,subsampling=1)
    F=far
    for l in range(1,10):
        q=int(40960/S(l)+.999); T=list(L[l]) if l<5 else [(i,j) for i in range(-q,q) for j in range(-q,q)]
        if l==1: T=[k for k in T if not L[1][k][1].all()]
        with ThreadPoolExecutor(12) as ex: list(ex.map(lambda t:write(l,*t),T))
        log('photo level',l,len(T))
    for f in glob.glob(out+'/o/*/*.png'): os.remove(f)
    z=lambda k,l:sorted(os.path.basename(f).rsplit('.',1)[0] for f in glob.glob(f'{out}/{k}/{l}/*.*'))
    json.dump({'o':[z('o',l) for l in range(10)],'h':[z('h',l) for l in range(9)],'sun':SUN},open(out+'/index.json','w'),separators=(',',':'))
if what in('fields','all'): fields()
if what in('ortho','all'): ortho()
if what in('lamps','fields','all'):            # street lamps from OpenStreetMap: x,z
    q=[(e['lon'],e['lat']) for e in json.load(open(wd+'/osm.json'))['elements'] if e['type']=='node' and e.get('tags',{}).get('highway')=='street_lamp']; X,Y=transform('EPSG:4326','EPSG:25832',*zip(*q)); np.stack([np.array(X)-OX,OY-np.array(Y)],1).astype('<f4').tofile(out+'/lamps.bin'); log('lamps',len(q))
log('done')
