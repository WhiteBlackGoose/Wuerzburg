"""Resumable download of Bavarian open survey data (LDBV, CC BY 4.0), nearest tiles first.  usage: python -I download.py RAWDIR"""
import os,subprocess,sys
from concurrent.futures import ThreadPoolExecutor
out=sys.argv[1]; B='https://download1.bayernwolke.de/a/'; CX,CY=566.9,5515.9
E,Nn=range(562,572),range(5511,5521); near=lambda e,n:564<=e<570 and 5513<=n<5519
J=[]
for e in E:
    for n in Nn:
        d=max(abs(e+.5-CX),abs(n+.5-CY))
        J+=[(d-3,f'dgm/dgm1/{e}_{n}.tif'),(d,f'dom20/DOM/32{e}_{n}_20_DOM.tif'),(d-.2,f'dop20/data/32{e}_{n}.tif' if near(e,n) else f'dop40/data/32{e}_{n}.tif')]
for e in range(562,572,2):
    for n in range(5510,5521,2): J.append((max(abs(e+1-CX),abs(n+1-CY))-1.5,f'lod2/citygml/{e}_{n}.gml'))
def get(j):
    f=f"{out}/{j[1].replace('/','_')}"
    if os.path.exists(f+'.ok'): return
    for k in range(6):
        r=subprocess.run(['curl','-sS','-f','-C','-','--connect-timeout','20','--speed-limit','2000','--speed-time','40','-o',f,B+j[1]],capture_output=True,text=True)
        if r.returncode==0 or (r.returncode in(22,33) and '416' in r.stderr): open(f+'.ok','w').close(); print('ok',j[1],os.path.getsize(f)//1000,'kB',flush=True); return
        if '404' in r.stderr: print('missing',j[1],flush=True); return
    print('FAILED',j[1],r.stderr.strip(),flush=True)
with ThreadPoolExecutor(6) as ex: list(ex.map(get,sorted(J)))
print('ALL DONE',flush=True)
