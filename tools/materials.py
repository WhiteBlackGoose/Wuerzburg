"""Fetch CC0 photoscanned materials (Poly Haven) and pack them as detail maps.  usage: python -I materials.py WEBDATA [wuerzburg]
mat_c_N.jpg: colour relative to its own mean (value 0.4 = mean, gamma 2.2).  mat_n_N.jpg: normal x, normal y, height."""
import io,json,sys,urllib.request,numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from concurrent.futures import ThreadPoolExecutor
UA={'User-Agent':'asset-fetch/1.0'}; get=lambda u:urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=90).read()
M=[('rocks_ground_02',.5),('rocks_ground_08',.5),('marble_cliff_02',.4),('snow_02',.3),('rocky_terrain_03',0.)]   # name, share of own hue kept
def one(a):
    i,(n,hue)=a; f=json.loads(get('https://api.polyhaven.com/files/'+n))
    def im(k,m):
        e=f[k]['2k']; e=e.get('jpg') or e['png']; return Image.open(io.BytesIO(get(e['url']))).convert(m).resize((1024,1024),Image.LANCZOS)
    c=(np.asarray(im('Diffuse','RGB'))/255.)**2.2+1e-4; nk='nor_gl'; nr=np.asarray(im(nk,'RGB')); h=np.asarray(im('Displacement','L')).astype(float); 
    l=c@np.array([.3,.55,.15]); lo=gaussian_filter(l,110,mode='wrap')            # flatten broad gradients that would reveal tiling
    r=c/lo[...,None]; L=(l/lo)[...,None]; tint=r/L; tint/=tint.mean((0,1)); r=L*(1-hue+hue*tint)
    if 'AO' in f: ao=np.asarray(im('AO','L'))/255.; r*=(ao/ao.mean())[...,None]**.6
    r/=r.mean((0,1)); u=lambda x:(np.clip(x,0,1)*255+.5).astype('u1')
    Image.fromarray(u((r*.4)**(1/2.2))).save(f'{sys.argv[1]}/mat_c_{i}.jpg',quality=88)
    a,b=np.percentile(h,[.5,99.5]); Image.fromarray(np.dstack([nr[...,0],nr[...,1],u((h-a)/(b-a))])).save(f'{sys.argv[1]}/mat_n_{i}.jpg',quality=90,subsampling=0); print(n,'ok',flush=True)
if len(sys.argv)>2 and sys.argv[2]=='wuerzburg':
    M=[('leafy_grass',.5),('asphalt_02',.3),('brown_mud_03',.4),('forrest_ground_01',.6),('gravelly_sand',.4),('cobblestone_floor_08',.4),('clay_roof_tiles_02',.35),('white_rough_plaster',.2),('sandstone_blocks_04',.5),('rocks_ground_02',.4)]
with ThreadPoolExecutor(5) as ex: list(ex.map(one,enumerate(M)))
