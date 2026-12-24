"""Compact copy of the data for web hosting (GitHub Pages allows 1 GB).  usage: python -I pack.py DATA OUT
Heights: 258x258 nodes (one node of margin, so the browser can work out the slopes), 2-D differences, zigzag, byte planes.
Then object height, class, shadow top, and the smooth sky view on every 4th/2nd node.  Photos: WebP.  Houses: per-field differences between triangles."""
import sys,os,gzip,json,shutil,glob,numpy as np
from PIL import Image
from concurrent.futures import ProcessPoolExecutor
def sizes(d):
    # file sizes in kB go into the index, so the page can show the whole download and the time left
    ix=json.load(open(d+'/index.json')); e=ix.get('ext','jpg'); k=lambda f:-(-os.path.getsize(f)//1000)
    for f in glob.glob(d+'/mat_*.jpg'): Image.open(f).convert('RGB').resize((512,512),Image.LANCZOS).save(f.replace('mat_','low_'),quality=88)   # phones
    ix['kb']={'h':[[k(f'{d}/h/{l}/{n}.bin') for n in v] for l,v in enumerate(ix['h'])],'o':[[k(f'{d}/o/{l}/{n}.{e}') for n in v] for l,v in enumerate(ix['o'])],
      'b':{os.path.basename(f)[:-4]:k(f) for f in glob.glob(d+'/b/*.bin')},'f':{os.path.basename(f):k(f) for f in sorted(glob.glob(d+'/*.jpg'))+[d+'/cars.bin',d+'/lamps.bin']}}
    json.dump(ix,open(d+'/index.json','w'),separators=(',',':'))
if sys.argv[1]=='sizes': sizes(sys.argv[2]); sys.exit()      # python -I pack.py sizes DATA
src,out=sys.argv[1:3]; ix=json.load(open(src+'/index.json')); R0=2560
zz=lambda d:((d<<1)^(d>>31)).astype('<u2')
planes=lambda z:z.astype('<u2').view('u1').reshape(-1,2).T.tobytes()
def raw(l,i,j):
    f=f'{src}/h/{l}/{i}_{j}.bin'
    if not os.path.exists(f): return None
    r=np.frombuffer(gzip.decompress(open(f,'rb').read()),'u1').reshape(8,256,256); return np.cumsum(r[0].astype('u2')|(r[1].astype('u2')<<8),1,dtype='u2'),r
def height(a):
    l,i,j=a; h,r=raw(l,i,j); H=np.zeros((258,258),'i4'); H[1:257,1:257]=h
    def side(di,dj,dst,s,edge):
        n=raw(l,i+di,j+dj); H[dst]=n[0][s] if n else edge
    side(-1,0,np.s_[1:257,0],np.s_[:,255],2*h[:,0].astype('i4')-h[:,1]); side(1,0,np.s_[1:257,257],np.s_[:,0],2*h[:,255].astype('i4')-h[:,254])
    side(0,-1,np.s_[0,1:257],np.s_[255,:],2*h[0].astype('i4')-h[1]); side(0,1,np.s_[257,1:257],np.s_[0,:],2*h[255].astype('i4')-h[254])
    for y,yy in((0,1),(257,256)):
        for x,xx in((0,1),(257,256)): H[y,x]=(H[y,xx]+H[yy,x])//2
    d=H.copy(); d[:,1:]-=H[:,:-1]; e=d.copy(); e[1:]-=d[:-1]; e=((e+32768)&65535)-32768
    k=4 if l==0 else 2 if l==1 else 1; ao=r[7].astype('f4')
    if k>1: n=256//k; q=np.minimum(np.arange(n+1)*k,255); ao=ao[np.ix_(q,q)]
    ao=ao.round().astype('u1'); df=lambda p:np.diff(p,axis=1,prepend=0).astype('u1').tobytes()
    b=gzip.compress(planes(zz(e).ravel())+r[4].tobytes()+r[5].tobytes()+r[6].tobytes()+df(ao),9,mtime=0); open(f'{out}/h/{l}/{i}_{j}.bin','wb').write(b); return len(b)
def photo(a):
    l,n=a; f=f'{out}/o/{l}/{n}.webp'; Image.open(f'{src}/o/{l}/{n}.jpg').convert('RGB').save(f,'WEBP',quality=82 if l<2 else 85,method=5); return os.path.getsize(f)
def house(f):
    w=np.fromfile(f,'<u2').reshape(-1,12).astype('i4'); q=w.copy(); q[3:]-=w[:-3]; q=((q+32768)&65535)-32768; b=gzip.compress(planes(zz(q).T.ravel()),9,mtime=0); open(f'{out}/b/{os.path.basename(f)}','wb').write(b); return len(b)
if __name__=='__main__':
    S=128
    ix['h'][0]=[n for n in ix['h'][0] if all(-R0<=int(v)*S<R0 for v in n.split('_'))]
    for k in('h','o'):
        for l in range(len(ix[k])): os.makedirs(f'{out}/{k}/{l}',exist_ok=True)
    os.makedirs(out+'/b',exist_ok=True); shutil.copytree(src+'/t',out+'/t',dirs_exist_ok=True)
    for f in glob.glob(src+'/*.jpg')+[src+'/cars.bin',src+'/lamps.bin']: shutil.copy(f,out)
    shutil.copy(src+'/b/index.json',out+'/b/')
    with ProcessPoolExecutor(12) as ex:
        a=ex.map(height,[(l,*map(int,n.split('_'))) for l,v in enumerate(ix['h']) for n in v],chunksize=16); b=ex.map(photo,[(l,n) for l,v in enumerate(ix['o']) for n in v],chunksize=16); c=ex.map(house,glob.glob(src+'/b/*.bin'))
        for n,x in(('heights',a),('photos',b),('houses',c)): print(n,sum(x)//10**6,'MB',flush=True)
    ix.update(pack=1,ext='webp'); json.dump(ix,open(out+'/index.json','w'),separators=(',',':')); sizes(out)
    print('total',sum(os.path.getsize(f) for f in glob.glob(out+'/**',recursive=True) if os.path.isfile(f))//10**6,'MB')
