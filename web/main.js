import * as T from './three.module.min.js';
import * as S from './shaders.js';
import {Tiles,tileGLSL,shadowGLSL} from './tiles.js';
import {Trees} from './trees.js';
import {LOW,Q} from './device.js';
import {net,mb} from './net.js';
import {Modes} from './modes.js';
import {Vehicles} from './vehicles.js';
const $=i=>document.getElementById(i),cv=$('view'),clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const LIMIT=25000,CEIL=5000,ROOT=40960;

const WX=[
 {name:'Summer clouds',text:'Fair-weather cumulus at 1,400 m, light easterly',layer:[1400,2050,.36,.016],haze:2.6e-5,cirrus:.3,over:0,snow:0,wind:[-4,1.5]},
 {name:'As recorded',text:'11 August 2025, 08:40 UTC: 22 °C, cloudless, wind 2.5 m/s from the east-north-east (ERA5)',layer:[1400,2050,0,.016],haze:2.4e-5,cirrus:0,over:0,snow:0,wind:[-2.3,.8]},
 {name:'Valley mist',text:'Morning mist lying along the Main, clear on the hills',layer:[150,262,.60,.012],haze:6e-5,cirrus:.4,over:.05,snow:0,wind:[-1.2,.5]},
 {name:'Grey sky',text:'Low overcast, soft light',layer:[900,1700,.84,.011],haze:9e-5,cirrus:0,over:.85,snow:0,wind:[5,-2]}];
const PLACES=[['Old Main Bridge',-170,-215,85,236,-13],['Marienberg Fortress',-420,640,100,317,-10],['Residence',640,260,80,298,-15],['Cathedral',300,60,60,305,-10],['Käppele',-480,1055,55,306,-8],['Vineyards',-700,-900,90,292,-6]];

const R=new T.WebGLRenderer({canvas:cv,antialias:false,powerPreference:'high-performance'});
R.autoClear=false;R.outputColorSpace=T.LinearSRGBColorSpace;
const cam=new T.PerspectiveCamera(62,1,.3,120000);cam.rotation.order='YXZ';
const el=41.2*Math.PI/180,az=118.5*Math.PI/180,I=20;
const sun=new T.Vector3(Math.sin(az)*Math.cos(el),Math.sin(el),-Math.cos(az)*Math.cos(el));
const U={tSky:{value:null},tNoise:{value:null},tVol:{value:null},uCam:{value:cam.position},uSun:{value:sun},uSunE:{value:new T.Vector3()},uSkyE:{value:new T.Vector3()},
 uTime:{value:0},uFrameT:{value:0},uHaze:{value:0},uOver:{value:0},uLayer:{value:new T.Vector4()},uWind:{value:new T.Vector2()},uInvVP:{value:new T.Matrix4()},uAgl:{value:0},uCirrus:{value:0}};

// ---- loading
let fixedLeft=0,lowMat=false;
async function bytes(u){const r=await fetch(u);if(!r.ok)throw Error(u+' '+r.status);
  const rd=r.body.getReader(),parts=[];for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);net.add(value.length);fixedLeft=Math.max(0,fixedLeft-value.length);}
  return new Blob(parts);}
async function matArray(k,n){const im=await Promise.all([...Array(n).keys()].map(async i=>createImageBitmap(await bytes(`data/${lowMat?'low':'mat'}_${k}_${i}.jpg`),{colorSpaceConversion:'none',premultiplyAlpha:'none'})));
  const w=Q.mat,c=document.createElement('canvas');c.width=c.height=w;const g=c.getContext('2d',{willReadFrequently:true}),d=new Uint8Array(w*w*4*n);im.forEach((b,i)=>{g.drawImage(b,0,0,w,w);d.set(g.getImageData(0,0,w,w).data,w*w*4*i);});
  const t=new T.DataArrayTexture(d,w,w,n);t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.anisotropy=8;t.needsUpdate=true;return t;}
// ---- fullscreen passes
const tri=new T.BufferGeometry();tri.setAttribute('position',new T.BufferAttribute(new Float32Array([-1,-1,0,3,-1,0,-1,3,0]),3));
const qcam=new T.Camera();
const mat=(v,f,u={},o={})=>new T.ShaderMaterial({vertexShader:v,fragmentShader:f,uniforms:u,depthTest:false,depthWrite:false,...o});
const quad=m=>{const s=new T.Scene(),q=new T.Mesh(tri,m);q.frustumCulled=false;s.add(q);return s;};
const pass=(s,rt)=>{R.setRenderTarget(rt);R.render(s,qcam);};

// ---- tileable noise: r,g = two fbm fields, b,a = gradient of r
function noise2(n=512){let sd=7;const rnd=()=>((sd=Math.imul(sd,1664525)+1013904223|0)>>>0)/2**32,f=[new Float32Array(n*n),new Float32Array(n*n)];
  for(const a of f)for(let p=4,amp=1;p<=256;p*=2,amp*=.56){const g=Float32Array.from({length:p*p},rnd),s=p/n;
    for(let y=0,i=0;y<n;y++){const fy=y*s,y0=fy|0,ty=fy-y0,wy=ty*ty*(3-2*ty),r0=y0*p,r1=(y0+1)%p*p;
      for(let x=0;x<n;x++,i++){const fx=x*s,x0=fx|0,tx=fx-x0,wx=tx*tx*(3-2*tx),x1=(x0+1)%p;
        const u=g[r0+x0]*(1-wx)+g[r0+x1]*wx,v=g[r1+x0]*(1-wx)+g[r1+x1]*wx;a[i]+=amp*(u*(1-wy)+v*wy);}}}
  for(const a of f){let m=0,v=0;for(const x of a)m+=x;m/=a.length;for(const x of a)v+=(x-m)**2;v=Math.sqrt(v/a.length);for(let i=0;i<a.length;i++)a[i]=clamp(.5+(a[i]-m)/v*.19,0,1);}
  const d=new Uint8Array(n*n*4),h=f[0];
  for(let y=0,i=0;y<n;y++)for(let x=0;x<n;x++,i++){const gx=h[y*n+(x+n-1)%n]-h[y*n+(x+1)%n],gy=h[(y+n-1)%n*n+x]-h[(y+1)%n*n+x];
    d.set([h[i]*255,f[1][i]*255,clamp(.5+gx*3,0,1)*255,clamp(.5+gy*3,0,1)*255],i*4);}
  const t=new T.DataTexture(d,n,n);t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.anisotropy=8;t.needsUpdate=true;return t;}
// ---- tileable Worley volume for clouds: r = billow shape, g = fine erosion
function noise3(n=64){let sd=11;const rnd=()=>((sd=Math.imul(sd,1664525)+1013904223|0)>>>0)/2**32;
  const layer=c=>{const P=Float32Array.from({length:c**3*3},rnd),o=new Float32Array(n**3);
    for(let z=0,i=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++,i++){const X=x*c/n,Y=y*c/n,Z=z*c/n,a=X|0,b=Y|0,e=Z|0;let m=9;
      for(let dz=-1;dz<2;dz++)for(let dy=-1;dy<2;dy++)for(let dx=-1;dx<2;dx++){const k=(((e+dz+c)%c*c+(b+dy+c)%c)*c+(a+dx+c)%c)*3;
        const u=a+dx+P[k]-X,v=b+dy+P[k+1]-Y,w=e+dz+P[k+2]-Z,q=u*u+v*v+w*w;if(q<m)m=q;}
      o[i]=1-Math.min(1,Math.sqrt(m));}return o;};
  const A=layer(4),B=layer(8),C=layer(16),d=new Uint8Array(n**3*2);
  for(let i=0;i<n**3;i++){d[i*2]=clamp((A[i]*.6+B[i]*.28+C[i]*.12-.2)*1.55,0,1)*255;d[i*2+1]=clamp((B[i]*.4+C[i]*.6-.15)*1.4,0,1)*255;}
  const t=new T.Data3DTexture(d,n,n,n);t.format=T.RGFormat;t.wrapS=t.wrapT=t.wrapR=T.RepeatWrapping;t.minFilter=t.magFilter=T.LinearFilter;t.unpackAlignment=1;t.needsUpdate=true;return t;}

let ready=false,tiles,trees,terrain,geo,patches,grass,rtS,rtC,rtM,hist=[],hi=0,bloom=[],expo=[],ei=0,resetH=1;
const scene=new T.Scene();let cloudQ,finalQ,compQ,taaQ,downQ,upQ,expQ,lastG=200;
const groundAt=(x,z)=>{const g=tiles.ground(x,z);return g===g?(lastG=g):lastG;},thing={cls:0,h:0};
// highest thing you can stand on here: roofs and bridge decks count, trees do not
const topAt=(x,z)=>{const g=groundAt(x,z),t=tiles.thing(x,z,thing);return t.cls===5||t.cls===9?g+t.h:g;};

function bake(){ // sky lookup, sun and sky irradiance
  const w=512,h=256,rt=new T.WebGLRenderTarget(w,h,{type:T.HalfFloatType,minFilter:T.LinearFilter,magFilter:T.LinearFilter,wrapS:T.RepeatWrapping,depthBuffer:false});
  R.extensions?.get?.('OES_texture_float_linear');
  pass(quad(mat(S.fsVert,S.skyBake,{uSun:U.uSun,uI:{value:I}})),rt);U.tSky.value=rt.texture;
  const hp=new Uint16Array(w*h*4);R.readRenderTargetPixels(rt,0,0,w,h,hp);const px=Float32Array.from(hp,T.DataUtils.fromHalfFloat);const e=[0,0,0];
  for(let y=h/2;y<h;y++){const q=((y+.5)/h-.5)*2,E=q*q*Math.PI/2,dE=2*q*(2/h)*Math.PI/2,k=Math.sin(E)*Math.cos(E)*dE*2*Math.PI/w;for(let x=0;x<w;x++)for(let c=0;c<3;c++)e[c]+=px[(y*w+x)*4+c]*k;}
  U.uSkyE.value.set(...e);
  const am=1/Math.sin(el);U.uSunE.value.set(...[[5.8,.65],[13.5,1.88],[33.1,.085]].map(([r,o])=>I*Math.exp(-am*(r*8e-3+3.5e-6*1300+o*15e-3))));}

// ---- houses: one mesh per 500 m block, the plain shells first, roof detail behind them in the same buffers
const city=[];let cityMat;
let cityKb={};const near=c=>{const p=cam.position;return Math.hypot(Math.max(c.minx-p.x,0,p.x-c.maxx),Math.max(c.minz-p.z,0,p.z-c.maxz))<(LOW?700:1500);},chunkB=c=>(cityKb[c.f]??190)*1000,cityLeft=()=>city.reduce((n,c)=>n+(near(c)&&!c.mesh&&!(c.fail>4)?chunkB(c):0),0);
async function loadCity(){const ix=await(await fetch('data/b/index.json')).json();for(const c of ix.chunks)city.push({...c,state:0,box:new T.Box3(new T.Vector3(c.minx,c.y0-3,c.minz),new T.Vector3(c.maxx,c.y1+2,c.maxz))});}
let cityBusy=0;function stepCity(only){const p=cam.position;let best=null,bd=1e9;
  for(const c of city){const dx=Math.max(c.minx-p.x,0,p.x-c.maxx),dz=Math.max(c.minz-p.z,0,p.z-c.maxz),d=Math.hypot(dx,dz);
    if(c.mesh&&LOW&&d>Q.city*1.35){scene.remove(c.mesh);c.mesh.geometry.dispose();c.mesh=null;c.state=0;continue;}if(c.mesh){c.mesh.visible=fr.intersectsBox(c.box);const a=Math.hypot(d,Math.max(0,p.y-c.y1));c.mesh.geometry.setDrawRange(0,a<Q.cityNear?c.far+c.near:c.far);}else if(!c.state&&d<bd&&!(c.retry>performance.now())){bd=d;best=c;}}
  if(tiles&&best&&cityBusy<4&&bd<Q.city&&(!only||near(best))){best.state=1;cityBusy++;tiles.house(best.f).then(({xz,ys,nk,uv,cc})=>{net.add(chunkB(best));
      const g=new T.BufferGeometry(),A=(k,a,C,m)=>g.setAttribute(k,new T.BufferAttribute(new C(a.buffer),m));A('aXZ',xz,Int16Array,2);A('aYS',ys,Uint16Array,2);A('aN',nk,Int8Array,4);A('aUV',uv,Uint16Array,4);A('aC',cc,Uint8Array,4);
      const v=new T.Vector2(best.cx,best.cz),m=new T.Mesh(g,cityMat);m.frustumCulled=false;m.onBeforeRender=()=>{cityMat.uniforms.uCtr.value=v;cityMat.uniformsNeedUpdate=true;};scene.add(m);best.mesh=m;for(const a of Object.values(g.attributes))a.onUpload(function(){this.array=null;});
    }).catch(()=>{best.state=0;best.fail=(best.fail||0)+1;best.retry=performance.now()+Math.min(6e4,800*2**best.fail);}).finally(()=>cityBusy--);}}

// ---- cars: one low-poly body, shaped by a side profile; colours come from the photo
let cars,carData;function carGeo(){const pr=[[-.5,.30,.46],[-.49,.52,.56],[-.40,.60,.62],[-.34,.63,.66],[-.20,.92,.93],[-.06,1,1],[.08,.98,.985],[.17,.90,.91],[.30,.62,.65],[.44,.53,.57],[.495,.42,.47],[.5,.28,.40]],pos=[],part=[],ix=[];
  const ring=([x,belt,top])=>{const cab=top>.67,b=Math.min(belt,.62),e=.5-Math.max(0,Math.abs(x)-.42)*.9,t=cab?.5-.16*(top-.62)/.38-.03:e-.03;return[[x,.13,-e+.02],[x,.32,-e],[x,b,-e],[x,cab?top-.045:top-.02,-t],[x,top,-t+.05],[x,top,t-.05],[x,cab?top-.045:top-.02,t],[x,b,e],[x,.32,e],[x,.13,e-.02]];};
  pr.forEach((q,i)=>{for(const v of ring(q)){pos.push(...v);part.push(0);}if(i)for(let k=0;k<9;k++){const a=(i-1)*10+k,b=a+10;ix.push(a,b,a+1,a+1,b,b+1);}});
  for(const o of[0,(pr.length-1)*10])for(let k=1;k<9;k++)o?ix.push(o,o+k+1,o+k):ix.push(o,o+k,o+k+1);
  for(const x of[-.31,.31])for(const sd of[-1,1]){const o=pos.length/3,r=.072;pos.push(x,.215,sd*.505);part.push(1);for(let k=0;k<=14;k++){const a=k/14*6.2832;for(const z of[.505,.36]){pos.push(x+Math.cos(a)*r,.215+Math.sin(a)*.215,sd*z);part.push(2);}
      if(k){const c=o+1+k*2;sd>0?ix.push(o,c-2,c):ix.push(o,c,c-2);ix.push(c-2,c-1,c,c,c-1,c+1);}}}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setIndex(ix);g.computeVertexNormals();g.setAttribute('aPart',new T.Float32BufferAttribute(part,1));return g;}
// street lamps from the map
let lamps;async function loadLamps(){lamps=await bytes('data/lamps.bin').then(async b=>new Float32Array(await b.arrayBuffer())).catch(()=>[]);}
let lampM,lampX=1e9,lampZ=0;function stepLamps(){const p=cam.position,n0=lamps.length/2;if(!lampM){const pos=[],nor=[],part=[],ix=[],tube=(y0,r0,y1,r1,t)=>{const o=pos.length/3;for(let k=0;k<=8;k++){const a=k/8*6.2832;for(const[y,r]of[[y0,r0],[y1,r1]]){pos.push(Math.cos(a)*r,y,Math.sin(a)*r);nor.push(Math.cos(a),.15,Math.sin(a));part.push(t);}if(k){const b=o+k*2;ix.push(b-2,b-1,b,b,b-1,b+1);}}};
      tube(0,.11,.9,.09,0);tube(.9,.055,4.1,.04,0);tube(4.1,.10,4.55,.19,1);tube(4.55,.24,4.75,.05,0);const g=new T.InstancedBufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('normal',new T.Float32BufferAttribute(nor,3));g.setAttribute('aPart',new T.Float32BufferAttribute(part,1));g.setIndex(ix);
      for(const[k,n]of[['aP',4],['aD',3],['aCol',3]])g.setAttribute(k,new T.InstancedBufferAttribute(new Float32Array(600*n).fill(k==='aD'?1:.035),n));lampM=new T.Mesh(g,new T.ShaderMaterial({vertexShader:S.carVert,fragmentShader:S.lampFrag,uniforms:{...U},side:T.DoubleSide}));lampM.frustumCulled=false;scene.add(lampM);}
  if(Math.hypot(p.x-lampX,p.z-lampZ)<15&&frame%90)return;lampX=p.x;lampZ=p.z;const A=lampM.geometry.attributes.aP;let n=0;for(let i=0;i<n0&&n<600;i++){const x=lamps[i*2],z=lamps[i*2+1];if(Math.hypot(x-p.x,z-p.z)>650)continue;const t=tiles.thing(x,z,{cls:0,h:0});if(t.cls===5)continue;const g=tiles.ground(x,z);if(g!==g)continue;A.array.set([x,g+(t.cls===9?t.h:0),z,0],n*4);n++;}lampM.geometry.instanceCount=n;A.needsUpdate=true;}
const CARS=Q.cars;async function loadCars(){carData=await bytes('data/cars.bin').then(async b=>new Float32Array(await b.arrayBuffer())).catch(()=>new Float32Array(0));}
function buildCars(){const b=carGeo(),g=new T.InstancedBufferGeometry();for(const k in b.attributes)g.setAttribute(k,b.attributes[k]);g.setIndex(b.index);for(const[k,n]of[['aP',4],['aD',3],['aCol',3]]){const a=new T.InstancedBufferAttribute(new Float32Array(CARS*n),n);a.setUsage(T.DynamicDrawUsage);g.setAttribute(k,a);}
  g.instanceCount=0;cars=new T.Mesh(g,new T.ShaderMaterial({vertexShader:S.carVert,fragmentShader:S.carFrag,uniforms:{...U},side:T.DoubleSide}));cars.frustumCulled=false;scene.add(cars);}
let carX=1e9,carZ=0;function stepCars(){const p=cam.position;if(Math.hypot(p.x-carX,p.z-carZ)<25)return;carX=p.x;carZ=p.z;const A=cars.geometry.attributes,P=A.aP.array,D=A.aD.array,C=A.aCol.array,L=[];
  for(let i=0;i<carData.length;i+=8){const d=Math.hypot(carData[i]-p.x,carData[i+1]-p.z);if(d<900)L.push([d,i]);}if(L.length>CARS)L.sort((a,b)=>a[0]-b[0]);const n=Math.min(CARS,L.length);
  for(let k=0;k<n;k++){const i=L[k][1],c=carData[i+7],h=Math.sin(i*12.9898)*43758.5453,f=h-Math.floor(h);P[k*4]=carData[i];P[k*4+1]=carData[i+2];P[k*4+2]=carData[i+1];P[k*4+3]=carData[i+3]+(f>.5?Math.PI:0);D[k*3]=carData[i+4];D[k*3+1]=carData[i+5];D[k*3+2]=carData[i+6];
    const q=[c/65536&255,c/256&255,c&255].map(v=>(v/255)**2.2),l=(q[0]+q[1]+q[2])/3,m=clamp((l-.05)*.95,.012,.5)/Math.max(l,.004);for(let j=0;j<3;j++)C[k*3+j]=clamp((l+(q[j]-l)*(q[2]>q[0]?.4:1.7))*m,.006,.7);}
  cars.geometry.instanceCount=n;for(const k of['aP','aD','aCol'])A[k].needsUpdate=true;}

async function load(){
  const ix=await(await fetch('data/index.json')).json();cityKb=ix.kb?.b||{};lowMat=LOW&&!!ix.kb?.f['low_c_0.jpg'];
  for(const[f,k]of Object.entries(ix.kb?.f||{}))if(f.startsWith('mat_')?!lowMat:f.startsWith('low_')?lowMat:true)fixedLeft+=k*1000;
  await loadCity();tiles=new Tiles(T,R,ix,'data/');tiles.max=LOW?10:24;
  // tiles and houses around the first view load side by side with the materials; the bar counts all of them
  const spot=()=>tiles.update(cam.position.x,cam.position.z,PLACES[0][3]);let shown=0,last=0,seen=-1,lt=performance.now();spot();
  const bar=setInterval(()=>{const left=fixedLeft+tiles.left+cityLeft(),all=net.got+left,now=performance.now();if(net.got!==seen){seen=net.got;lt=now;}shown=Math.max(shown,Math.min(1,net.got/all));
    $('bar').value=shown;$('dl').textContent=left<1000?'Download complete, preparing the graphics':now-lt>8000?`${mb(net.got)} of ${mb(all)} MB, waiting for the connection`:`${mb(net.got)} of ${mb(all)} MB${(e=>e&&', '+e)(net.eta(left))}`;},200);
  const pump=setInterval(spot,40);
  const[mc_,mn_]=await Promise.all([matArray('c',10),matArray('n',10),loadCars(),loadLamps()]);fixedLeft=0;clearInterval(pump);
  Object.assign(U,tiles.uniforms,{tMatC:{value:mc_},tMatN:{value:mn_}});
  U.tNoise.value=noise2();U.tVol.value=noise3();bake();
  geo=new T.InstancedBufferGeometry();const vs=[],ixs=[];for(let z=0;z<65;z++)for(let x=0;x<65;x++)vs.push(x/64,0,z/64);
  for(let z=0;z<64;z++)for(let x=0;x<64;x++){const i=z*65+x;ixs.push(i,i+65,i+1,i+1,i+65,i+66);}
  geo.setAttribute('position',new T.BufferAttribute(new Float32Array(vs),3));geo.setIndex(ixs);
  patches=new T.InstancedBufferAttribute(new Float32Array(1500*4),4);patches.setUsage(T.DynamicDrawUsage);geo.setAttribute('aPatch',patches);
  terrain=new T.Mesh(geo,new T.ShaderMaterial({vertexShader:S.terrainVert(Trees.fadeGLSL),fragmentShader:S.terrainFrag(Trees.fadeGLSL),uniforms:{...U,uAgl:U.uAgl}}));terrain.frustumCulled=false;terrain.renderOrder=1;
  cityMat=new T.ShaderMaterial({vertexShader:S.cityVert,fragmentShader:S.cityFrag,uniforms:{...U,uCtr:{value:new T.Vector2()}}});
  trees=new Trees({T,uniforms:U,common:S.common,renderer:R,shadowGLSL:tileGLSL+shadowGLSL,loadChunk:async(i,j)=>{const r=await fetch(`data/t/${i}_${j}.bin`);return r.ok?r.arrayBuffer():null;}});
  const gg=new T.InstancedBufferGeometry(),gn=Q.grass;gg.setAttribute('position',new T.Float32BufferAttribute([-1,0,0,1,0,0,-.8,.5,0,.8,.5,0,0,1,0],3));gg.setIndex([0,1,2,2,1,3,2,3,4]);
  gg.setAttribute('aB',new T.InstancedBufferAttribute(new Float32Array(gn*4).map(()=>Math.random()),4));gg.instanceCount=gn;
  grass=new T.Mesh(gg,new T.ShaderMaterial({vertexShader:S.grassVert,fragmentShader:S.grassFrag,uniforms:{...U,uR:{value:Q.grassR}},side:T.DoubleSide}));grass.frustumCulled=false;
  const sky=new T.Mesh(tri,mat(S.skyVert,S.skyFrag,U,{depthTest:true,depthFunc:T.LessEqualDepth}));sky.frustumCulled=false;sky.renderOrder=2;scene.add(terrain,sky,trees.object,grass);
  cloudQ=quad(mat(S.skyVert,S.cloudFrag,{...U,tScene:{value:null},uFrame:{value:0},uSteps:{value:64}}));
  const v=x=>({value:x}),V2=()=>v(new T.Vector2());
  compQ=quad(mat(S.fsVert,S.compFrag,{tScene:v(null),tCloud:v(null),uCr:V2(),uSunS:v(new T.Vector4()),uSunE:U.uSunE,uFrame:v(0),uInvVP:U.uInvVP,uCam:U.uCam,uK:v(.8)}));
  taaQ=quad(mat(S.fsVert,S.taaFrag,{tCur:v(null),tHist:v(null),uJit:V2(),uInvVP:v(new T.Matrix4()),uPrevVP:v(new T.Matrix4()),uCam:U.uCam,uReset:v(1),...OB}));
  downQ=quad(mat(S.fsVert,S.downFrag,{tA:v(null),uE:V2()}));upQ=quad(mat(S.fsVert,S.upFrag,{tA:v(null),tB:v(null),uE:V2()}));
  expQ=quad(mat(S.fsVert,S.expFrag,{tA:v(null),tP:v(null),uK:v(1)}));expo=[0,1].map(()=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false}));
  finalQ=quad(mat(S.fsVert,S.finalFrag,{tHist:v(null),tBloom:v(null),tExp:v(null),uTime:U.uTime,uGray:U.uOver}));
  buildCars();vehicles=new Vehicles({T,uniforms:U,kitGLSL:S.kitGLSL,groundAt});scene.add(vehicles.object);vehicles.car(null);vehicles.glider(null);
  modes=new Modes({tiles,trees,cam,groundAt,topAt,thing,carData:()=>carData,say,sfx:bump,wind:()=>[cur.wind[0],cur.wind[1]],sunny:()=>1-cur.over,limit:LIMIT});resize();ready=true;
  // fill the surroundings before letting anyone in
  for(let i=0;;i++){spot();stepCity(true);if(i>10&&tiles.idle&&!cityLeft())break;if(performance.now()-lt>30000)break;await new Promise(r=>setTimeout(r,16));}
  clearInterval(bar);$('load').hidden=true;
  tiles.max=LOW?6:12;$('start').disabled=false;$('start').textContent='Start flying';}

// ---- level of detail: quadtree of morphing patches
const fr=new T.Frustum(),box=new T.Box3(),mvp=new T.Matrix4();
function lod(){const c=cam.position,agl=Math.max(0,c.y-groundAt(c.x,c.z)),a=patches.array;let n=0;U.uAgl.value=agl;
  const go=(x,z,s)=>{const dx=Math.max(x-c.x,0,c.x-x-s),dz=Math.max(z-c.z,0,c.z-z-s),dd=dx*dx+dz*dz,far=Math.sqrt(dd)+s*1.5;
    box.min.set(x,90-far*far/1.47e7,z);box.max.set(x+s,760,z+s);if(!fr.intersectsBox(box))return;
    if(s>32&&Math.sqrt(dd+agl*agl)<s*Q.split){s/=2;go(x,z,s);go(x+s,z,s);go(x,z+s,s);go(x+s,z+s,s);}
    else if(n<1500){a[n*4]=x;a[n*4+1]=z;a[n*4+2]=s;n++;}};
  for(let j=-5;j<5;j++)for(let i=-5;i<5;i++)go(i*8192,j*8192,8192);geo.instanceCount=n;patches.needsUpdate=true;return n;}

// ---- resolution: the scene renders at `scale` and is rebuilt at screen resolution over several frames
const QUAL=LOW?[{name:'Balanced',dpr:2,min:.3,max:.7,ms:.034,steps:Q.cloud},{name:'High',dpr:2,min:.5,max:1,ms:.06,steps:36},{name:'Fast',dpr:1.5,min:.3,max:.6,ms:.024,steps:14}]
 :[{name:'Max',dpr:2,min:.7,max:1,ms:.1,steps:100},{name:'Balanced',dpr:2,min:.4,max:.8,ms:.036,steps:64},{name:'Fast',dpr:1,min:.35,max:.65,ms:.022,steps:36}];
let qi=0,scale=1,W=2,H=2,OW=0,OH=0;
const u=q=>q.children[0].material.uniforms,hdr=(w,h,o={})=>new T.WebGLRenderTarget(Math.max(1,w|0),Math.max(1,h|0),{type:T.HalfFloatType,depthBuffer:false,...o});
function resize(){const q=QUAL[qi],dpr=Math.min(devicePixelRatio||1,q.dpr);scale=clamp(scale,q.min,q.max);
  const ow=Math.max(2,Math.round(innerWidth*dpr)),oh=Math.max(2,Math.round(innerHeight*dpr));
  if(ow!==OW||oh!==OH){OW=ow;OH=oh;R.setPixelRatio(1);R.setSize(OW,OH,false);cam.aspect=innerWidth/innerHeight;cam.fov=cam.aspect<1?75:62;
    [...hist,...bloom].forEach(t=>t.dispose());hist=[hdr(OW,OH),hdr(OW,OH)];bloom=[1,2,3,4,5,6].map(i=>hdr(OW>>i,OH>>i));bloom.push(...bloom.slice(0,5).map(t=>hdr(t.width,t.height)));resetH=1;}
  W=Math.max(2,Math.round(OW*scale));H=Math.max(2,Math.round(OH*scale));for(const t of[rtS,rtC,rtM])t?.dispose();
  rtS=hdr(W,H,{depthBuffer:true,minFilter:T.NearestFilter,magFilter:T.NearestFilter});rtC=hdr(Math.ceil(W/2),Math.ceil(H/2));rtM=hdr(W,H,{minFilter:T.NearestFilter,magFilter:T.NearestFilter});
  u(cloudQ).tScene.value=u(compQ).tScene.value=rtS.texture;u(compQ).tCloud.value=rtC.texture;u(compQ).uCr.value.set(rtC.width,rtC.height);u(taaQ).tCur.value=rtM.texture;}
cv.addEventListener('webglcontextlost',e=>{e.preventDefault();ready=false;$('intro').hidden=false;$('hud').hidden=true;$('start').disabled=false;$('start').textContent='Graphics memory ran out. Reload';$('start').onclick=()=>location.reload();});
addEventListener('resize',()=>ready&&resize());
function setQ(i){qi=i%QUAL.length;scale=LOW?[.5,.7,.4][qi]:qi===0?1:.6;$('gfx').textContent='Graphics: '+QUAL[qi].name;if(ready){resize();acc=cnt=0;settle=0;}}

// ---- weather
let wi=-1,cur=null,from=null,to=null,wt=1;const snowDrift=new T.Vector3();
const mix=(a,b,t)=>a+(b-a)*t;
function setWx(i,now){if(i===wi)return;wi=i;to=WX[i];if(now||!cur){cur=structuredClone(to);wt=1;}else{from=structuredClone(cur);wt=0;}
  [...$('wxb').children].forEach((b,k)=>b.setAttribute('aria-pressed',k===i));$('wxt').textContent=to.text;}
function stepWx(dt){if(wt<1){wt=Math.min(1,wt+dt/7);const e=wt*wt*(3-2*wt);
    for(const k of['haze','cirrus','over','snow'])cur[k]=mix(from[k],to[k],e);cur.wind=from.wind.map((v,i)=>mix(v,to.wind[i],e));
    // the old deck thins out before the new one forms
    const g=wt<.5?from:to;cur.layer=[g.layer[0],g.layer[1],g.layer[2]*Math.abs(1-2*wt),g.layer[3]];}
  U.uLayer.value.set(...cur.layer);U.uHaze.value=cur.haze;U.uOver.value=cur.over;U.uCirrus.value=cur.cirrus;
  U.uWind.value.x-=cur.wind[0]*dt*1.5;U.uWind.value.y-=cur.wind[1]*dt*1.5;
  snowDrift.x+=cur.wind[0]*dt*.8;snowDrift.y-=1.5*dt;snowDrift.z+=cur.wind[1]*dt*.8;}
WX.forEach((w,i)=>{const b=document.createElement('button');b.textContent=w.name;b.onclick=()=>{setWx(i);cv.focus();};$('wxb').append(b);});

// ---- flight
let walking=false,grounded=false,swim=false,hx=0,hz=0,vy=0,lift=0,stride=0,eye=1.7,note='',noteT=0;
let yaw=0,pitch=0,yawT=0,pitchT=0,speed=60,flying=false,edge=0,time=0;let vf=0;const side=new T.Vector3(),vel=new T.Vector3(),keys=new Set(),fwd=new T.Vector3(),want=new T.Vector3();
function place(x,z,h,hd,pt){cam.position.set(x,h,z);yaw=yawT=-hd*Math.PI/180;pitch=pitchT=pt*Math.PI/180;vel.set(0,0,0);side.set(0,0,0);vf=hx=hz=vy=0;if(walking){foot.set(x,h-EYE,z);grounded=false;}}
const look=(dx,dy,k=.0021)=>{lk.moved=true;yawT-=dx*k;pitchT=clamp(pitchT-dy*k,-1.5,1.5);};
// one object the vehicles can steer the view through
const lk={moved:false,get yaw(){return yaw},set yaw(v){yaw=v},get pitch(){return pitch},set pitch(v){pitch=v},get yawT(){return yawT},set yawT(v){yawT=v},get pitchT(){return pitchT},set pitchT(v){pitchT=clamp(v,-1.4,1.3)}};
let mode='fly',modes,vehicles;const MODES={glide:'Paramotor',drive:'Drive',walk:'Walk',fly:'Free flight'},joy={x:0,y:0},AX={KeyW:()=>joy.y,KeyS:()=>-joy.y,KeyD:()=>joy.x,KeyA:()=>-joy.x},key=c=>{if(keys.has(c))return 1;const v=AX[c]?.()||0;return v>.12?Math.min(1,(v-.12)/.8):0;};
const HELP={fly:'W/S speed, Space/C up and down, Shift faster',walk:'WASD walk, Shift run, Space jump, C crouch',drive:'W go, S brake and reverse, A/D steer, Space handbrake, C view',glide:'W climb, S descend, let go to hold height, A/D turn, Space brake to land, Shift faster, C view'};
const TOUCH={fly:'Stick: speed and sideways. Drag to look.',walk:'Stick: walk. Drag to look.',drive:'Stick: up to go, down to brake, sideways to steer.',glide:'Stick: up to climb, down to descend, let go to hold height, sideways to turn.'};
const KEYS={glide:[['W','climb'],['S','descend'],['A D','turn, hold for a spiral'],['Space','brake to land'],['Shift','faster'],['C','pilot view']],
  drive:[['W','accelerate'],['S','brake, reverse'],['A D','steer'],['Space','handbrake'],['C','driver view']],
  walk:[['W A S D','walk'],['Shift','run'],['Space','jump'],['C','crouch']],
  fly:[['W S','faster, slower'],['A D','sideways'],['Space C','up, down'],['Shift','boost'],['Scroll','top speed']]},MKEY={glide:'P',drive:'V',walk:'F',fly:'F'};
function hints(m){const rows=[...KEYS[m],['Mouse','look'],...['glide','drive','walk','fly'].filter(k=>k!==m&&!(k==='fly'&&m!=='walk')).map(k=>[m==='walk'&&k==='walk'?'':MKEY[k],MODES[k].toLowerCase()]),['H','hide display']];
  $('hints').replaceChildren(...rows.flatMap(([k,t])=>{const a=document.createElement('dt'),b=document.createElement('dd');for(const x of k.split(' ')){const q=document.createElement('kbd');q.textContent=x;a.append(q);}b.textContent=t;return[a,b];}));}
function setMode(m){if(!ready||m===mode&&m!=='drive')return;const was=mode,h=mode==='drive'?modes.c.yaw:mode==='glide'?modes.g.yaw:yaw;
  if(m==='drive'&&!modes.enterCar(h)){say('No street close by');return;}
  if(mode==='walk')setWalk(false);if(mode==='drive'||mode==='glide'){const p=cam.position;if(mode==='drive')p.set(modes.c.x+1.6*Math.cos(h),modes.c.y+1.7,modes.c.z-1.6*Math.sin(h));else p.set(modes.g.x,modes.g.y+1.7,modes.g.z);vehicles.car(null);vehicles.glider(null);vel.set(0,0,0);side.set(0,0,0);vf=0;}
  if(m==='glide')modes.enterGlider(h);mode=m;obNew=true;OB.uBoxA.value.set(0,0,0);OB.uBoxB.value.set(0,0,0);modes.py=undefined;modes.len=undefined;modes.idle=9;if(m==='walk')setWalk(true);if(m==='drive'||m==='glide'){vel.set(0,0,0);yawT=yaw=m==='drive'?modes.c.yaw:modes.g.yaw;pitchT=pitch=-.12;resetH=1;}
  if(m==='fly'&&was!=='fly')cam.position.y+=m==='fly'?2:0;[...$('modes').children].forEach(b=>b.setAttribute('aria-pressed',b.dataset.m===m));pads(m);hints(m);say(m==='glide'&&!modes.g.air?LOW?'Push the stick up to run and take off':'Hold W to run and take off':MODES[m]);noteT=5;$('help').textContent=LOW?TOUCH[m]:HELP[m];}
for(const m in MODES){const b=document.createElement('button');b.textContent=MODES[m];b.dataset.m=m;b.setAttribute('aria-pressed',false);b.onclick=()=>{setMode(m);cv.focus();};$('modes').append(b);}$('help').textContent=LOW?TOUCH.fly:HELP.fly;if(LOW)document.body.classList.add('touch');
const OB={uObjInv:{value:new T.Matrix4()},uObjPrev:{value:new T.Matrix4()},uBoxA:{value:new T.Vector3()},uBoxB:{value:new T.Vector3()}},obCur=new T.Matrix4(),obM=new T.Matrix4(),obE=new T.Euler();let obNew=true;
function track(s,car){OB.uObjPrev.value.copy(obCur);const h=car?0:vehicles.eye.pivot,b=s.bodyBank||0;obCur.makeRotationY(s.yaw).setPosition(s.x,s.y,s.z);
  if(car)obCur.multiply(obM.makeRotationFromEuler(obE.set(s.pitch,0,-s.roll,'YXZ')));else obCur.multiply(obM.makeTranslation(0,h,0)).multiply(obM.makeRotationZ(-(b+s.bank)/2)).multiply(obM.makeTranslation(0,-h,0));
  if(obNew){OB.uObjPrev.value.copy(obCur);obNew=false;}OB.uObjInv.value.copy(obCur).invert();if(car){OB.uBoxA.value.set(-1.15,.06,-2.45);OB.uBoxB.value.set(1.15,1.75,2.45);}else{OB.uBoxA.value.set(-6,s.airborne?-.4:.08,-3.2);OB.uBoxB.value.set(6,9.6,3.2);}}
function ride(dt){let s,o;const c=modes.c,g=modes.g;if(mode==='drive'){s=modes.drive(dt,key);vehicles.car(s);vel.set(-Math.sin(c.yaw)*c.v,c.vy,-Math.cos(c.yaw)*c.v);o={car:true,v:c.v,eye:vehicles.eye.car};}
  else{s=modes.glide(dt,key);vehicles.glider(s);vel.set(modes.vx||0,g.air?g.vs:0,modes.vz||0);o={car:false,v:g.air?9:g.v,eye:vehicles.eye.glider,pivot:vehicles.eye.pivot};}
  track(s,mode==='drive');edge=Math.max(Math.abs(s.x),Math.abs(s.z))>=LIMIT?1:0;modes.camera(dt,s,o,lk);engine();}
let drag=null;const locked=()=>document.pointerLockElement===cv;
cv.addEventListener('pointerdown',e=>{if(!flying)return;cv.focus();if(e.pointerType==='mouse'&&!locked()){try{cv.requestPointerLock()?.catch?.(()=>{});}catch{}}
  if(drag===null){drag=e.pointerId;cv._x=e.clientX;cv._y=e.clientY;try{cv.setPointerCapture(e.pointerId);}catch{}}});
addEventListener('pointermove',e=>{if(!flying)return;if(locked())look(clamp(e.movementX,-200,200),clamp(e.movementY,-200,200));else if(drag===e.pointerId){look(cv._x-e.clientX,cv._y-e.clientY,.004);cv._x=e.clientX;cv._y=e.clientY;}});
for(const n of['pointerup','pointercancel'])addEventListener(n,e=>{if(e.pointerId===drag)drag=null;});
// touch: stick on the left, buttons on the right, drag anywhere else to look
{const st=$('stick'),kn=st.firstElementChild;let id=null;const mv=e=>{const b=st.getBoundingClientRect(),R=b.width/2;let x=(e.clientX-b.left-R)/(R*.72),y=(e.clientY-b.top-R)/(R*.72);const l=Math.max(1,Math.hypot(x,y));x/=l;y/=l;joy.x=x;joy.y=-y;kn.style.transform=`translate(${x*R*.55}px,${y*R*.55}px)`;},
  up=e=>{if(e.pointerId!==id)return;id=null;joy.x=joy.y=0;kn.style.transform='';};
 st.addEventListener('pointerdown',e=>{if(id!==null)return;id=e.pointerId;st.setPointerCapture(id);mv(e);e.preventDefault();});st.addEventListener('pointermove',e=>{if(e.pointerId===id)mv(e);});for(const n of['pointerup','pointercancel','lostpointercapture'])st.addEventListener(n,up);}
const PADS={fly:[['Up','Space'],['Down','KeyC'],['Fast','ShiftLeft',1]],walk:[['Jump','Space'],['Run','ShiftLeft',1]],drive:[['Brake','Space'],['View','view']],glide:[['Flare','Space'],['View','view'],['Speed bar','ShiftLeft',1]]};
function pads(m){for(const c of['Space','KeyC','ShiftLeft'])keys.delete(c);$('pads').replaceChildren(...PADS[m].map(([t,c,hold])=>{const b=document.createElement('button');b.textContent=t;const off=()=>{if(!hold)keys.delete(c);};
   b.addEventListener('pointerdown',e=>{e.preventDefault();b.setPointerCapture(e.pointerId);if(c==='view'){modes.first=!modes.first;resetH=1;}else if(hold&&keys.has(c)){keys.delete(c);b.classList.remove('on');}else{keys.add(c);if(hold)b.classList.add('on');}});for(const n of['pointerup','pointercancel','lostpointercapture'])b.addEventListener(n,off);return b;}));}
$('menu').onclick=()=>{const o=document.body.classList.toggle('open');$('menu').setAttribute('aria-expanded',o);$('menu').textContent=o?'Close':'Menu';};
$('hud').addEventListener('contextmenu',e=>e.preventDefault());pads('fly');
addEventListener('wheel',e=>{if(flying){speed=clamp(speed*Math.exp(-e.deltaY*.0012),3,600);}},{passive:true});
addEventListener('keydown',e=>{if(!flying||e.ctrlKey||e.metaKey||e.altKey)return;if(e.code==='Space'&&e.target.tagName==='BUTTON')return;keys.add(e.code);
  if(/^(Space|Arrow)/.test(e.code))e.preventDefault();if(e.repeat)return;
  const d=+e.code.replace('Digit','');if(d>=1&&d<=4)setWx(d-1);if(e.code==='KeyH')$('hud').hidden=!$('hud').hidden;if(e.code==='KeyM')sound();if(e.code==='KeyG')setQ(qi+1);if(e.code==='KeyF')setMode(mode==='walk'?'fly':'walk');if(e.code==='KeyV')setMode(mode==='drive'?'walk':'drive');if(e.code==='KeyP')setMode(mode==='glide'?'fly':'glide');if(e.code==='KeyC'&&(mode==='drive'||mode==='glide')){modes.first=!modes.first;resetH=1;}});
addEventListener('keyup',e=>keys.delete(e.code));addEventListener('blur',()=>{keys.clear();joy.x=joy.y=0;});
function fly(dt){const k=key,s=1-Math.exp(-dt*14);yaw+=(yawT-yaw)*s;pitch+=(pitchT-pitch)*s;
  yawT+=(k('ArrowLeft')-k('ArrowRight'))*dt*1.1;pitchT=clamp(pitchT+(k('ArrowUp')-k('ArrowDown'))*dt*.8,-1.5,1.5);
  const f=k('KeyW')-k('KeyS'),r=k('KeyD')-k('KeyA'),u=k('Space')+k('KeyE')-k('KeyC')-k('KeyQ');
  fwd.set(-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
  const top=speed*(k('ShiftLeft')||k('ShiftRight')?3:1),target=f*top;
  // forward momentum: build up over seconds, coast when released, brake hard against the direction of travel
  if(f&&vf*f<0)vf+=f*Math.min((Math.abs(vf)*1.3+top*.15)*dt,Math.abs(target-vf));
  else if(f&&Math.abs(vf)<top)vf+=f*Math.min(top*(.42-.24*Math.abs(vf)/top)*dt,Math.abs(target-vf));
  else{const d=target-vf;vf+=Math.sign(d)*Math.min((Math.abs(d)*.55+2)*dt,Math.abs(d));}
  want.set(Math.cos(yaw)*r,u,-Math.sin(yaw)*r);if(want.lengthSq()>1)want.normalize();want.multiplyScalar(top*.5);
  side.lerp(want,1-Math.exp(-dt*(r||u?1.1:.8)));
  want.copy(fwd).multiplyScalar(vf).add(side);
  const p=cam.position;edge=0;
  for(const a of['x','z'])if(Math.abs(p[a])>LIMIT){const s=Math.sign(p[a]);want[a]=s*Math.min(0,want[a]*s)-s*(Math.abs(p[a])-LIMIT)*.3;vf*=1-Math.min(1,dt*1.5);edge=1;}
  vel.lerp(want,1-Math.exp(-dt*5));p.addScaledVector(vel,dt);
  p.x=clamp(p.x,-LIMIT-1500,LIMIT+1500);p.z=clamp(p.z,-LIMIT-1500,LIMIT+1500);
  // stay above ground and roofs; bridges can be flown under
  const g0=groundAt(p.x,p.z)+1.8,t=topAt(p.x,p.z)+1.8;if(p.y<g0){p.y=g0;vel.y=Math.max(0,vel.y);side.y=Math.max(0,side.y);}
  if(p.y<t&&(thing.cls===5||p.y>t-3.5))p.y+=(t-p.y)*(1-Math.exp(-dt*7));if(p.y>CEIL){p.y=CEIL;vel.y=Math.min(0,vel.y);}
  cam.rotation.set(pitch,yaw,0);}

// ---- on foot
const EYE=1.7,STEP=.45,GIRTH=.45,foot=new T.Vector3(),still=matchMedia('(prefers-reduced-motion:reduce)');
const say=t=>{note=t;noteT=3;};
function setWalk(on){if(on===walking)return;walking=on;
  if(on){foot.copy(cam.position);foot.y-=EYE;const h=Math.hypot(vel.x,vel.z),k=Math.min(1,20/(h||1));hx=vel.x*k;hz=vel.z*k;vy=clamp(vel.y,-55,5);lift=0;eye=EYE;grounded=false;say(foot.y-topAt(foot.x,foot.z)>8?'Dropping to the ground':'On foot');}
  else{vel.set(hx,Math.max(0,vy),hz);side.set(0,0,0);vf=0;say('Flying');}}
const inWater=(x,z)=>tiles.thing(x,z,thing).cls===4;
// houses are solid: true if a walker with feet at height y cannot stand at x,z
const wall=(x,z,y)=>{for(let k=0;k<8;k++){const a=k*Math.PI/4,t=topAt(x+Math.cos(a)*GIRTH,z+Math.sin(a)*GIRTH);if(thing.cls===5&&t>y+STEP)return true;}
  for(const i of nearCars()){const dx=x-carData[i],dz=z-carData[i+1];if(dx*dx+dz*dz>16||y>carData[i+2]+carData[i+6]-.1)continue;const a=carData[i+3],u=dx*Math.cos(a)+dz*Math.sin(a),v=dz*Math.cos(a)-dx*Math.sin(a);if(Math.abs(u)<carData[i+4]/2+.25&&Math.abs(v)<carData[i+5]/2+.25)return true;}return false;};
let ncX=1e9,ncZ=0,nc=[];function nearCars(){if(Math.hypot(foot.x-ncX,foot.z-ncZ)>8){ncX=foot.x;ncZ=foot.z;nc=[];for(let i=0;i<carData.length;i+=8)if(Math.abs(carData[i]-ncX)<20&&Math.abs(carData[i+1]-ncZ)<20)nc.push(i);}return nc;}
function walk(dt){const k=key,s=1-Math.exp(-dt*18);yaw+=(yawT-yaw)*s;pitch+=(pitchT-pitch)*s;
  yawT+=(k('ArrowLeft')-k('ArrowRight'))*dt*1.6;pitchT=clamp(pitchT+(k('ArrowUp')-k('ArrowDown'))*dt*1.1,-1.5,1.5);
  let f=clamp(k('KeyW')-k('KeyS'),-1,1),r=k('KeyD')-k('KeyA');const l=Math.max(1,Math.hypot(f,r)),low=k('KeyC'),run=k('ShiftLeft')||k('ShiftRight');f/=l;r/=l;
  const g0=groundAt(foot.x,foot.z);swim=inWater(foot.x,foot.z)&&foot.y<g0+.4;
  let sp=swim?1.1:low?1.1:run?6.5:2.4,wx=(-Math.sin(yaw)*f+Math.cos(yaw)*r)*sp,wz=(-Math.cos(yaw)*f-Math.sin(yaw)*r)*sp;
  if(grounded&&(wx||wz)){const d=.8,q=Math.hypot(wx,wz),up=(groundAt(foot.x+wx/q*d,foot.z+wz/q*d)-g0)/d;   // hills cost speed; past about 50 degrees they stop you
    const m=up>0?clamp(1.12-up*.95,0,1):clamp(1-up*.12,1,1.1);wx*=m;wz*=m;}
  const a=1-Math.exp(-dt*(grounded?10:swim?2.5:.7));hx+=(wx-hx)*a;hz+=(wz-hz)*a;
  let nx=foot.x+hx*dt,nz=foot.z+hz*dt;                            // slide along walls
  if(wall(nx,nz,foot.y)&&!wall(foot.x,foot.z,foot.y)){if(!wall(nx,foot.z,foot.y)){nz=foot.z;hz=0;}else if(!wall(foot.x,nz,foot.y)){nx=foot.x;hx=0;}else{nx=foot.x;nz=foot.z;hx=hz=0;}}
  foot.x=clamp(nx,-LIMIT,LIMIT);foot.z=clamp(nz,-LIMIT,LIMIT);edge=Math.max(Math.abs(foot.x),Math.abs(foot.z))>=LIMIT?1:0;
  const g=groundAt(foot.x,foot.z),t=topAt(foot.x,foot.z),floor=t<=foot.y+(thing.cls===9?1.2:STEP+.3)?t:g,was=grounded;
  if(grounded&&k('Space')&&!swim){vy=4.3;grounded=false;}
  if(grounded){const d=floor-foot.y;if(d<-.55)grounded=false;else{lift-=d;foot.y=floor;vy=0;}}   // follow steps up and down, camera eases after
  if(!grounded){vy=Math.max(-60,vy-9.81*dt);foot.y+=vy*dt;if(foot.y<=floor){if(vy<-3)lift-=Math.min(.45,-vy*.03);if(!was&&vy<-2)step(1);foot.y=floor;vy=0;grounded=true;}}
  lift*=Math.exp(-dt*11);lift=clamp(lift,-.8,.8);eye+=((swim?.5:low?1:EYE)-eye)*(1-Math.exp(-dt*9));
  const v=Math.hypot(hx,hz),ph=stride;if(grounded&&!swim&&v>.3){stride+=v*dt/(v>4?1.25:.78);if(Math.floor(stride)!==Math.floor(ph))step(v>4?.8:.5);}
  const bob=still.matches||swim?0:-Math.abs(Math.sin(stride*Math.PI))*.045*Math.min(1,v/2.4)+(v?.02:0);
  cam.position.set(foot.x,foot.y+eye+lift+bob,foot.z);vel.set(hx,vy,hz);cam.rotation.set(pitch,yaw,0);}
// engine note: pitch follows revs, only when sound is on
let en;function engine(){if(!ac||ac.state!=='running'||(mode!=='drive'&&mode!=='glide')){if(en)en.g.gain.value*=.85;return;}
  if(!en){const g=ac.createGain(),f=ac.createBiquadFilter(),a=ac.createOscillator(),b=ac.createOscillator();a.type='sawtooth';b.type='square';f.type='lowpass';g.gain.value=0;a.connect(f);b.connect(f);f.connect(g).connect(ac.destination);a.start();b.start();en={g,f,a,b};}
  const t=ac.currentTime+.08,c=modes.c,G=modes.g,v=Math.abs(c.v),gear=[0,8,16,25,35,99].findIndex(x=>v<x),q=mode==='drive'?.25+.75*(v-[0,0,8,16,25,35][gear])/([0,8,8,9,10,18][gear]||8)*.8+c.thr*.1:G.thr,h=mode==='drive'?34+70*q:38+88*q,l=mode==='drive'?.02+.035*c.thr:G.thr>.02||G.air?.02+.06*G.thr:0;
  en.a.frequency.linearRampToValueAtTime(h,t);en.b.frequency.linearRampToValueAtTime(h*1.503,t);en.f.frequency.linearRampToValueAtTime(260+900*q,t);en.g.gain.linearRampToValueAtTime(l,t);}
function bump(_,a){if(!ac||ac.state!=='running')return;const s=ac.createBufferSource(),b=ac.createBiquadFilter(),g=ac.createGain(),t=ac.currentTime;s.buffer=noiseBuf;b.type='lowpass';b.frequency.value=240;g.gain.setValueAtTime(a,t);g.gain.exponentialRampToValueAtTime(.001,t+.3);s.connect(b).connect(g).connect(ac.destination);s.start(t,0,.35);}
function step(a){if(!ac||ac.state!=='running'||!noiseBuf)return;const s=ac.createBufferSource(),b=ac.createBiquadFilter(),g=ac.createGain(),t=ac.currentTime,ice=[1,5,7,9].includes(tiles.thing(foot.x,foot.z,thing).cls);
  s.buffer=noiseBuf;b.type='bandpass';b.frequency.value=(ice?2600:1100)*(.85+Math.random()*.3);b.Q.value=.8;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(a*.5,t+.012);g.gain.exponentialRampToValueAtTime(.001,t+(ice?.2:.14));
  s.connect(b).connect(g).connect(ac.destination);s.start(t,Math.random()*.5,.25);}

// ---- instruments
const mc=$('map').getContext('2d'),pic=new Map();
const poly=(c,x,z)=>c[0]+c[1]*x+c[2]*z+c[3]*x*x+c[4]*x*z+c[5]*z*z+c[6]*x*z*z+c[7]*x*x*x;
const LAT=[49.7927158,-.00111598,-.08993105,-8.325e-5,3.53e-6,-7.3e-7,-1e-8,0],LON=[9.93088895,.13891928,-.00172384,-4.34e-6,-2.5717e-4,4.34e-6,6.5e-7,-2.2e-7];
// flight instrument for the paramotor
const vc=$('vario').getContext('2d'),VA={c:0};
function vario(){const el=$('vario');el.hidden=mode!=='glide';if(el.hidden)return;const f=modes.flight,c=vc,W=400,H=520,g=modes.g;VA.c+=(f.climb-VA.c)*.35;const v=Math.abs(VA.c)<.05?0:VA.c,ink='#10201f',up='#0b6b3a',dn='#b3261e';
  const tx=(s,x,y,z,o={})=>{c.font=`${o.w||600} ${z}px system-ui,sans-serif`;c.textAlign=o.a||'left';c.fillStyle=o.c||ink;c.fillText(s,x,y);},sg=(n,d)=>(n<0?'−':n>0?'+':'')+Math.abs(n).toFixed(d);
  c.clearRect(0,0,W,H);c.fillStyle='#20272b';c.beginPath();c.roundRect(0,0,W,H,34);c.fill();c.fillStyle='#cfdcd2';c.beginPath();c.roundRect(16,16,W-32,H-32,20);c.fill();
  // climb and sink scale, +-6 m/s
  const X=34,B=44,m=170,k=21;c.fillStyle='#b4c4b8';c.fillRect(X,m-6*k,B,12*k);c.fillStyle=v>=0?up:dn;const q=clamp(v,-6,6)*k;c.fillRect(X,Math.min(m,m-q),B,Math.abs(q));c.fillStyle=ink;for(let i=-6;i<=6;i++){c.fillRect(X+B,m-i*k-1,i%2?8:14,2);if(i%2===0)tx(Math.abs(i)+'',X+B+20,m-i*k+7,20,{w:500});}c.fillRect(X-4,m-2,B+18,4);
  tx(v>.05?'Climb':v<-.05?'Sink':'Level',368,62,24,{a:'right',w:500});tx(sg(v,1),368,128,68,{a:'right',c:v<-.05?dn:v>.05?up:ink});tx('m/s',368,156,22,{a:'right',w:500});
  // bank: little wing over the horizon
  c.save();c.translate(262,232);c.strokeStyle='#7d9184';c.lineWidth=3;c.beginPath();c.moveTo(-96,0);c.lineTo(96,0);c.stroke();c.rotate(f.bank);c.strokeStyle=ink;c.lineWidth=8;c.lineCap='round';c.beginPath();c.arc(0,42,72,-2.5,-.64);c.stroke();c.lineWidth=2;c.beginPath();c.moveTo(-52,-8);c.lineTo(0,34);c.lineTo(52,-8);c.stroke();c.fillStyle=ink;c.beginPath();c.arc(0,36,8,0,7);c.fill();c.restore();
  const h=Math.max(0,g.y-topAt(g.x,g.z)),ratio=v<-.25?f.ground/-v:0,rows=[['Altitude',Math.round(g.y)+' m','Height',Math.round(h)+' m'],['Airspeed',Math.round(f.air*3.6)+' km/h','Ground',Math.round(f.ground*3.6)+' km/h'],['Bank',Math.round(Math.abs(f.bank)*57.3)+'°','Load',f.load.toFixed(1)+' g'],['Glide',ratio&&ratio<100?ratio.toFixed(1)+' : 1':'–','Motor',Math.round(f.motor*100)+'%']];
  c.fillStyle='#93a699';c.fillRect(30,300,W-60,2);rows.forEach((r,i)=>{const y=324+i*46;tx(r[0],34,y,17,{w:500});tx(r[1],34,y+23,25);tx(r[2],214,y,17,{w:500});tx(r[3],214,y+23,25);});}
let busyT=0;function hud(){vario();const nl=tiles.left+city.reduce((n,c)=>n+(c.state&&!c.mesh?chunkB(c):0),0);busyT=nl>3e5?busyT+1:0;$('net').textContent=busyT>8?`Loading ${mb(nl)} MB${(e=>e&&', '+e)(net.eta(nl))}`:'';const p=cam.position,g=groundAt(p.x,p.z),h=((-yaw*180/Math.PI)%360+360)%360,la=poly(LAT,p.x/1e4,p.z/1e4),lo=poly(LON,p.x/1e4,p.z/1e4);
  $('alt').textContent=Math.round(p.y).toLocaleString('en')+' m';$('agl').textContent=walking?(swim?'Swimming':grounded?'On foot':'In the air'):mode==='drive'?'Driving':mode==='glide'?(modes.g.air?'Paramotor':'On the ground'):Math.round(p.y-g)+' m above ground';
  $('spd').textContent=Math.round(vel.length()*3.6)+' km/h'+(mode!=='fly'?'':', set to '+Math.round(speed*3.6));
  $('hdg').textContent='Heading '+String(Math.round(h)%360).padStart(3,'0')+'° '+['N','NE','E','SE','S','SW','W','NW'][Math.round(h/45)%8];$('pos').textContent=la.toFixed(5)+'° N, '+lo.toFixed(5)+'° E';
  if(edge||noteT>0)$('msg').textContent=edge?'Edge of the map':note;$('msg').classList.toggle('on',!!edge||noteT>0);
  const l=p.y-g>700?6:p.y-g>200?5:4,E=450*2**(l-4)*2,k=160/E,sz=102.4*2**l;mc.save();mc.beginPath();mc.arc(160,160,158,0,7);mc.clip();mc.fillStyle='#5d6b4a';mc.fillRect(0,0,320,320);
  for(let j=Math.floor((p.z-E)/sz);j*sz<p.z+E;j++)for(let i=Math.floor((p.x-E)/sz);i*sz<p.x+E;i++){const n=`${l}/${i}_${j}`;let m=pic.get(n);if(!m){if(pic.size>40)pic.clear();m=new Image();m.src=`data/o/${n}.${tiles.ext}`;m.onerror=()=>{};pic.set(n,m);}
    if(m.complete&&m.naturalWidth)mc.drawImage(m,160+(i*sz-p.x)*k,160+(j*sz-p.z)*k,sz*k+1,sz*k+1);}
  mc.strokeStyle='#fff';mc.lineWidth=3;mc.beginPath();mc.arc(160,160,154,0,7);mc.stroke();mc.translate(160,160);mc.rotate(-yaw);mc.fillStyle='#e8401c';mc.beginPath();mc.moveTo(0,-15);mc.lineTo(10,12);mc.lineTo(0,6);mc.lineTo(-10,12);mc.fill();mc.stroke();mc.restore();}
function visit(i){const[n,x,z,h,hd,pt]=PLACES[i];const keep=mode==='glide';setMode('fly');place(x,z,1e3,hd,pt);lastG=NaN;arrive={h,n,t:0,glide:keep};say(n);cv.focus();}
let arrive=null;function settleIn(dt){if(!arrive)return;const p=cam.position;tiles.update(p.x,p.z,arrive.h);const g=tiles.ground(p.x,p.z);if(g===g){p.y=lastG=g;p.y=Math.max(g+arrive.h,topAt(p.x,p.z)+15);resetH=1;const gl=arrive.glide;arrive=null;if(gl)setMode('glide');}}
PLACES.forEach((q,i)=>{const b=document.createElement('button');b.textContent=q[0];b.onclick=()=>visit(i);$('go').append(b);});

// ---- wind sound, off until asked for
let ac,gain,filt,noiseBuf;function sound(){if(ac){ac.state==='running'?ac.suspend():ac.resume();return;}
  try{ac=new AudioContext();const b=ac.createBuffer(1,ac.sampleRate*4,ac.sampleRate),d=b.getChannelData(0);let l=0;for(let i=0;i<d.length;i++){l=l*.97+(Math.random()*2-1)*.03;d[i]=l*6;}
    noiseBuf=ac.createBuffer(1,ac.sampleRate,ac.sampleRate);const w=noiseBuf.getChannelData(0);for(let i=0;i<w.length;i++)w[i]=Math.random()*2-1;
    const s=ac.createBufferSource();s.buffer=b;s.loop=true;filt=ac.createBiquadFilter();filt.type='bandpass';filt.Q.value=.5;gain=ac.createGain();gain.gain.value=0;s.connect(filt).connect(gain).connect(ac.destination);s.start();}catch{ac=null;}}

// ---- frame
let last=0,frame=0,acc=0,cnt=0,settle=0;
const halton=(i,b)=>{let f=1,r=0;while(i>0){f/=b;r+=f*(i%b);i=i/b|0;}return r;},vp=new T.Matrix4(),prevVP=new T.Matrix4(),sunV=new T.Vector4();
function draw(){cam.updateMatrixWorld();const c=cam.position,g=groundAt(c.x,c.z);cam.near=clamp((c.y-g)*.02,.12,2.5);cam.updateProjectionMatrix();
  vp.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);u(taaQ).uInvVP.value.copy(vp).invert();
  frame++;const jx=halton(frame%32+1,2)-.5,jy=halton(frame%32+1,3)-.5,P=cam.projectionMatrix.elements;P[8]-=2*jx/W;P[9]-=2*jy/H;cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  mvp.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);fr.setFromProjectionMatrix(mvp);U.uInvVP.value.copy(mvp).invert();const n=lod();
  tiles.update(c.x,c.z,U.uAgl.value);stepCity();stepCars();stepLamps();trees.update(cam,Q.range);grass.visible=U.uAgl.value<30;
  U.uFrameT.value=frame%16;R.setRenderTarget(rtS);R.clear();R.render(scene,cam);
  u(cloudQ).uFrame.value=u(compQ).uFrame.value=frame%16;u(cloudQ).uSteps.value=QUAL[qi].steps;pass(cloudQ,rtC);
  sunV.set(c.x+sun.x*1e5,c.y+sun.y*1e5,c.z+sun.z*1e5,1).applyMatrix4(vp);const front=sunV.w>0,sx=sunV.x/sunV.w*.5+.5,sy=sunV.y/sunV.w*.5+.5,off=Math.max(0,-sx,sx-1,-sy,sy-1);
  u(compQ).uSunS.value.set(sx,sy,front?clamp(1-off*1.6,0,1)*(1-cur.over*.7):0,cam.aspect);pass(compQ,rtM);
  const tu=u(taaQ);tu.uJit.value.set(jx,jy);tu.uPrevVP.value.copy(prevVP);tu.tHist.value=hist[hi].texture;tu.uReset.value=resetH;hi^=1;pass(taaQ,hist[hi]);prevVP.copy(vp);
  let src=hist[hi];for(let i=0;i<6;i++){const d=u(downQ);d.tA.value=src.texture;d.uE.value.set(1/src.width,1/src.height);pass(downQ,bloom[i]);src=bloom[i];}
  for(let i=4;i>=0;i--){const d=u(upQ);d.tA.value=src.texture;d.tB.value=bloom[i].texture;d.uE.value.set(1/src.width,1/src.height);pass(upQ,bloom[6+i]);src=bloom[6+i];}
  const e=u(expQ);e.tA.value=bloom[4].texture;e.tP.value=expo[ei].texture;e.uK.value=resetH?1:.035;ei^=1;pass(expQ,expo[ei]);resetH=0;
  const f=u(finalQ);f.tHist.value=hist[hi].texture;f.tBloom.value=src.texture;f.tExp.value=expo[ei].texture;pass(finalQ,null);
  return n;}
function tick(t){requestAnimationFrame(tick);if(!ready)return;const raw=(t-last)/1000,dt=Math.min(.05,raw);last=t;time+=dt;U.uTime.value=time;
  if(flying)mode==='walk'?walk(dt):mode==='fly'?fly(dt):ride(dt);else{const a=matchMedia('(prefers-reduced-motion:reduce)').matches?0:Math.sin(time*.05)*.12;cam.rotation.set(pitch,yaw+a,0);}
  if(en&&mode!=='drive'&&mode!=='glide')engine();
  noteT-=dt;settleIn(dt);stepWx(dt);draw();if(flying&&frame%4===0&&!$('hud').hidden)hud();
  if(gain){const v=vel.length();gain.gain.value=clamp(.05+v/600+Math.hypot(...cur.wind)*.012,0,.6)*(.85+.15*Math.sin(time*.7));filt.frequency.value=Math.min(1400,220+v*3);}
  if(raw<.25){acc+=raw;cnt++;}if(cnt>=40){const m=acc/cnt,q=QUAL[qi];acc=cnt=0;if(!noAdapt&&++settle>1&&q.min<q.max){const s=m>q.ms*1.12?scale*clamp(Math.sqrt(q.ms/m),.75,.97):m<q.ms*.8?scale*1.07:scale,z=clamp(s,q.min,q.max);if(Math.abs(z-scale)>.015){scale=z;resize();}}}}
let noAdapt=false;
$('start').onclick=()=>{$('intro').hidden=true;$('hud').hidden=false;flying=true;cv.focus();if(arrive)arrive.glide=true;else setMode('glide');if(matchMedia('(pointer:fine)').matches)try{cv.requestPointerLock()?.catch?.(()=>{});}catch{}
  if(LOW)try{document.documentElement.requestFullscreen?.({navigationUI:'hide'})?.catch?.(()=>{});}catch{}};
$('gfx').onclick=()=>{setQ(qi+1);cv.focus();};setQ(0);place(PLACES[0][1],PLACES[0][2],250,PLACES[0][4],PLACES[0][5]);setWx(0,true);
window.world={cam,look(y,p){yaw=yawT=y;pitch=pitchT=p;},place,setWx,draw,groundAt,get ready(){return ready},get scale(){return scale},set adapt(v){noAdapt=!v},setQ,setWalk,setMode,get mode(){return mode},modes:()=>modes,vehicles:()=>vehicles,topAt,foot,visit,get tiles(){return tiles},get trees(){return trees},city,get arrive(){return arrive},get walk(){return{walking,grounded,swim,eye,lift}},expo:()=>{const b=new Uint16Array(4);R.readRenderTargetPixels(expo[ei],0,0,1,1,b);return [...b].map(T.DataUtils.fromHalfFloat);},U,WX,R,finish(){wt=1;cur=structuredClone(to);}};
load().then(()=>{arrive={h:PLACES[0][3]};requestAnimationFrame(tick);}).catch(e=>{console.error(e);$('start').textContent='Could not load the city. Reload the page to try again.';});
