"""Flat copy of the page (no shared parent folder), for hosting.  usage: python -I bundle.py WEB OUT      WEB = the folder holding lib/, shaders.js, style.css and wuerzburg/"""
import sys,re,os,shutil
web,out=sys.argv[1:3]; os.makedirs(out,exist_ok=True); rd=lambda p:open(f'{web}/{p}').read()
def wr(n,s): open(f'{out}/{n}','w').write(s)
def sub(s,*L):
    for a,b in L: assert a in s,a; s=s.replace(a,b)
    return s
s=rd('shaders.js'); wr('base.js',sub(s,("import {rockShadowGLSL} from './rocks.js';","const rockShadowGLSL='';")))
wr('shaders.js',sub(rd('wuerzburg/shaders.js'),("'../shaders.js'","'./base.js'")))
wr('main.js',sub(rd('wuerzburg/main.js'),("'../lib/three.module.min.js'","'./three.module.min.js'")))
for n in('tiles.js','trees.js','modes.js','vehicles.js','device.js','net.js'): shutil.copy(f'{web}/wuerzburg/{n}',out)
shutil.copy(f'{web}/lib/three.module.min.js',out); shutil.copy(f'{web}/style.css',out)
h=re.sub(r'\n  <a class="other".*?</a>','',sub(rd('wuerzburg/index.html'),('../style.css','style.css')))
D='Fly, walk, drive or paraglide through the real Würzburg in your browser: surveyed terrain, 70,000 buildings and 640,000 trees.'
h=h.replace('<title>Würzburg flyover</title>',f'<title>Würzburg flyover</title>\n<meta name="description" content="{D}">'); wr('index.html',h); print(sorted(os.listdir(out)))
