// Streams the height and photo pyramids into wrap-around texture windows that follow the camera.
import {Q} from './device.js';
import {net} from './net.js';
const VERT=Q.vert,PHOT=Q.phot;                                   // window size in tiles
export const HL=9,PL=10,hSize=l=>128*2**l,pSize=l=>102.4*2**l;
const WORK=`
const un=async r=>new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
// compact tiles: see tools/wuerzburg/pack.py
function compact(s,l){const M=258,K=M*M,H=new Uint16Array(K),n=65536,a=new Uint8Array(n*4),b=new Uint8Array(n*4),o=s.slice(2*K,2*K+n),c=2*K+n,sh=c+n,sv=sh+n,k=l===0?4:l===1?2:1,m=k>1?256/k+1:256;
  for(let y=0,i=0;y<M;y++)for(let x=0;x<M;x++,i++){const v=s[i]|s[i+K]<<8,e=(v>>>1)^-(v&1);H[i]=e+(x?H[i-1]:0)+(y?H[i-M]:0)-(x&&y?H[i-M-1]:0);}
  const S=new Uint8Array(m*m);for(let y=0,i=0;y<m;y++){let q=0;for(let x=0;x<m;x++,i++)S[i]=q=q+s[sv+i]&255;}
  const w=.02/(8*.5*2**l);for(let y=0,i=0;y<256;y++)for(let x=0;x<256;x++,i++){const j=(y+1)*M+x+1,h=H[j];
    const gx=((H[j+1]-H[j-1])*2+H[j+1-M]-H[j-1-M]+H[j+1+M]-H[j-1+M])*w,gz=((H[j+M]-H[j-M])*2+H[j+M-1]-H[j-M-1]+H[j+M+1]-H[j-M+1])*w,q=127/Math.sqrt(1+gx*gx+gz*gz);let v;
    if(k===1)v=S[i];else{const u=x/k,t=y/k,X=u|0,Y=t|0,f=u-X,g=t-Y,z=Y*m+X;v=(S[z]*(1-f)+S[z+1]*f)*(1-g)+(S[z+m]*(1-f)+S[z+m+1]*f)*g;}
    b[i*4]=h&255;b[i*4+1]=h>>8;b[i*4+2]=s[sh+i];b[i*4+3]=s[c+i];a[i*4]=Math.round(-gx*q)+128;a[i*4+1]=Math.round(-gz*q)+128;a[i*4+2]=v;a[i*4+3]=o[i];}
  return{a,b,o};}
async function house(r,pack){let w;if(pack){const s=await un(r),n=s.length/2,m=n/12;w=new Uint16Array(n);for(let c=0;c<12;c++)for(let i=0,k=c*m;i<m;i++,k++){const v=s[k]|s[k+n]<<8;w[i*12+c]=((v>>>1)^-(v&1))+(i>2?w[(i-3)*12+c]:0);}}else w=new Uint16Array(await r.arrayBuffer());
  const s=new Uint32Array(w.buffer),n=s.length/6,xz=new Uint32Array(n),ys=new Uint32Array(n),nk=new Uint32Array(n),uv=new Uint32Array(n*2),cc=new Uint32Array(n);
  for(let i=0,j=0;i<n;i++,j+=6){xz[i]=s[j];ys[i]=s[j+1];nk[i]=s[j+2];uv[i*2]=s[j+3];uv[i*2+1]=s[j+4];cc[i]=s[j+5];}return{xz,ys,nk,uv,cc};}
onmessage=async e=>{const{id,url,pack,l,h}=e.data;try{const r=await fetch(url);if(!r.ok)throw 0;
  if(h){const d=await house(r,pack);postMessage({id,...d},Object.values(d).map(v=>v.buffer));return;}
  if(pack){const d=compact(await un(r),l);postMessage({id,...d},[d.a.buffer,d.b.buffer,d.o.buffer]);return;}
  const s=new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()),n=65536,a=new Uint8Array(n*4),b=new Uint8Array(n*4),o=s.slice(4*n,5*n);
  for(let i=0,h=0;i<n;i++){const d=s[i]|s[i+n]<<8;h=i&255?(h+d)&65535:d;b[i*4]=h&255;b[i*4+1]=h>>8;b[i*4+2]=s[i+6*n];b[i*4+3]=s[i+5*n];
    a[i*4]=s[i+2*n]+128&255;a[i*4+1]=s[i+3*n]+128&255;a[i*4+2]=s[i+7*n];a[i*4+3]=s[i+4*n];}
  postMessage({id,a,b,o},[a.buffer,b.buffer,o.buffer]);}catch{postMessage({id});}};`;
export class Tiles{
  constructor(T,R,index,base){this.T=T;this.R=R;this.base=base;this.pack=index.pack;this.ext=index.ext||'jpg';const gl=this.gl=R.getContext();
    const arr=(n,l,fmt,filter)=>{const t=new T.DataArrayTexture(null,n,n,l),g=gl.createTexture();R.state.bindTexture(gl.TEXTURE_2D_ARRAY,g);gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,fmt,n,n,l);
      for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,filter],[gl.TEXTURE_MAG_FILTER,filter],[gl.TEXTURE_WRAP_S,gl.REPEAT],[gl.TEXTURE_WRAP_T,gl.REPEAT]])gl.texParameteri(gl.TEXTURE_2D_ARRAY,k,v);
      const p=R.properties.get(t);p.__webglTexture=g;p.__webglInit=true;t.g=g;return t;};
    this.A=arr(VERT*256,HL,gl.RGBA8,gl.LINEAR);this.B=arr(VERT*256,HL,gl.RGBA8,gl.NEAREST);this.P=arr(PHOT*512,PL,gl.SRGB8_ALPHA8,gl.LINEAR);
    const val=(n,l)=>{const t=new T.DataTexture(new Uint8Array(n*n*l),n,n*l,T.RedFormat);t.unpackAlignment=1;t.needsUpdate=true;return t;};
    const set=(n,l,size,names,fetch_)=>({n,l,size,names:names.map(a=>new Set(a)),val:val(n,l),slot:Array.from({length:n*n*l}),ctr:Array.from({length:l},()=>new T.Vector2(1e6,1e6)),fetch:fetch_});
    this.h=set(VERT,HL,hSize,index.h,this.height.bind(this));this.p=set(PHOT,PL,pSize,index.o,this.photo.bind(this));
    this.uniforms={tA:{value:this.A},tB:{value:this.B},tP:{value:this.P},tHV:{value:this.h.val},tPV:{value:this.p.val},uHC:{value:this.h.ctr},uPC:{value:this.p.ctr}};
    const url=URL.createObjectURL(new Blob([WORK],{type:'text/javascript'}));this.jobs=new Map();this.id=0;this.rr=0;
    this.workers=[0,1,2].map(()=>{const w=new Worker(url);w.onmessage=e=>{const f=this.jobs.get(e.data.id);this.jobs.delete(e.data.id);f(e.data);};return w;});
    this.kb=[index.kb?.h,index.kb?.o].map((a,s)=>(s?index.o:index.h).map((v,l)=>new Map(v.map((n,i)=>[n,(a?.[l][i]??100)*1000]))));this.fly=0;this.fails=new Map();this.busy=0;this.ready=[];this.queue=[];this.max=10;this.loaded=0;}
  ask(path,o){return new Promise(r=>{const id=++this.id;this.jobs.set(id,r);this.workers[this.rr++%3].postMessage({id,pack:this.pack,url:new URL(this.base+path,location.href).href,...o});});}
  height(l,i,j){return this.ask(`h/${l}/${i}_${j}.bin`,{l}).then(d=>d.a?d:null);}
  house(f){return this.ask(`b/${f}.bin`,{h:1}).then(d=>{if(!d.xz)throw 0;return d;});}
  async photo(l,i,j){const r=await fetch(`${this.base}o/${l}/${i}_${j}.${this.ext}`);if(!r.ok)return null;return{im:await createImageBitmap(await r.blob(),{colorSpaceConversion:'none',premultiplyAlpha:'none'})};}
  size(t){return this.kb[t.s===this.h?0:1][t.l].get(t.i+'_'+t.j)||0;}
  get left(){let n=this.fly;for(const t of this.queue)n+=this.size(t);return n;}
  // decide what should be resident around x,z seen from `agl` metres above the ground
  plan(x,z,agl){const q=[];for(const s of[this.h,this.p])for(let l=s.l-1;l>=0;l--){const S=s.size(l),n=s.n,c=s.ctr[l];
      if(l<s.l-2&&agl>S*n*.55&&c.x<9e5)continue;                       // too high up to see this level: leave it as it is
      const cx=Math.round(x/S),cz=Math.round(z/S);if(agl>S*n*.7&&l<s.l-2)continue;c.set(cx,cz);
      for(let b=0;b<n;b++)for(let a=0;a<n;a++){const i=cx-n/2+a,j=cz-n/2+b,k=((j%n+n)%n)*n+(i%n+n)%n+l*n*n,o=s.slot[k];
        if(o&&o.i===i&&o.j===j)continue;const key=i+'_'+j;if(o&&s.val.image.data[k]){s.val.image.data[k]=0;s.val.needsUpdate=true;}
        if(!s.names[l].has(key)){s.slot[k]={i,j,none:1};continue;}
        const dx=(i+.5)*S-x,dz=(j+.5)*S-z;q.push({s,l,i,j,k,w:Math.hypot(dx,dz)/S-l*1.4-(s===this.h?1.5:0)});}}
    q.sort((a,b)=>a.w-b.w);this.queue=q;}
  pump(){while(this.busy<this.max&&this.queue.length){const t=this.queue.shift(),o=t.s.slot[t.k];if(o&&o.i===t.i&&o.j===t.j)continue;
      const me=t.s.slot[t.k]={i:t.i,j:t.j},b=this.size(t);this.busy++;this.fly+=b;t.s.fetch(t.l,t.i,t.j).catch(()=>null).then(d=>{this.busy--;this.fly-=b;if(d)net.add(b);if(t.s.slot[t.k]!==me){d?.im?.close();return;}if(d)this.ready.push({t,me,d});else{const id=`${t.s===this.h?0:1}/${t.l}/${t.i}_${t.j}`,n=(this.fails.get(id)||0)+1;this.fails.set(id,n);if(n>4)me.none=1;else setTimeout(()=>{if(t.s.slot[t.k]===me)t.s.slot[t.k]=undefined;},600*n);}});}}
  // copy finished tiles to the GPU, a few per frame
  upload(ms=5){const gl=this.gl,t0=performance.now();let dirty=0;while(this.ready.length&&performance.now()-t0<ms){const{t,me,d}=this.ready.shift();if(t.s.slot[t.k]!==me){d.im?.close();continue;}
      const n=t.s.n,sx=(t.i%n+n)%n,sy=(t.j%n+n)%n,st=this.R.state;gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
      if(gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING))gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null);
      const put=(tex,w,src)=>{st.bindTexture(gl.TEXTURE_2D_ARRAY,tex.g);gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,sx*w,sy*w,t.l,w,w,1,gl.RGBA,gl.UNSIGNED_BYTE,src);};
      if(d.im){put(this.P,512,d.im);d.im.close();}else{put(this.A,256,d.a);put(this.B,256,d.b);me.b=d.b;me.o=d.o;}
      t.s.val.image.data[t.k]=255;t.s.val.needsUpdate=true;this.loaded++;dirty++;}return dirty;}
  update(x,z,agl){if((this.f=(this.f||0)+1)%6===1)this.plan(x,z,agl);this.pump();this.upload();}
  get idle(){return!this.busy&&!this.queue.length&&!this.ready.length;}
  _slot(l,i,j){const s=this.h,n=s.n,o=s.slot[((j%n+n)%n)*n+(i%n+n)%n+l*n*n];return o&&o.b&&o.i===i&&o.j===j?o:null;}
  node(l,u,v){const i=u>>8,j=v>>8,o=this._slot(l,i,j);if(!o)return NaN;const k=(v&255)*256+(u&255);return(o.b[k*4]|o.b[k*4+1]<<8)/50;}
  // ground height, same surface as drawn close by (two triangles per cell)
  ground(x,z){for(let l=0;l<HL;l++){const c=.5*2**l,u=Math.floor(x/c),v=Math.floor(z/c),f=x/c-u,g=z/c-v,b=this.node(l,u+1,v),d=this.node(l,u,v+1);if(b!==b||d!==d)continue;
      if(f+g<1){const a=this.node(l,u,v);if(a===a)return a+(b-a)*f+(d-a)*g;}else{const e=this.node(l,u+1,v+1);if(e===e)return e+(d-e)*(1-f)+(b-e)*(1-g);}}return NaN;}
  // what stands here: class and height above ground (nearest node)
  thing(x,z,o){for(let l=0;l<HL;l++){const c=.5*2**l,u=Math.round(x/c),v=Math.round(z/c),s=this._slot(l,u>>8,v>>8);if(s){const k=(v&255)*256+(u&255);o.cls=s.b[k*4+3];o.h=s.o[k]/4;return o;}}o.cls=0;o.h=0;return o;}
}
export const tileGLSL=/*glsl*/`
precision highp sampler2DArray;uniform sampler2DArray tA,tB,tP;uniform sampler2D tHV,tPV;uniform vec2 uHC[${HL}],uPC[${PL}];
float hCell(int l){return .5*exp2(float(l));}
bool hOk(int l,vec2 p){vec2 t=floor(p/(256.*hCell(l))),r=t-uHC[l]+${VERT/2}.;if(any(lessThan(r,vec2(0)))||any(greaterThanEqual(r,vec2(${VERT}.))))return false;ivec2 s=ivec2(mod(t,${VERT}.));return texelFetch(tHV,ivec2(s.x,s.y+l*${VERT}),0).r>.5;}
int hLevel(int l,vec2 p){for(;l<${HL-1};l++)if(hOk(l,p))break;return l;}
vec4 hB(int l,ivec2 n){return texelFetch(tB,ivec3(n&${VERT*256-1},l),0);}
float hOf(vec4 b){return(b.r+b.g*256.)*5.1;}
float hAt(int l,vec2 p){vec2 q=p/hCell(l),f=fract(q);ivec2 i=ivec2(floor(q));return mix(mix(hOf(hB(l,i)),hOf(hB(l,i+ivec2(1,0))),f.x),mix(hOf(hB(l,i+ivec2(0,1))),hOf(hB(l,i+ivec2(1))),f.x),f.y);}
vec4 hA(int l,vec2 p){return textureLod(tA,vec3((p/hCell(l)+.5)/${VERT*256}.,float(l)),0.);} // normal x,z, sky view, height of things /63.75
int cAt(int l,vec2 p){return int(hB(l,ivec2(floor(p/hCell(l)+.5))).a*255.+.5);}
bool pOk(int l,vec2 p){vec2 t=floor(p/(102.4*exp2(float(l)))),r=t-uPC[l]+${PHOT/2}.;if(any(lessThan(r,vec2(0)))||any(greaterThanEqual(r,vec2(${PHOT}.))))return false;ivec2 s=ivec2(mod(t,${PHOT}.));return texelFetch(tPV,ivec2(s.x,s.y+l*${PHOT}),0).r>.5;}
vec3 photoL(int l,vec2 p){for(;l<${PL-1};l++)if(pOk(l,p))break;return textureLod(tP,vec3(p/(${PHOT}.*102.4*exp2(float(l))),float(l)),0.).rgb;}
// photo with anisotropic footprint dx,dy (metres per pixel); jit dithers between levels
vec3 photo(vec2 p,vec2 dx,vec2 dy,float jit){float a=length(dx),b=length(dy);vec2 mj=a>b?dx:dy;float hi=max(a,b),lo=max(min(a,b),hi/6.);
  float n=clamp(ceil(hi/max(lo,.12)),1.,4.);int l=clamp(int(floor(log2(max(lo,hi/n)/.2*.8)+jit)),0,${PL-1});
  for(;l<${PL-1};l++)if(pOk(l,p))break;vec3 c=vec3(0);for(float i=0.;i<n;i++)c+=textureLod(tP,vec3((p+mj*((i+jit)/n-.5))/(${PHOT}.*102.4*exp2(float(l))),float(l)),0.).rgb;return c/n;}
`;
export const shadowGLSL=/*glsl*/`
// 1 = sun reaches p. The volume shaded by terrain, buildings and trees is stored as its top height.
float sunAt(vec3 p){int l=hLevel(clamp(int(log2(max(length(p-uCam),1.)/260.)),0,4),p.xz);vec2 q=p.xz/hCell(l),f=fract(q);ivec2 i=ivec2(floor(q));vec4 s;float k=l==0?.35:.8;
  #define TP(o) (hOf(b=hB(l,i+o))+b.b*63.75-step(b.b,.001)*3.)
  vec4 b;s.x=TP(ivec2(0));s.y=TP(ivec2(1,0));s.z=TP(ivec2(0,1));s.w=TP(ivec2(1));s=smoothstep(-k,k,p.y+.25-s);
  float m=mix(mix(s.x,s.y,f.x),mix(s.z,s.w,f.x),f.y);return l==0?smoothstep(.2,.8,m):m;}
`;
