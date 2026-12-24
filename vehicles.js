// Local coordinates are metres, nose along -Z. A batch is one rigid part.
// Surface records hold linear reflectance, finish and optional occlusion.
const PI=Math.PI, TAU=2*PI, {sin,cos,sqrt,abs,pow,min,max}=Math
const sides=[-1,1], lerp=(a,b,t)=>a+(b-a)*t, clamp=t=>max(0,min(1,t))
const smooth=t=>(t=clamp(t),t*t*(3-2*t))
const range=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n,i))
const add=(a,b)=>a.map((x,i)=>x+b[i]), sub=(a,b)=>a.map((x,i)=>x-b[i])
const scale=(a,k)=>a.map(x=>x*k), unit=a=>scale(a,1/(Math.hypot(...a)||1))
const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u]
const mix=(a,b,t)=>a.map((x,i)=>lerp(x,b[i],t))
const X=[1,0,0], Y=[0,1,0], Z=[0,0,1], O=[0,0,0]
const rgb=(r,g=r,b=g,k=0,ao=1)=>[r,g,b,k,ao]
const paint=rgb(.197,.0038,.010,1),glass=rgb(.01,.026,.032,2),chrome=rgb(.29,.31,.34,3)
const black=rgb(.006,.007,.009),seal=rgb(.002,.002,.003,0,.32),trim=rgb(.016,.019,.024,4)
const red=rgb(.19,.001,.005,5), led=rgb(1,.006,.003,6), drl=rgb(.7,.87,1,7)
const interior=rgb(.026,.029,.035,8), hide=rgb(.044,.045,.047,8)
const steel=rgb(.13,.135,.14,3), rubber=rgb(.022,.021,.02,9),tyre=rgb(.018,.017,.016,10)
const cloth=rgb(.019,.032,.054,11),orange=rgb(.89,.123,.009,11),white=rgb(.8,.81,.76,4)
const plate=rgb(1,1,1,12),screen=rgb(1,1,1,13),visor=rgb(.022,.054,.074,14),nav=rgb(1,1,1,15)

// Pull the near clip plane in for the cockpit and harness. The remap is
// continuous and monotone, and is the identity beyond four near distances.
// World position and distance alpha always refer to the unmodified model.
const clip=`
uniform float insideView;
vec4 nearField(vec4 p){
  if(insideView>.5 && p.z<.5*p.w)
    p.z=.5*p.w+.27*(p.z-.5*p.w);
  return p;
}`
const vertex=clip+`
attribute vec4 finish;
attribute float cavity;
varying vec3 wp,wn;
varying vec2 st;
varying float occ;
flat varying vec4 surface;
void main(){
  wp=(modelMatrix*vec4(position,1.)).xyz;
  wn=(vec4(normalMatrix*normal,0.)*viewMatrix).xyz;
  surface=finish; occ=cavity;
  if(finish.a==1.)occ*=mix(.47,1.,smoothstep(.15,.80,position.y)); st=uv;
  gl_Position=nearField(projectionMatrix*modelViewMatrix*vec4(position,1.));
}`
const fragment=`
varying vec3 wp,wn;
varying vec2 st;
varying float occ;
flat varying vec4 surface;
uniform float lamps,insideView,roadSpeed;
uniform sampler2D details;
vec3 surroundings(vec3 r,float sun){
  vec3 d=normalize(vec3(r.x,max(.018,r.y),r.z));
  vec3 dome=mix(sky(d),airlight(d),.15+.8*uOver);
  vec3 earth=vec3(.11,.099,.084)*(uSunE*sat(uSun.y)*sun+uSkyE)/PI;
  // A broken skyline and the dark band of road reflected in the lower doors.
  float a=atan(r.x,r.z);
  float h=.035+.105*pow(sat(.5+.5*sin(a*7.+.4*sin(a*23.))),3.);
  float walls=h1(floor(a*7.));
  h+=.049*walls;
  float sunward=sat(dot(d,uSun));
  dome+=uSunE*(.055*pow(sunward,9.)+.078*pow(sunward,42.));
  vec3 horizon=mix(earth*.35,earth*.96,smoothstep(.02,.18,abs(r.y)));
  horizon*=.52+.65*smoothstep(-.24,-.05,-abs(r.y));
  horizon=mix(horizon,earth*(.18+.59*walls),smoothstep(-.032,.04,r.y));
  horizon+=earth*.48*exp(-abs(r.y+.095)*45.);
  return mix(horizon,dome,smoothstep(h-.016,h+.02,r.y));
}
void main(){
  int k=int(surface.a+.5);
  vec3 V=wp-uCam; float dist=length(V); V/=dist;
  vec3 N=normalize(wn); if(dot(N,V)>0.) N=-N;
  float nv=sat(dot(-V,N)),f=pow(1.-nv,5.);
  float sun=sunAt(wp+uSun*.14)*cloudShadow(wp)*sunK();
  vec3 a=surface.rgb;
  float ao=occ;
  if(k==2){
    if(insideView>.5 || fract(ign()+.48*step(0.,N.z+N.x))<(.31-.25*f)) discard;
  }
  if(k==8){sun*=.16;ao*=.56;}
  if(k==11){
    float wrinkle=sin(14.*st.y+3.*sin(18.*st.x))*sin(55.*st.y+5.*sin(6.*st.x));
    a*=.96+.06*wrinkle;
  }
  if(k==9||k==10){
    float groove=1.;
    if(k==10){
      vec2 p=vec2(st.x*8.,st.y*66.+abs(st.x-.5)*2.);
      groove=step(.13,fract(p.x+.065))*step(.15,fract(p.y));
    }else groove=.79+.21*sin(st.x*50.);
    a*=mix(.48,1.,groove);ao*=.7;sun*=.68;
  }
  if(k==11||k==8){
    float grain=h2(floor(st*vec2(260.,175.))).x;
    a*=.90+.2*grain;
  }
  if(k==12||k==13||k==15){
    vec3 ink=texture2D(details,st).rgb;
    a=ink*ink;
  }
  float nl=sat(dot(N,uSun));
  vec3 c=a/PI*(uSunE*sun*nl*mix(.45,1.,ao)+skyLight(N,ao));
  vec3 R=reflect(V,N);
  float rs=sat(dot(R,uSun));
  if(k==1||k==2||k==3||k==4||k==5||k==14){
    vec3 env=surroundings(R,sun)*ao;
    float F=.046+.954*f;
    if(k==1){
      float grain=h2(floor(gl_FragCoord.xy)).x;
      c*=(.33+.53*nv+.045*grain)*ao;
      c*=.81+.48*smoothstep(-.21,.35,N.y);
      c+=a*uSunE*sun*pow(rs,18.)*.145;
      c=mix(c,env,F)+env*.034;
      c+=a*skyLight(N,ao)*.026;
    }
    if(k==2)c=c*.16+env*(.094+.72*f);
    if(k==3)c=mix(c*.77,env*(.86+.14*f),.55);
    if(k==4)c+=env*F*.57;
    if(k==5)c=c*.51+env*F*.73+vec3(.12,.001,.002);
    if(k==14)c=c*.22+env*vec3(.45,.68,.78);
    float power=k==3?320.:(k==4?140.:1250.);
    c+=uSunE*sun*pow(rs,power)*(k==4 ? .42:7.)*ao;
  }else if(k!=8)c+=uSunE*sun*pow(rs,42.)*.022*ao;
  if(k==6)c=a*(.84+lamps*17.)+c*.23;
  if(k==7)c=a*3.4+c*.35;
  if(k==13||k==15)c=a*2.15;
  if(k==13){
    vec2 p=vec2(st.x*1024.,(1.-st.y)*1024.)-vec2(st.x<.5?167.:857.,369.);
    float kmh=abs(roadSpeed)*3.6;
    float angle=2.38+min(4.7,st.x<.5 ? .38+.012*kmh:kmh*.0188);
    vec2 t=vec2(cos(angle),sin(angle));
    float l=clamp(dot(t,p),-9.,109.);
    c=mix(c,vec3(3.4,.046,.006),1.-smoothstep(2.,4.,length(p-t*l)));
  }
  gl_FragColor=vec4(fog(c,wp,V,dist),min(dist,60000.));
}`

// Shared indexed patches. Derivatives on the sampled surface keep lighting
// smooth across nonuniform knots. Separate patches give crisp tooling edges.
class Batch {
  constructor(ctx){this.ctx=ctx;this.p=[];this.n=[];this.f=[];this.ao=[];this.uv=[];this.idx=[]}
  grid(mat,nu,nv,fn,wrap=false,tex=null){
    const base=this.p.length/3, stride=nu+1,rows=[]
    for(let j=0;j<=nv;j++)rows.push(range(nu,(u,i)=>fn(u,j/nv,i,j)))
    for(let j=0;j<=nv;j++)for(let i=0;i<=nu;i++){
      const row=rows[j],p=row[i],u=i/nu,v=j/nv
      const du=sub(row[i===nu?(wrap?1:nu):i+1],row[i===0?(wrap?nu-1:0):i-1])
      const dv=sub(rows[min(nv,j+1)][i],rows[max(0,j-1)][i])
      let n=unit(cross(du,dv))
      if(n[0]===0&&n[1]===0&&n[2]===0){
        const prev=this.n.length-3
        n=i+j>0?this.n.slice(prev,prev+3):Y
      }
      this.p.push(...p);this.n.push(...n);this.f.push(...mat.slice(0,4))
      this.ao.push(mat[4]);this.uv.push(...(tex?tex(u,v):[u,v]))
      if(i<nu&&j<nv){
        const q=base+j*stride+i
        this.idx.push(q,q+1,q+stride,q+1,q+stride+1,q+stride)
      }
    }
  }
  // Rounded cuboid, optionally oriented in a local orthonormal frame.
  box(m,c,d,r=0,axes=[X,Y,Z]){
    const h=scale(d,.5),b=min(r,...h.map(x=>x*.98)),steps=b?3:1
    for(let a=0;a<3;a++)for(const s of sides){
      const i=(a+1)%3,j=(a+2)%3
      this.grid(m,steps,steps,(u,v,k,l)=>{
        const local=[0,0,0],n=[0,0,0]
        local[a]=s*(h[a]-b);n[a]=s
        local[i]=(u<.5?-1:1)*(h[i]-b);n[i]=k===0?-1:k===steps?1:0
        local[j]=(v<.5?-1:1)*(h[j]-b);n[j]=l===0?-1:l===steps?1:0
        return add(local.map((x,t)=>x+b*unit(n)[t]).reduce((p,x,t)=>add(p,scale(axes[t],x)),O),c)
      })
    }
  }
  ball(m,c,r,n=12,h=8,axes=[X,Y,Z]){
    this.grid(m,n,h,(u,v)=>{
      const a=u*TAU,b=(v-.5)*(PI-.001)
      return [cos(a)*cos(b),sin(b),sin(a)*cos(b)].reduce((p,x,t)=>add(p,scale(axes[t],x*r[t])),c)
    },true)
  }
  tube(m,points,r,n=7,caps=false){
    let axis
    const frames=points.map((p,i)=>{
      const t=unit(sub(points[min(i+1,points.length-1)],points[max(i-1,0)]))
      if(!axis)axis=abs(t[0])<.85?X:Y
      const b=unit(cross(t,axis))
      axis=cross(b,t)
      return [axis,b]
    })
    const ring=(u,i,radius)=>{
      const [a,b]=frames[i]
      return add(points[i],add(scale(a,cos(TAU*u)*radius),scale(b,sin(TAU*u)*radius)))
    }
    const radius=i=>Array.isArray(r)?r[i]:r
    this.grid(m,n,points.length-1,(u,v,k,j)=>ring(u,j,radius(j)),true)
    if(caps)for(const i of [0,points.length-1])this.grid(m,n,1,(u,v)=>ring(u,i,(v||.0001)*radius(i)),true)
  }
  rod(m,a,b,r,n=8,caps=true){this.tube(m,[a,b],r,n,caps)}
  mesh(parent,material=this.ctx.mat){
    const {T}=this.ctx,g=new T.BufferGeometry()
    for(const [key,a,n] of [['position',this.p,3],['normal',this.n,3],['finish',this.f,4],['cavity',this.ao,1],['uv',this.uv,2]])
      g.setAttribute(key,new T.Float32BufferAttribute(a,n))
    g.setIndex(this.idx)
    const m=new T.Mesh(g,material);parent.add(m);return m
  }
}

function atlas(T){
  const c=typeof document!=='undefined'?document.createElement('canvas'):typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(1024,1024):null
  const p=c?.getContext('2d')
  if(!p){
    const t=new T.DataTexture(new Uint8Array([210,210,210,255]),1,1)
    t.needsUpdate=true;return t
  }
  c.width=1024;c.height=1024
  p.fillStyle='#0b1016';p.fillRect(0,0,1024,512)
  p.fillStyle='#f0f0e9';p.fillRect(6,6,1012,200)
  p.fillStyle='#073991';p.fillRect(6,6,98,200)
  p.fillStyle='white';p.textAlign='center';p.font='bold 54px sans-serif';p.fillText('D',55,181)
  for(let i=0;i<12;i++){
    p.fillStyle='#fadb48';p.beginPath();p.arc(55+32*sin(i*PI/6),65+32*cos(i*PI/6),4,0,TAU);p.fill()
  }
  p.fillStyle='#080b0f';p.font='bold 162px sans-serif';p.fillText('WÜ',259,169,262);p.fillText('KT  728',750,169,493)
  for(const [y,color] of [[61,'#b28562'],[153,'#839298']]){
    p.fillStyle=color;p.beginPath();p.arc(447,y,37,0,TAU);p.fill();p.strokeStyle='#393837';p.lineWidth=4;p.stroke()
    p.fillStyle='#222';p.font='bold 25px sans-serif';p.fillText('BY',447,y+9)
  }
  for(const x of [167,857]){
    const y=369
    for(let j=0;j<=50;j++){
      const a=2.38+j*.094
      p.strokeStyle=j>42?'#f33124':'#daedf7';p.lineWidth=j%5?2:5
      const line=(r,s)=>{p.beginPath();p.moveTo(x+r*cos(a),y+r*sin(a));p.lineTo(x+s*cos(a),y+s*sin(a));p.stroke()}
      line(j%5?119:108,126)
      if(!(j%5)){p.fillStyle='#fff';p.font='20px sans-serif';p.fillText(String(j*(x<500 ? .2:5)),x+93*cos(a),y+93*sin(a)+7)}

    }
    p.fillStyle='#a5d8ff';p.font='18px sans-serif';p.fillText(x<500?'×1000':'km/h',x,453)
  }
  p.fillStyle='#e2f6ff';p.font='bold 68px sans-serif';p.fillText('D',512,336)
  p.font='28px sans-serif';p.fillText('Würzburg',512,393)
  p.fillStyle='#4cf8cc';p.fillRect(378,432,268,4)
  // A low-luminance navigation display in the bottom half of the same atlas.
  p.save();p.beginPath();p.rect(0,512,1024,512);p.clip()
  p.fillStyle='#192334';p.fillRect(0,512,1024,512)
  const stroke=(color,width,points)=>{
    p.strokeStyle=color;p.lineWidth=width;p.beginPath();p.moveTo(...points[0])
    for(const a of points.slice(1))p.lineTo(...a)
    p.stroke()
  }
  for(let i=0;i<18;i++){
    stroke('#354255',6,[[i*77-163,519],[i*77-367,1024]])
    stroke('#354255',6,[[0,201+59*i],[1024,591+59*i]])
  }
  stroke('#256791',69,[[229,514],[344,633],[342,759],[293,857],[188,1024]])
  stroke('#63707a',19,[[0,909],[264,701],[604,638],[763,683],[1024,869]])
  stroke('#63707a',17,[[103,514],[161,702],[292,880],[754,1024]])
  stroke('#51d5ed',17,[[528,1024],[518,854],[604,638],[763,683],[889,517]])
  stroke('white',21,[[475,897],[515,805],[564,895],[517,876],[475,897]])
  p.fillStyle='#0c1521';p.fillRect(3,513,425,103);p.fillRect(913,513,111,511)
  p.fillStyle='#e8f1ff';p.font='bold 54px sans-serif';p.fillText('Würzburg',206,589)
  p.font='43px sans-serif';p.fillText('N',968,594)
  for(const y of [713,821,927]){p.beginPath();p.arc(968,y,23,0,TAU);p.strokeStyle='#7fa3af';p.lineWidth=6;p.stroke()}
  p.restore()
  const t=new T.CanvasTexture(c);t.anisotropy=4;return t
}

const axle=1.35, wheelY=.326, arch=.374, endZ=1.95
const belt=z=>.881+.042*z-.105*pow(max(0,-z-.96),2)
const roofY=z=>1.398-.047*(z-.58)**2
const cabinX=(z,v)=>.835-.155*v+.031*sin(PI*v)-.043*v*(z-.55)**2
const windowZ=(s,v)=>s<0?lerp(-1.045,-.212,v)-.038*sin(PI*v):lerp(1.86,1.386,v)+.044*sin(PI*v)
const sidePoint=(s,z,v,offset=0)=>[s*(cabinX(z,v)+offset),lerp(belt(z),roofY(z),v),z]
function wind(s,x,v){
  const z=windowZ(s,v),q=1-x*x
  return [x*cabinX(z,v),lerp(belt(z),roofY(z),v)+q*lerp(.028,.057,v),
    z+s*q*((s<0 ? .126:.075)+.026*sin(PI*v))]
}
function width(z,y){
  const d=belt(z)-y
  const sill=.058*(1-smooth((y-.155)/.19))
  const flute=.028*Math.exp(-((y-.406+.033*z)**2)/.018)
  const flare=.025*(1-smooth((abs(abs(z)-axle)-.26)/.29))
  return .835+(.061+flare-sill-flute+.014*Math.exp(-((d-.102)**2)/.0017)-.006*Math.exp(-((d-.161)**2)/.002))*sqrt(max(0,1-Math.exp(-max(0,d)*34)))
}
function face(s,t,v,lift=0){
  const z=s*endZ,b=belt(z),y=lerp(.165,b,v),q=sqrt(max(0,1-t**4))
  const aperture=s>0 ? .048*(1-smooth((abs(t)-.30)/.17))*smooth((v-.359)/.087)*(1-smooth((v-.578)/.095)):0
  const shoulder=s>0 ? .029*Math.exp(-((v-.342)**2)/.0038)-.01*Math.exp(-((v-.24)**2)/.003):0
  const depth=(s<0 ? .271:.265)+.037*sin(v*PI)-.037*(1-smooth(v/.17))-.047*smooth((v-.81)/.19)-aperture+shoulder
  return [width(z,y)*t,y+.028*(1-t*t)*v**4,s*(endZ+q*depth+lift)]
}
function deck(s,x,t){
  const a=face(s,x,1),b=wind(s,x,0),p=mix(a,b,t)
  p[1]+=sin(PI*t)*(s<0 ? .035:.009)*(1-x*x)
  if(s<0)p[1]+=.018*Math.exp(-((abs(x)-.73+.09*t)**2)/.008)*sin(PI*t)
  return p
}
function roof(x,t){
  const p=mix(wind(-1,x,1),wind(1,x,1),t)
  const z=lerp(windowZ(-1,1),windowZ(1,1),t)
  p[0]=x*cabinX(z,1);p[1]=roofY(z)+.057*(1-x*x)
  return p
}
function shell(b){
  const seam=(pts,r=.0033)=>b.tube(seal,pts,r,4)
  for(const s of sides){
    const skin=(y,z,out=0)=>[s*(width(z,y)+out),y,z]
    const profile=(z,y0,t)=>{
      const h=belt(z)-y0
      return skin(y0+h*(1-(1-t)**1.62),z)
    }
    for(const [left,right] of [[-endZ,-axle-arch],[-axle+arch,axle-arch],[axle+arch,endZ]])
      b.grid(paint,Math.ceil((right-left)*7),13,(u,v)=>profile(lerp(left,right,u),.165,v))
    for(const zc of [-axle,axle]){
      const arc=(a,r)=>[wheelY+r*sin(a),zc-r*cos(a)]
      b.grid(paint,24,11,(u,v)=>{const [y,z]=arc(PI*u,arch);return profile(z,y,v)})
      // The boundary returns into a black inner wheel house, leaving the opening clear.
      const edge=[[.165,zc-arch],...range(24,u=>arc(PI*u,arch)),[.165,zc+arch]]
      b.grid(seal,26,1,(u,v,i)=>{const [y,z]=edge[i];return [s*lerp(width(z,y),.51,v),y,z]})
      b.grid(seal,26,1,(u,v,i)=>[s*.515,lerp(.165,edge[i][0],v),edge[i][1]])
      b.grid(paint,26,2,(u,v,i)=>{
        const [y,z]=i===0||i===26?[.165,zc+(i===0?-1:1)*(arch+v*.039)]:arc((i-1)*PI/24,arch+v*.039)
        return skin(y,z,.002+.009*sin(PI*v))
      })
      b.grid(black,26,1,(u,v,i)=>{const [y,z]=edge[i];return skin(y,z,.002-v*.015)})
    }
    b.box(trim,[s*.85,.187,0],[.083,.095,1.98],.024)
    b.tube(paint,[[s*.871,.215,-.973],[s*.89,.224,-.83],[s*.89,.224,.80],[s*.871,.215,.973]],.022,7)
    for(const z of [-.92,.166,1.19]){
      const at=t=>z+(z>1?-.243*(1-t)**2:z<0 ? .043*(1-t):-.034*t)
      b.grid(seal,22,1,(u,v)=>{
        const t=1-(1-u)**1.62,w=at(t)+.0063*(v-.5)
        return skin(lerp(z>1 ? .342:.21,belt(w),t),w,.006)
      })
    }
    if(s>0){
      seam(range(24,u=>{
        const a=u*TAU
        return skin(.805+.064*sin(a),1.473+.08*cos(a),.006)
      }),.0028)
    }
    for(const z of [-.015,1.01]){
      const y=belt(z)-.107,w=width(z,y)
      b.ball(trim,[s*w,y,z],[.009,.029,.099],9,5)
      b.tube(paint,range(8,t=>[s*(w+.006+.028*sin(PI*t)**.54),y+.004*t,z+.108*(2*t-1)]),.018,8)
      b.tube(chrome,range(6,t=>[s*(w+.024+.027*sin(PI*t)**.54),y+.003,z+.094*(2*t-1)]),.004,5)
    }
    // Side daylight opening, including the quarter light and blacked-out B pillar.
    const A=v=>windowZ(-1,v)+.062+.057*(1-v)**6
    const D=v=>windowZ(1,v)-.138-.084*v-.10*v**6
    const fields=[v=>windowZ(-1,v),A,v=>.107+.063*v,v=>.237+.065*v,v=>1.13-.079*v,v=>1.18-.079*v,D,v=>windowZ(1,v)]
    for(let i=0;i<7;i++){
      const mat=[paint,glass,trim,glass,trim,glass,paint][i]
      const f=(u,v)=>sidePoint(s,lerp(fields[i](v),fields[i+1](v),u),v)
      if(mat===glass){
        b.grid(glass,7,6,(u,v)=>f(u,.04+.85*v))
        b.grid(trim,6,1,(u,v)=>f(u,v*.04))
        b.grid(trim,6,1,(u,v)=>f(u,.89+.04*v))
        b.grid(paint,7,1,(u,v)=>f(u,.93+.07*v))
      }else b.grid(mat,3,7,f)
    }
    const line=(v,u)=>sidePoint(s,lerp(A(v),D(v),u),v,.002)
    const outline=[...range(7,t=>line(.035,t)),...range(9,t=>line(.035+.87*t,1)),
      ...range(9,t=>line(.905,1-t)),...range(9,t=>line(.905-.87*t,0))]
    b.tube(black,outline,.014,5);b.tube(chrome,outline.map(p=>add(p,[s*.013,0,0])),.005,4)
    for(const z of [A,D])b.tube(interior,range(8,v=>sidePoint(s,z(v)-.018,v,-.025)),.043,6)
    // Mirror stalk, housing, inset glass and repeater.
    b.rod(trim,[s*.817,.889,-.811],[s*.904,.955,-.755],.034)
    b.ball(trim,[s*.951,.969,-.741],[.12,.073,.091],14,8)
    b.ball(paint,[s*.95,.988,-.767],[.121,.063,.089],12,7)
    b.grid(visor,14,4,(u,v)=>{
      const x=cos(TAU*u)*(v||.0001),y=sin(TAU*u)*(v||.0001)
      return [s*(.956+.104*x),.971+.055*y,-.643-.023*v*v+.005*x]
    },true)
    b.tube(drl,range(7,u=>[s*(.975+.089*u),.965,-.755-.086*sqrt(1-.94*u*u)]),.004)
    b.tube(trim,range(12,t=>add(roof(.89*s,t),[0,.01,0])),.018,5)
    b.tube(steel,range(12,t=>add(roof(.89*s,t),[0,.018+.022*sin(PI*t)**.5,0])),.014,6)
    // Glass ends meet the side sheet metal exactly. A ceramic border hides the bond.
    for(const k of sides){
      const edge=v=>wind(s,k*.939,v)
      b.grid(paint,2,9,(u,v)=>wind(s,k*(.939+u*.061),v))
      b.grid(trim,1,9,(u,v)=>wind(s,k*(.903+u*.036),v))
      seam(range(9,edge),.005)
    }
    for(const [a,d,m] of [[0,.054,trim],[.054,.924,glass],[.924,.974,trim],[.974,1,paint]])
      b.grid(m,16,m===glass?7:1,(u,v)=>wind(s,.903*(2*u-1),lerp(a,d,v)))
    b.grid(paint,26,s<0?9:2,(u,v)=>deck(s,u*2-1,v))
    seam(range(26,t=>deck(s,t*2-1,0)))
    if(s<0)for(const k of sides)seam(range(10,t=>deck(s,k*(.876-.035*t),t)))
    b.grid(paint,34,19,(u,v)=>face(s,sin(PI*(u-.5)),1-(1-v)**1.55))
    fascia(b,s)
  }
  b.grid(paint,16,10,(u,v)=>roof(u*2-1,v))
  b.grid(paint,18,4,(u,v)=>{
    const x=u*2-1,p=roof(x,1)
    return add(p,[x*.037*v,-.014*v+.014*sin(PI*v),v*(.167-.042*x*x)])
  })
  b.tube(trim,range(22,t=>add(roof(t*2-1,1),[.037*(2*t-1),-.022,.152-.042*(2*t-1)**2])),.02)
  b.tube(led,range(10,t=>add(roof(t-.5,1),[.037*(t-.5),-.02,.169-.042*(t-.5)**2])),.011)
  b.grid(paint,10,5,(u,v)=>{
    const r=(1-.999*v)**.43
    return [.033*cos(TAU*u)*r,1.447+.066*v,1.057+.122*r*sin(TAU*u)+.067*v]
  },true)
  b.rod(trim,[.066,1.009,1.916],[.066,1.009,1.972],.023,10)
  b.rod(trim,[.066,1.009,1.966],[-.326,1.044,1.909],.013)
  b.tube(black,range(10,u=>add(wind(1,-.82+.77*u,.16),[0,.002,.013])),.011)
  for(const s of sides){
    b.tube(trim,range(7,u=>add(wind(-1,s*.84*u,.065+.019*s*u),[0,.01,-.007])),.009,5)
    b.rod(trim,wind(-1,s*.85,.033),wind(-1,s*.46,.088),.009,6)
  }
  b.box(seal,[0,.212,0],[1.14,.122,4.22],.04)
  b.box(seal,[0,.229,0],[1.7,.117,1.936])
}

function fascia(b,s){
  const rear=s>0
  // Use normalized face coordinates so lights and bumper inserts wrap around the corners.
  const patch=(m,a,d,lo,hi,o,n=14,l=2)=>{
    const at=(f,t)=>typeof f==='function'?f(t):f
    b.grid(m,n,l,(u,v)=>{const t=lerp(a,d,u);return face(s,t,lerp(at(lo,t),at(hi,t),v),o)})
  }
  const line=(m,a,d,h,r,o=.009,n=Math.ceil(abs(a-d)*11)+4)=>{
    const at=t=>typeof h==='function'?h(t):h
    b.grid(m,n,m===seal?1:2,(u,v)=>{
      const t=lerp(a,d,u)
      return face(s,t,at(t)+r*(2*v-1)/(belt(endZ*s)-.165),o+r*.55*sin(v*PI))
    })
  }
  patch(trim,-.986,.986,0,t=>.105+.116*t*t,.009,36)
  line(steel,-.91,.91,t=>.062+.087*t*t,.009,.019)
  if(rear){
    line(seal,-.968,.968,t=>.326+.055*t*t,.0025)
    line(seal,-.743,.743,t=>.385+.032*t*t,.003)
    patch(trim,-.7,.7,.757,.808,.01)
    line(red,-.72,.72,.783,.011,.014)
    for(const k of sides){
      b.tube(seal,range(12,t=>face(s,k*(.73+.037*sin(PI*t)),.406+.594*t,.006)),.0035,4)
      patch(red,k*.685,k*.91,.184,.22,.022)
      const lo=t=>.736-.144*smooth((abs(t)-.49)/.29)+.095*smooth((abs(t)-.91)/.09)
      const hi=t=>.809+.083*abs(t)
      patch(black,k*.324,k*.998,t=>lo(t)-.012,t=>hi(t)+.013,.009)
      patch(red,k*.332,k*.999,lo,hi,.014)
      line(led,k*.346,k*.996,t=>hi(t)-.026,.009,.022)
      line(led,k*.56,k*.971,t=>lo(t)+.037,.008,.023)
      patch(chrome,k*.43,k*.704,t=>lo(t)+.054,t=>lo(t)+.075,.021)
      for(let j=0;j<5;j++){
        const a=.748+j*.04
        patch(led,k*a,k*(a+.018),t=>lo(t)+.074,t=>hi(t)-.071,.021,2,1)
      }
      for(const [material,r,o] of [[black,.082,.009],[red,.074,.015],[led,.008,.022]]){
        b.grid(material,8,5,(u,v)=>{
          const z=endZ+.058-.332*u,y=.794+.022*u+(1-.94*u)*((2*v-1)*r+(material===led ? .049:0))
          return [k*(width(min(endZ,z),y)+o-.009*max(0,(z-endZ)/.058)**2),y,z]
        })
      }
      // Return the lamp around the shoulder rather than ending on the rear plane.
      for(const [m,low,high,x] of [[black,.668,.906,.009],[red,.684,.89,.014],[led,.853,.877,.02]]){
        b.grid(m,5,4,(u,v)=>{
          const a=face(1,k*.982,lerp(low,high,v),x)
          const y=.794+(m===led ? .049:(v-.5)*(m===red ? .148:.164))
          const h=lerp(a[1],y,u),z=lerp(a[2],endZ+.026,u)
          return [k*lerp(abs(a[0]),width(endZ,y)+x,u)+k*.006*sin(PI*u),h,z]
        })
      }
      b.box(steel,[k*.613,.232,2.184],[.213,.074,.09],.033)
      b.box(black,[k*.613,.234,2.199],[.192,.057,.083],.026)
    }
    line(steel,-.312,.312,.668,.007,.012)
    for(const t of [-.846,-.48,.48,.846]){
      const p=face(s,t,.27,.005)
      b.ball(trim,p,[.012,.012,.006],8,5)
      b.ball(paint,add(p,[0,0,.003]),[.009,.009,.006],8,4)
    }
  }else{
    patch(black,-.622,.622,t=>.098+.058*abs(t),t=>.671-.85*t*t,.016,24,5)
    for(let j=0;j<6;j++){
      const v=.17+.081*j,w=min(.589,sqrt((.661-v)/.85))
      line(j===5?steel:trim,-w,w,v,.008,.025,9)
    }
    for(const k of sides){
      patch(black,k*.682,k*.928,t=>.19+.23*(abs(t)-.68),t=>.438+.36*(abs(t)-.68),.018)
      for(let j=0;j<3;j++)line(trim,k*.705,k*.91,t=>.24+.07*j+.28*(abs(t)-.68),.008,.026,4)
      const lo=t=>.613+.084*smooth((abs(t)-.46)/.33)
      const hi=t=>.742+.183*smooth((abs(t)-.36)/.49)
      patch(trim,k*.337,k*.999,lo,hi,.012)
      line(drl,k*.359,k*.994,t=>hi(t)-.026,.009,.022)
      for(const q of [.548,.688,.821]){
        const mid=t=>(lo(t)+hi(t))*.5-.011
        patch(steel,k*(q-.058),k*(q+.058),t=>mid(t)-.052,t=>mid(t)+.051,.023,4,2)
        patch(visor,k*(q-.05),k*(q+.05),t=>mid(t)-.043,t=>mid(t)+.047,.027,4,2)
        line(drl,k*(q-.031),k*(q+.03),mid,.009,.032,3)
      }
      line(chrome,k*.376,k*.938,t=>lo(t)+.017,.006,.031)
      b.grid(trim,8,4,(u,v)=>{
        const z=-endZ-.067+.337*u,y=.588+.044*u+.057*(v*2-1)*(1-.97*u)
        return [k*(width(max(-endZ,z),y)+.008-.012*max(0,(-endZ-z)/.067)**2),y,z]
      })
      for(const [m,low,high,x] of [[trim,.69,.928,.009],[drl,.881,.915,.015]]){
        b.grid(m,5,3,(u,v)=>{
          const a=face(-1,k*.979,lerp(low,high,v),x+.006)
          const y=m===drl ? .624+.009*v:.588+.057*(v*2-1)
          return [k*(lerp(abs(a[0]),width(-endZ,y)+x,u)+.006*sin(PI*u)),lerp(a[1],y,u),lerp(a[2],-endZ-.03,u)]
        })
      }
      b.tube(drl,range(7,u=>{
        const z=-endZ-.059+.29*u,y=.628+.008*u
        return [k*(width(max(-endZ,z),y)+.014-.009*max(0,(-endZ-z)/.059)**2),y,z]
      }),.0045,5)
    }
    patch(trim,-.35,.35,.683,.75,.014)
  }
  const y=rear ? .579:.426,z=rear?2.222:2.294
  b.box(trim,[0,y,s*(z-.024)],[.548,.132,.045],.012)
  b.grid(plate,1,1,(u,v)=>[s*(u-.5)*.52,y+(v-.5)*.11,s*z],false,(u,v)=>[u,.7925+.207*v])
}

function makeWheel(ctx,s){
  const b=new Batch(ctx)
  // Axle direction is local X. Each profile is [outboard offset, radius].
  const lathe=(m,profile,n=28)=>b.grid(m,n,profile.length-1,(u,v,i,j)=>{
    const [x,r]=profile[j];return [s*x,r*cos(TAU*u),r*sin(TAU*u)]
  },true,(u,v)=>[v,u])
  lathe(tyre,[[-.105,.317],[-.093,.326],[0,.329],[.093,.326],[.105,.317]])
  for(const k of sides){
    lathe(rubber,[[.105*k,.317],[.113*k,.3],[.116*k,.276],[.111*k,.248],[.107*k,.228]])
    if(k>0)lathe(black,[[.112*k,.299],[.115*k,.302],[.113*k,.306]])
  }
  lathe(trim,[[-.11,.232],[-.11,.20],[.085,.2],[.106,.215],[.11,.234]])
  lathe(chrome,[[.105,.205],[.115,.212],[.115,.226],[.108,.231]])
  lathe(rgb(.089,.094,.1,3,.43),[[.039,.176],[.067,.176],[.067,.085]],20)
  lathe(trim,[[.066,.099],[.076,.086],[.076,.02]],14)
  lathe(chrome,[[.074,.067],[.119,.053],[.124,.043],[.125,.001]],18)
  lathe(trim,[[.125,.034],[.127,.03],[.127,.001]],18)
  for(let i=0;i<5;i++){
    const a=TAU*i/5
    const polar=(x,r,angle)=>[s*x,r*cos(angle),r*sin(angle)]
    for(const k of sides){
      const shape=(u,v,x)=>{
        const t=a+.1*u+k*(.123+.106*u)+(.215-.156*u)*(v-.5)*2
        return polar(x-.007*sin(PI*u),.054+.164*u,t)
      }
      b.grid(chrome,2,1,(u,v)=>shape(u,v,.114))
      for(const v of [0,1])b.grid(steel,2,1,(u,w)=>shape(u,v,.114-.038*w))
    }
    b.rod(black,polar(.121,.042,a),polar(.126,.042,a),.008,5)
    for(let j=0;j<4;j++){
      const t=a+j*TAU/20
      b.grid(black,1,1,(u,v)=>polar(.0676,.144+.009*v,t+.05*u))
    }
  }
  const hub=new ctx.T.Group()
  const cal=new Batch(ctx)
  cal.box(red,[s*.042,.018,.153],[.075,.142,.066],.014)
  cal.mesh(hub)
  return [hub,b.mesh(hub)]
}
function cabin(ctx,b,parent){
  b.box(interior,[0,.323,.32],[1.59,.138,3.38],.038)
  b.box(interior,[0,.693,1.548],[1.575,.27,.87],.065)
  b.box(interior,[0,.864,1.465],[1.64,.073,.995],.025)
  for(const s of sides){
    b.box(interior,[s*.805,.59,.36],[.086,.48,2.77],.036)
    b.box(hide,[s*.758,.635,.048],[.109,.064,1.47],.025)
    b.box(interior,[s*.804,.831,.226],[.089,.046,2.55],.022)
    b.tube(steel,[[s*.742,.776,-.616],[s*.736,.754,-.534],[s*.742,.754,-.421]],.011)
    for(let j=0;j<2;j++){
      const z=j ? .961:.036,x=.371*s
      b.box(hide,[x,.445,z-.147],[.524,.13,.514],.058)
      b.box(hide,[x,.724,z+.131],[.465,.543,.172],.079,[X,[0,.978,.208],[0,-.208,.978]])
      for(const k of sides){
        b.ball(interior,[x+k*.185,.752,z+.063],[.071,.232,.111],8,5)
        b.rod(chrome,[x+.062*k,.964,z+.17],[x+.062*k,1.052,z+.18],.009,6)
      }
      b.box(interior,[x,1.111,z+.181],[.263,.187,.153],.065)
    }
  }
  // Instrument binnacle and dash pad. The console faces slope back under the glass.
  b.grid(interior,16,5,(u,v)=>{
    const x=u*2-1,p=wind(-1,x,.014)
    return mix(add(p,[0,-.006,.008]),[.803*x,.835,-.786],v)
  })
  b.grid(interior,16,3,(u,v)=>{
    const x=u*2-1
    return add(wind(-1,x,.934+.066*v),[0,-.012,.011])
  })
  b.tube(trim,range(16,u=>add(wind(-1,u*2-1,.933),[0,-.011,.012])),.008,5)
  b.box(interior,[0,.567,-.968],[1.613,.501,.45],.081)
  b.box(interior,[0,.775,-.914],[1.647,.163,.526],.065)
  b.tube(trim,range(20,u=>[1.54*(u-.5),.786,-.656-.068*(2*u-1)**2]),.017)
  b.tube(steel,range(20,u=>[1.54*(u-.5),.777,-.638-.068*(2*u-1)**2]),.005)
  b.box(black,[-.373,.86,-.799],[.537,.18,.313],.078)
  b.box(interior,[-.373,.938,-.747],[.522,.052,.252],.024)
  b.box(trim,[-.373,.864,-.646],[.466,.16,.049],.019)
  b.grid(screen,1,1,(u,v)=>[-.373+.432*(u-.5),.802+.124*v,-.612-.008*v],false,(u,v)=>[u,.5015+.284*v])
  for(const x of [-.694,.005,.632]){
    const w=x===.005 ? .26:.128, z=-.639-.04*abs(x)
    b.box(black,[x,.73,z],[w,.07,.046],.013)
    for(let i=0;i<4;i++)b.box(trim,[x,.709+.014*i,z+.023],[w-.008,.005,.008])
    b.box(steel,[x,.739,z+.026],[.038,.009,.009])
  }
  for(let i=0;i<6;i++)b.box(black,[-.065+i*.036,.773,-.635],[.03,.014,.009])
  b.box(red,[.007,.773,-.63],[.02,.011,.003])
  b.box(trim,[.025,.852,-.674],[.255,.155,.069],.021)
  b.grid(nav,1,1,(u,v)=>[.025+.233*(u-.5),.791+v*.122,-.636],false,(u,v)=>[u,.004+.492*v])
  b.box(interior,[0,.492,-.218],[.244,.238,.87],.056)
  for(const x of [-.093,.093])b.rod(steel,[x,.634,-.645],[x,.634,-.59],.028)
  b.rod(black,[0,.592,-.35],[0,.697,-.333],.021)
  b.ball(hide,[0,.705,-.333],[.041,.039,.043])
  b.rod(trim,[0,1.368,-.393],[0,1.276,-.338],.016)
  b.box(trim,[0,1.268,-.343],[.237,.072,.036],.017)
  b.grid(visor,6,2,(u,v)=>[(u-.5)*.216,1.268+(v-.5)*.056,-.319+.005*(.5-u)+.005*(v-.5)])
  const column=[-.373,.81,-.466]
  b.rod(interior,[-.373,.69,-.728],column,.062,14)
  for(const s of sides)b.rod(trim,[-.373,.747,-.514],[-.373+.166*s,.774,-.49],.012)
  const wheel=new Batch(ctx)
  wheel.tube(interior,range(36,t=>[.179*sin(TAU*t),max(-.16,.179*cos(TAU*t)),0]),.0195,8)
  wheel.tube(black,range(36,t=>[.166*sin(TAU*t),max(-.148,.166*cos(TAU*t)),.012]),.003,4)
  wheel.box(interior,O,[.187,.125,.076],.037)
  wheel.ball(hide,[0,0,.026],[.075,.056,.022])
  for(const s of sides){
    wheel.box(trim,[s*.119,0,.001],[.092,.06,.037],.016)
    wheel.tube(steel,[[s*.174,.003,0],[s*.152,-.024,.018],[s*.093,-.035,.021],[s*.06,-.061,.014],[s*.027,-.152,0]],.007)
    for(let i=0;i<3;i++)wheel.box(black,[s*(.109+.016*i),0,.021],[.013,.028,.007],.002)
    wheel.rod(interior,[s*.018,-.146,0],[s*.044,-.035,0],.021)
  }
  const mount=new ctx.T.Group();mount.position.fromArray(column);mount.rotation.x=-.31;parent.add(mount)
  return wheel.mesh(mount)
}

function buildCar(ctx,root){
  const b=new Batch(ctx)
  shell(b)
  const steering=cabin(ctx,b,root)
  b.mesh(root)
  const wheels=[]
  for(const s of sides)for(const z of [-axle,axle]){
    const [hub,spin]=makeWheel(ctx,s)
    hub.position.set(.785*s,wheelY,z);root.add(hub)
    wheels.push({hub,spin,front:z<0})
  }
  return state=>{
    const {x,y,z,yaw=0,pitch=0,roll=0,brake=0,wheel=0,steer=0,firstPerson=false}=state
    root.position.set(x,y,z);root.rotation.set(pitch,yaw,-roll,'YXZ')
    ctx.mat.uniforms.roadSpeed.value=state.speed||0
    ctx.mat.uniforms.lamps.value=brake;ctx.insideView.value=+firstPerson
    steering.rotation.z=steer*12
    for(const w of wheels){
      if(w.front)w.hub.rotation.y=steer
      w.spin.rotation.x=-wheel
    }
  }
}

// A receiver samples actual terrain height. Project the fragment back toward
// the sun in vehicle coordinates so the silhouette also works on slopes.
const shadowVertex=`
varying vec3 wp;
void main(){
  wp=(modelMatrix*vec4(position,1.)).xyz;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
const shadowFragment=`
varying vec3 wp;
uniform vec3 origin;
uniform vec2 rot;
uniform float heightFade,mode,footContact,stepPhase;
uniform vec4 span[17];
// Signed distance to the projected boundary, ignoring internal cell edges.
void edgeDist(vec2 p,vec2 a,vec2 b,inout float dd,inout float side){
  vec2 e=b-a,v=p-a;
  vec2 r=v-e*clamp(dot(v,e)/max(1.e-7,dot(e,e)),0.,1.);
  dd=min(dd,dot(r,r));
  if((a.y>p.y)!=(b.y>p.y) && (v.x*e.y-v.y*e.x)*e.y<0.)side=-side;
}
float rounded(vec2 p,vec2 size,float r){
  vec2 q=abs(p)-size+r;
  return length(max(q,0.))+min(0.,max(q.x,q.y))-r;
}
float soft(float d,float w){return 1.-smoothstep(-w,w,d);}
void main(){
  vec3 ray=uSun/max(.105,uSun.y);
  mat2 turn=mat2(rot.x,rot.y,-rot.y,rot.x);
  vec2 p=turn*(wp.xz-origin.xz+(origin.y-wp.y)*ray.xz), l=turn*ray.xz;
  float shadow=0.;
  if(mode<.5){
    float contact=soft(rounded(p,vec2(.89,2.14),.29),.39)*.73;
    float wheels=soft(rounded(abs(p)-vec2(.78,1.35),vec2(.135,.19),.08),.12);
    float d=100.;
    for(int i=0;i<5;i++){
      float t=float(i)*.25;
      d=min(d,rounded(p+l*(.18+t*.65),vec2(.91,2.24),.32));
      d=min(d,rounded(p+l*(.83+t*.59)-vec2(0.,.39),mix(vec2(.84,1.56),vec2(.70,.92),t),.19));
    }
    shadow=max(max(contact,wheels*.92),soft(d,.103)*.69);
  }else if(mode<1.5){
    float w=.17+.009*max(0.,origin.y-wp.y);
    float d=length(p+1.12*l-vec2(0.,.23))-.53;
    for(int i=0;i<5;i++)d=min(d,length(p+l*(.25+.35*float(i)))-.28);
    shadow=.59*soft(d,w);
    if(footContact>.5){
      for(int i=0;i<2;i++){
        float k=float(i*2-1);
        vec2 foot=vec2(.135*k,-.247*k*sin(stepPhase)-.046);
        float contact=soft(rounded(p-foot,vec2(.103,.178),.072),.079);
        shadow=max(shadow,.83*contact*(stepPhase==0.?1.:1.-smoothstep(.0,.48,k*cos(stepPhase))));
      }
    }
  }else{
    float w=.24+.012*max(0.,origin.y-wp.y),dd=100.,side=1.;
    edgeDist(p,span[0].xy,span[0].zw,dd,side);
    edgeDist(p,span[16].xy,span[16].zw,dd,side);
    for(int i=1;i<=16;i++){
      edgeDist(p,span[i-1].xy,span[i].xy,dd,side);
      edgeDist(p,span[i-1].zw,span[i].zw,dd,side);
    }
    shadow=.49*soft(sqrt(dd)*side,w);
  }
  float k=1.-shadow*heightFade*sunAt(wp)*cloudShadow(wp)*sunK();
  gl_FragColor=vec4(vec3(k),min(length(wp-uCam),60000.));
}`
function receiver(ctx,parent,mode,nx,nz){
  const {T,uniforms,groundAt}=ctx
  const g=new T.PlaneGeometry(1,1,nx-1,nz-1),pos=g.attributes.position
  pos.setUsage(T.DynamicDrawUsage)
  const origin=new T.Vector3(),rot=new T.Vector2()
  const span=new Float32Array(68),turn=new T.Euler(),pt=new T.Vector3()
  const mat=ctx.shader(shadowVertex,shadowFragment,{
    mode:{value:mode},footContact:{value:0},stepPhase:{value:0},origin:{value:origin},rot:{value:rot},span:{value:span},heightFade:{value:1}
  },{
    blending:T.CustomBlending,blendSrc:T.ZeroFactor,blendDst:T.SrcColorFactor,
    blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2
  })
  const mesh=new T.Mesh(g,mat);mesh.renderOrder=90;mesh.frustumCulled=false;parent.add(mesh)
  return state=>{
    mesh.visible=!!state
    if(!state)return
    const {x,y,z,yaw=0,bank=0,pitch=0}=state
    const sun=uniforms.uSun.value,den=max(.105,sun.y),lx=sun.x/den,lz=sun.z/den
    const c=cos(yaw),s=sin(yaw)
    rot.set(c,s);origin.set(x,y,z)
    const alt=mode?max(0,y-groundAt(x,z)):0
    const fade=1-smooth((alt-130)/48)
    if(!fade){mesh.visible=false;return}
    mat.uniforms.heightFade.value=fade
    mat.uniforms.footContact.value=+(!state.airborne)
    mat.uniforms.stepPhase.value=state.run||0
    if(mode===2){
      turn.set(pitch,0,-bank,'ZXY')
      for(let j=0;j<=16;j++){
        const t=j/8-1
        for(let edge=0;edge<2;edge++){
          const q=edge?1:.012
          const pull=brakeWeight(t,q)*lerp(state.brakeL||0,state.brakeR||0,smooth(.5+2.7*t))
          pt.fromArray(foil(t,q,-1))
          pt.y-=.59*pull;pt.z-=.15*pull;pt.applyEuler(turn);pt.y+=pivot
          const at=4*j+edge*2
          span[at]=pt.x-pt.y*(c*lx-s*lz);span[at+1]=pt.z-pt.y*(s*lx+c*lz)
        }
      }
    }
    const wing=mode===2,h=wing?1.28+4.8*cos(bank):mode?1:.75
    const bx=wing?4.8*sin(bank):0,bz=wing?4.8*pitch:0
    const ax=x+c*bx+s*bz,az=z-s*bx+c*bz
    let drop=alt+h
    if(mode)for(let i=0;i<2;i++)drop=y+h-groundAt(ax-lx*drop,az-lz*drop)
    const cx=ax-drop*lx,cz=az-drop*lz
    const spread=wing?1.55+5.12*abs(sin(bank)):.94
    const margin=mode?alt*.015:0
    const rx=(wing?6.55:mode?1.21:1.55)+margin+abs(c*lx-s*lz)*spread
    const rz=(wing?2.45:mode?1.22:2.79)+margin+abs(s*lx+c*lz)*spread
    mesh.position.set(cx,y-drop,cz)
    for(let i=0;i<nz;i++)for(let j=0;j<nx;j++){
      const a=rx*(j*2/(nx-1)-1),b=rz*(i*2/(nz-1)-1),dx=c*a+s*b,dz=-s*a+c*b
      pos.setXYZ(i*nx+j,dx,groundAt(cx+dx,cz+dz)-mesh.position.y+.016,dz)
    }
    pos.needsUpdate=true
  }
}

export class Vehicles {
  constructor({T,uniforms,kitGLSL,groundAt}){
    this.eye={car:[-.373,1.171,.003],glider:[0,1.647,-.094],pivot}
    this.root=new T.Group()
    const car=new T.Group(),glider=new T.Group()
    this.root.add(car,glider)
    this.texture=atlas(T)
    const shader=(vertexShader,fragment,own={},opts={})=>new T.ShaderMaterial({
      vertexShader,fragmentShader:kitGLSL+fragment,side:T.DoubleSide,
      uniforms:{...uniforms,...own},...opts
    })
    const context=()=>{
      const insideView={value:0}
      const material=(v,f,own)=>shader(v,f,{insideView,...own})
      const mat=material(vertex,fragment,{lamps:{value:0},roadSpeed:{value:0},details:{value:this.texture}})
      return {T,mat,shader:material,insideView}
    }
    const ctx={T,shader,uniforms,groundAt}
    this.carBody=car;this.airframe=glider
    this.updateCar=buildCar(context(),car)
    this.updateGlider=buildGlider(context(),glider)
    this.castCar=receiver(ctx,this.root,0,8,11)
    this.castPilot=receiver(ctx,this.root,1,6,6)
    this.castWing=receiver(ctx,this.root,2,11,6)
    this.car(null);this.glider(null)
  }
  get object(){return this.root}
  car(state){
    this.carBody.visible=!!state
    if(state)this.updateCar(state)
    this.castCar(state)
  }
  glider(state){
    this.airframe.visible=!!state
    if(state)this.updateGlider(state)
    this.castPilot(state);this.castWing(state)
  }
  dispose(){
    const items=new Set([this.texture])
    this.root.traverse(m=>{if(m.isMesh){items.add(m.geometry);items.add(m.material)}})
    for(const item of items)item.dispose()
    this.root.removeFromParent()
    this.root.clear()
  }
}

// The same airfoil evaluator supplies the sail vertices and line anchors.
// t runs from left to right, q from the open nose to the trailing edge.
const cells=48,pivot=1.28
function foil(t,q,side,billow=0){
  const u=abs(t), tip=u**2.5
  const chord=2.79-.61*u*u-.94*u**8
  const x=5.12*sin(t*1.12)/sin(1.12)
  const camber=.033+.059*sin(PI*q**.74)+.031*q
  const depth=(.2969*sqrt(q)-.126*q-.3516*q*q+.2843*q**3-.1036*q**4)*.69
  const dy=chord*(camber+side*(depth+.0108*billow*sin(PI*q)**.43))
  const slope=.88*t*abs(t)
  return [x+dy*sin(slope),5.58-2.05*tip+dy*cos(slope),chord*(q-.48)+.54*u*u]
}
const brakeWeight=(t,q)=>smooth((q-.636)/.364)*(.16+.84*sin(abs(t)*2.65)**1.48)
const wingVertex=clip+`
attribute vec2 pull;
attribute float skinSide;
uniform vec2 brakes;
varying vec3 wp,wn;
varying vec2 st;
flat varying float layer;
void main(){
  float b=dot(pull,brakes);
  vec3 p=position+vec3(0.,-.59,-.15)*b;
  vec3 n=normal;n.z+=n.y*b*1.08;
  wp=(modelMatrix*vec4(p,1.)).xyz;
  wn=(vec4(normalMatrix*n,0.)*viewMatrix).xyz;
  st=uv;layer=skinSide;
  gl_Position=nearField(projectionMatrix*modelViewMatrix*vec4(p,1.));
}`
const wingFragment=`
varying vec3 wp,wn;
varying vec2 st;
flat varying float layer;
void main(){
  vec3 V=wp-uCam;float d=length(V);V/=d;
  vec3 N=normalize(wn);if(dot(N,V)>0.)N=-N;
  float t=abs(st.x),q=st.y;
  vec3 ember=vec3(.98,.124,.006),snow=vec3(.86,.858,.803),navy=vec3(.008,.045,.147);
  float sweep=q+.52*t*t-.15*sin(t*4.8);
  vec3 dye=mix(ember,snow,smoothstep(.439,.447,sweep));
  if(sweep>.56&&sweep<.59)dye=ember;
  if(sweep>.66)dye=navy;
  if(sweep>1.16&&t>.68)dye=ember;
  if(t>.9166)dye=navy;
  if(q>.961)dye=navy*.73;
  float rib=abs(fract(st.x*24.+.5)-.5);
  float seam=1.-smoothstep(.007,.053+fwidth(rib)*.36,rib);
  float panel=1.-.075*pow(1.-2.*rib,2.)-.16*seam;
  panel*=.975+.05*h1(floor(t*24.));
  panel*=1.-.09*(1.-smoothstep(.0,.004,abs(q-.79)));
  vec2 weave=fract(st*vec2(790.,420.));
  panel*=1.-.034*step(.91,max(weave.x,weave.y));
  float sun=sunAt(wp)*cloudShadow(wp)*sunK();
  float nl=dot(N,uSun);
  float light=.89*sat(nl)+.64*sat(-nl)+.12;
  // A narrow double-thickness hem borders each inlet.
  if((layer>0. && q<.017)||(layer==-1. && q<.057))panel*=.72;
  if(layer==0.)panel*=.72+.28*smoothstep(.04,.16,q);
  if(layer<0.)light*=.92-.24*seam;
  if(layer==0.)panel*=.35;
  if(layer< -1.5)panel*=.15;
  vec3 c=dye*panel/PI*(skyLight(N,.86)+uSunE*sun*light);
  c+=dye*panel*sun*uSunE*.115*pow(sat(dot(uSun,V)),4.);
  gl_FragColor=vec4(fog(c,wp,V,d),min(d,60000.));
}`
function buildWing(ctx,rig,brakes){
  const b=new Batch(ctx),pull=[],skin=[]
  const knots=[.009,.014,.026,.049,.077,.115,.167,.235,.31,.405,.51,.61,.697,.768,.832,.89,.937,.977,1]
  function patch(side,n,m,fn){
    const uv=[]
    for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){
      const [t,q,s,bulge]=fn(i/n,j/m,i,j)
      const w=brakeWeight(t,q)
      const blend=smooth(.5+2.7*t)
      pull.push(w*(1-blend),w*blend);skin.push(side)
      uv.push([t,q,foil(t,q,s,bulge)])
    }
    const at=(u,v)=>uv[Math.round(v*m)*(n+1)+Math.round(u*n)]
    b.grid(white,n,m,(u,v)=>at(u,v)[2],false,(u,v)=>at(u,v).slice(0,2))
  }
  for(const s of sides){
    const q=s>0?knots:knots.slice(3)
    patch(s,5*cells,q.length-1,(u,v,i,j)=>[2*u-1,q[j],s,max(0,sin((i%5)*PI/5))**.68])
  }
  // Internal ribs and a recessed, shaded baffle. Inlets between the two
  // exposed lips remain open when viewed from the front or from below.
  for(let i=0;i<=cells;i++){
    const t=i*2/cells-1
    patch(0,knots.length-1,1,(u,v,j)=>[t,v?knots[j]:max(.049,knots[j]),v*2-1,0])
  }
  patch(-2,cells,1,(u,v)=>[u*2-1,.137,v*2-1,0])
  const m=b.mesh(rig,ctx.shader(wingVertex,wingFragment,{brakes}))
  m.geometry.setAttribute('pull',new ctx.T.Float32BufferAttribute(pull,2))
  m.geometry.setAttribute('skinSide',new ctx.T.Float32BufferAttribute(skin,1))
  m.frustumCulled=false
}

const lineVertex=clip+`
attribute vec3 endpoint;
attribute vec4 wire;
uniform float bufferHeight;
varying vec3 wp,tint;
varying float coverage;
void main(){
  vec4 a=modelViewMatrix*vec4(position,1.);
  vec4 b=modelViewMatrix*vec4(endpoint,1.);
  vec2 direction=b.xy*a.z-a.xy*b.z;
  vec2 n=normalize(vec2(-direction.y,direction.x)+vec2(.0000001));
  float pixel=max(.00001,-2.*a.z/(projectionMatrix[1][1]*bufferHeight));
  float r=abs(wire.w);
  coverage=clamp(r/(pixel*.57),.63,1.);
  a.xy+=sign(wire.w)*n*max(r,pixel*.57);
  wp=(modelMatrix*vec4(position,1.)).xyz;
  tint=wire.rgb;
  gl_Position=nearField(projectionMatrix*a);
}`
const lineFragment=`
varying vec3 wp,tint;
varying float coverage;
void main(){
  if(ign()>coverage)discard;
  vec3 V=wp-uCam;float d=length(V);V/=d;
  vec3 c=tint*(skyLight(vec3(0.,.5,.866),.91)+uSunE*sunAt(wp)*sunK()*cloudShadow(wp)*.34)/PI;
  gl_FragColor=vec4(fog(c,wp,V,d),min(d,60000.));
}`
function cords(ctx,parent){
  const {T}=ctx,ends=[],wire=[],idx=[],points=[]
  const connect=(a,b,tint,r=.0012)=>{
    const i=ends.length/3
    for(const s of [-1,1]){
      points.push(...a,...b);ends.push(...b,...a)
      wire.push(...tint,r*s,...tint,-r*s)
    }
    idx.push(i,i+1,i+2,i+1,i+3,i+2)
    return i
  }
  function finish(){
    const g=new T.BufferGeometry(),height={value:900}
    const pos=new T.Float32BufferAttribute(points,3),end=new T.Float32BufferAttribute(ends,3)
    g.setAttribute('position',pos);g.setAttribute('endpoint',end)
    g.setAttribute('wire',new T.Float32BufferAttribute(wire,4));g.setIndex(idx)
    const m=new T.Mesh(g,ctx.shader(lineVertex,lineFragment,{bufferHeight:height}))
    const rect=new T.Vector4()
    m.onBeforeRender=r=>{
      if(r.getCurrentViewport)height.value=r.getCurrentViewport(rect).w
    }
    m.frustumCulled=false;parent.add(m)
    return (i,a,b)=>{
      for(let j=i;j<=i+2;j+=2){
        pos.setXYZ(j,...a);end.setXYZ(j,...b)
        pos.setXYZ(j+1,...b);end.setXYZ(j+1,...a)
      }
      pos.needsUpdate=end.needsUpdate=true
    }
  }
  return {connect,finish}
}

function suspension(ctx,rig){
  const ropes=cords(ctx,rig),b=new Batch(ctx),moving=[],anchors=[]
  const colors=[[.51,.045,.014],[.047,.091,.122],[.078,.071,.058],[.83,.412,.018]]
  for(const s of sides){
    const foot=[s*.265,-.153,-.095],start=b.p.length/3
    b.tube(chrome,range(16,u=>add(foot,[0,.058*sin(u*TAU),.036*cos(u*TAU)])),.006)
    for(let row=0;row<4;row++){
      const q=[.11,.346,.659,1][row],color=colors[row]
      const riser=[s*.381,.693,-.312+row*.108]
      if(row<3){
        b.rod(row===0?red:trim,foot,riser,.014,7)
        b.rod(chrome,add(riser,[0,-.061,0]),riser,.018)
        b.rod(black,mix(foot,riser,.16),mix(foot,riser,.27),.02)
      }
      for(let group=0;group<3;group++){
        const middle=foil(s*(group*8+4)/24,q,-1)
        const branch=mix(riser,middle,.42)
        const index=ropes.connect(riser,branch,color,.00165)
        if(row===3)moving.push({index,s,branch})
        for(let j=0;j<2;j++){
          const fork=mix(branch,foil(s*(group*8+4*j+2)/24,q,-1),.47)
          ropes.connect(branch,fork,color)
          for(const k of [1,3]){
            const t=s*(group*8+4*j+k)/24,tip=foil(t,q,-1)
            const index=ropes.connect(fork,tip,color,.00095)
            if(row===3)moving.push({index,s,fork,tip,t,w:brakeWeight(t,q)})
          }
        }
      }
    }
    anchors.push({foot,start,stop:b.p.length/3})
  }
  // The straps swing at the upper links, their lower rings stay on the
  // harness, and the control cascade terminates at the moving glove.
  const straps=b.mesh(rig),pos=straps.geometry.attributes.position
  const rest=pos.array.slice(),shift=new ctx.T.Vector3()
  pos.setUsage(ctx.T.DynamicDrawUsage);straps.frustumCulled=false
  const set=ropes.finish()
  return (s,hand,left,right,inverse)=>{
    const {foot,start,stop}=anchors[s<0?0:1]
    shift.fromArray(foot).applyQuaternion(inverse)
    for(let i=start;i<stop;i++){
      const j=3*i,w=clamp((.642-rest[j+1])/.742)
      pos.setXYZ(i,rest[j]+w*(shift.x-foot[0]),rest[j+1]+w*(shift.y-foot[1]),rest[j+2]+w*(shift.z-foot[2]))
    }
    pos.needsUpdate=true
    for(const m of moving)if(m.s===s){
      if(m.branch)set(m.index,hand,m.branch)
      else {
        const w=m.w*lerp(left,right,smooth(.5+2.7*m.t))
        set(m.index,m.fork,add(m.tip,[0,-.59*w,-.15*w]))
      }
    }
  }
}

const propFragment=`
varying vec3 wp;
varying vec2 st;
uniform float revs,phase;
void main(){
  vec2 p=st*2.-1.;float r=length(p);
  float sweep=pow(.5+.5*cos(2.*(atan(p.y,p.x)-phase-.17*r)),5.);
  float alpha=mix(.22,.058,r)+sweep*(1.-revs)*.47;
  alpha+=.082*smoothstep(.86,.95,r);
  if(r>1.||ign()>alpha)discard;
  vec3 V=wp-uCam;float d=length(V);V/=d;
  vec3 a=mix(vec3(.026,.028,.03),vec3(.92,.44,.036),smoothstep(.88,.9,r));
  vec3 c=a*(skyLight(vec3(0.,0.,1.),1.)+uSunE*sunAt(wp)*sunK()*cloudShadow(wp)*.34)/PI;
  gl_FragColor=vec4(fog(c,wp,V,d),min(d,60000.));
}`
function motor(ctx,parent){
  const b=new Batch(ctx),net=cords(ctx,parent)
  const cy=1.109,cz=.518,rad=.714
  const rim=(a,r=rad,z=cz)=>[sin(a)*r,cy+cos(a)*r,z]
  const circle=(r,z,n=64)=>range(n,t=>rim(TAU*t,r,z))
  for(const z of [.437,.583]){
    b.tube(trim,circle(rad,z),.014,8)
    b.tube(steel,circle(rad+.007,z),.009,6)
    for(const s of sides)b.tube(orange,range(14,u=>rim(s*(.29+u*.88),rad,z)),.016,7)
  }
  for(let i=0;i<12;i++){
    const a=TAU*i/12
    b.rod(steel,rim(a,rad,.435),rim(a,rad,.584),.009)
    if(i%2===0){
      b.rod(trim,rim(a,.163,.325),rim(a,rad,.431),.015)
      b.rod(steel,rim(a,.252,.342),rim(a,.638,.415),.009)
    }
  }
  // The safety net sits forward of the blade plane.
  for(let i=0;i<48;i++){
    const a=TAU*i/48
    for(const s of sides)net.connect(rim(a,.179,.376),rim(a+s*.49,rad,.433),[.034,.036,.034],.0011)
  }
  for(const r of [.235,.424,.566])b.tube(black,circle(r,.375+.058*r/rad),.0025,4)
  net.finish()
  b.box(trim,[0,1.121,.235],[.38,.648,.20],.076)
  b.box(steel,[0,1.129,.34],[.234,.324,.174],.046)
  b.rod(trim,[0,cy,.31],[0,cy,.445],.178,20)
  b.rod(chrome,[0,cy,.442],[0,cy,.46],.123,20)
  b.rod(black,[0,cy,.453],[0,cy,.533],.097,20)
  for(const s of sides){
    b.tube(steel,[[s*.212,.719,.177],[s*.213,.79,.271],[s*.215,1.42,.277],[s*.145,1.502,.172]],.018)
    b.tube(black,[[s*.106,.963,.385],[s*.251,1.024,.345],[s*.269,1.215,.31],[s*.145,1.284,.297]],.028)
    for(let i=0;i<7;i++)
      b.box(steel,[s*.151,1.208+i*.018,.347],[.123,.012,.135],.003)
  }
  b.rod(steel,[-.295,.859,.36],[.289,.859,.36],.067,14)
  b.rod(black,[.282,.859,.36],[.355,.814,.376],.031)
  b.tube(chrome,[[-.156,1.179,.349],[-.275,1.147,.351],[-.304,1.014,.367],[-.223,.856,.369]],.032)
  b.box(rgb(.57,.532,.366,4),[0,.652,.26],[.365,.29,.198],.065)
  b.box(black,[0,.582,.274],[.37,.042,.203],.019)
  b.rod(trim,[.086,.778,.283],[.086,.827,.283],.052)
  b.mesh(parent)
  const blades=new Batch(ctx)
  for(const s of sides){
    const blade=(u,v)=>{
      const r=.047+.623*v,w=.047*(.42+.68*sin(PI*v)**.57)
      return [s*(.074*v*v+w*cos(TAU*u)),s*r,cz+.013*sin(TAU*u)+.033*(1-v)*cos(TAU*u)]
    }
    for(const [a,d,m] of [[0,.852,trim],[.852,.902,white],[.902,1,orange]])
      blades.grid(m,10,a===0?10:3,(u,v)=>blade(u,lerp(a,d,v)),true)
  }
  const rotor=blades.mesh(parent);rotor.position.y=cy
  // Spinner is visible in both speed ranges.
  const hub=new Batch(ctx)
  hub.rod(steel,[0,cy,.502],[0,cy,.572],.071,16)
  hub.ball(trim,[0,cy,.565],[.066,.066,.032])
  for(let i=0;i<6;i++)hub.rod(chrome,rim(i*PI/3,.048,.571),rim(i*PI/3,.048,.593),.007,6)
  hub.mesh(parent)
  const disc=new Batch(ctx),revs={value:0},phase={value:0}
  disc.grid(black,1,1,(u,v)=>[(u-.5)*1.34,cy+(v-.5)*1.34,cz])
  const blur=disc.mesh(parent,ctx.shader(vertex,propFragment,{revs,phase}))
  return (angle,power)=>{
    rotor.rotation.z=phase.value=angle;revs.value=power
    blur.visible=power>.22;rotor.visible=!blur.visible
  }
}

function pilotBody(ctx,parent){
  const b=new Batch(ctx)
  const jacket=rgb(.064,.132,.215,11)
  const body=[
    [.804,.157,.121,.023],[.923,.188,.139,.02],[1.025,.16,.126,.026],
    [1.057,.184,.151,.02],[1.099,.174,.145,.012],[1.127,.188,.139,.014],
    [1.263,.204,.147,0],[1.359,.223,.139,-.004],[1.41,.212,.126,-.007],
    [1.463,.13,.105,-.011],[1.49,.085,.081,-.019],[1.496,.001,.001,-.019]]
  b.grid(jacket,22,body.length-1,(u,v,i,j)=>{
    const [y,rx,rz,z]=body[j]
    return [rx*sin(TAU*u),y,z+rz*cos(TAU*u)]
  },true)
  b.tube(black,body.slice(2).map(([y,rx,rz,z])=>[0,y,z-rz]),.006)
  b.box(cloth,[0,.852,.075],[.438,.176,.386],.076)
  const seat=new Batch(ctx)
  seat.box(trim,[0,0,-.116],[.453,.084,.456],.039)
  for(const s of sides)seat.rod(trim,[s*.18,.006,-.318],[s*.264,.296,-.117],.017)
  const pan=seat.mesh(parent)
  pan.position.set(0,.811,.014)
  b.box(trim,[0,1.133,.163],[.439,.671,.16],.075)
  b.box(black,[0,1.061,-.013],[.418,.093,.299],.043)
  b.box(steel,[0,1.063,-.168],[.082,.052,.014],.006)
  for(const s of sides){
    const strap=[[s*.164,.866,-.166],[s*.142,1.174,-.134],[s*.122,1.34,-.132],
      [s*.136,1.449,-.078],[s*.143,1.463,.044],[s*.141,1.408,.152]]
    b.tube(black,strap,.041,10)
    b.tube(cloth,strap.map(a=>add(a,[s*.023,0,-.013])),.024)
    b.tube(steel,strap.slice(0,4).map(a=>add(a,[s*.022,0,-.036])),.0015,4)
    b.box(steel,[s*.139,1.205,-.175],[.069,.088,.022],.008)
    b.box(black,[s*.139,1.204,-.191],[.045,.061,.018],.006)
    b.rod(trim,[s*.264,1.107,-.104],[s*.216,1.173,.206],.017)
    b.rod(chrome,[s*.183,.867,.123],[s*.275,1.122,-.083],.017)
    b.box(orange,[s*.225,.913,.011],[.055,.122,.163],.026)
  }
  b.rod(trim,[-.144,1.286,-.164],[.144,1.286,-.164],.02)
  b.box(black,[.037,1.286,-.186],[.062,.037,.019],.005)
  b.mesh(parent)
  const head=new Batch(ctx)
  head.rod(cloth,[0,1.423,-.014],[0,1.554,-.04],.093,13)
  head.rod(orange,[0,1.425,-.014],[0,1.482,-.02],.113,16)
  head.ball(trim,[0,1.6,-.035],[.123,.14,.128],18,12)
  head.ball(white,[0,1.663,-.03],[.144,.151,.162],22,14)
  head.ball(visor,[0,1.634,-.123],[.137,.105,.115],22,13)
  head.tube(black,range(20,u=>[.145*cos(PI*u),1.688+.038*sin(PI*u),-.046-.163*sin(PI*u)]),.009)
  head.tube(white,range(20,u=>[.125*cos(PI*u),1.572-.036*sin(PI*u),-.081-.13*sin(PI*u)]),.016)
  for(const s of sides){
    head.rod(trim,[s*.116,1.604,-.013],[s*.153,1.604,-.013],.068,16)
    head.rod(orange,[s*.154,1.604,-.013],[s*.164,1.604,-.013],.05,16)
    head.tube(black,range(12,t=>[s*.094,1.668+.113*sin(t*PI),.085-.214*t]),.009)
  }
  head.tube(black,[[-.152,1.594,-.025],[-.172,1.534,-.158],[-.069,1.531,-.228]],.005)
  head.ball(black,[-.065,1.53,-.228],[.029,.014,.017])
  return {helmet:head.mesh(parent),pan}
}

function limbs(ctx,parent,s){
  const {T}=ctx,up=new T.Vector3(0,1,0),axis=new T.Vector3()
  function segment(r0,r1,color,band){
    const b=new Batch(ctx)
    const keys=[[0,.71],[.075,.96],[.245,1.04],[.43,.963],[.49,1.033],[.535,.964],[.76,1.014],[.89,.978],[.957,1.02],[1,.81]]
    b.grid(color,12,keys.length-1,(u,v,i,j)=>{
      const [y,k]=keys[j],r=lerp(r0,r1,y)*k
      return [r*cos(TAU*u),y,r*sin(TAU*u)]
    },true)
    if(band)b.rod(band,[0,.734,0],[0,.801,0],lerp(r0,r1,.77)*1.04,12,false)
    const m=b.mesh(parent)
    return (a,b)=>{
      axis.fromArray(sub(b,a));m.position.fromArray(a)
      m.scale.y=axis.length();m.quaternion.setFromUnitVectors(up,axis.normalize())
    }
  }
  const sleeve=segment(.094,.068,orange,white),arm=segment(.078,.049,orange,trim)
  const thigh=segment(.114,.087,cloth),shin=segment(.088,.064,cloth,black)
  const ball=(color,r)=>{
    const b=new Batch(ctx);b.ball(color,O,r,12,8);return b.mesh(parent)
  }
  const shoulder=ball(orange,[.092,.096,.102]),elbow=ball(orange,[.072,.074,.074])
  const knee=ball(cloth,[.093,.097,.097]),pad=ball(trim,[.088,.087,.033])
  const boots=new Batch(ctx)
  boots.box(trim,[0,-.016,-.046],[.139,.137,.262],.052)
  boots.box(black,[0,-.077,-.051],[.146,.045,.276],.019)
  boots.box(cloth,[0,.058,.006],[.141,.135,.141],.033)
  boots.box(black,[0,.105,.008],[.148,.035,.149],.015)
  for(let i=0;i<3;i++)boots.rod(steel,[-.043,.056+i*.018,-.081+i*.007],[.043,.056+i*.018,-.081+i*.007],.004,5)
  const boot=boots.mesh(parent)
  const gloves=new Batch(ctx)
  gloves.ball(black,O,[.049,.083,.061])
  gloves.ball(trim,[-s*.043,-.004,-.027],[.026,.046,.026])
  for(let i=0;i<4;i++)gloves.ball(cloth,[-s*.013,.045-.024*i,-.041],[.043,.016,.026],9,5)
  gloves.rod(trim,[0,-.048,0],[0,-.093,0],.059,10)
  gloves.rod(orange,[0,-.066,0],[0,-.079,0],.061,10)
  gloves.tube(red,[[0,-.073,-.032],[s*.061,.024,-.062],[0,.11,0],[-s*.048,.02,.048],[0,-.068,.022]],.009)
  const glove=gloves.mesh(parent)
  return (airborne,run,brake)=>{
    const hand=[s*(.396+.043*brake),1.79-.498*brake,-.358-.059*brake]
    const a=[s*.215,1.387,-.006],dir=unit(sub(hand,a))
    const bend=unit(cross(dir,cross([s*.72,-1,.29],dir)))
    const e=add(mix(a,hand,.51),scale(bend,sqrt(max(.002,.332**2-.25*Math.hypot(...sub(hand,a))**2))))
    shoulder.position.fromArray(a);elbow.position.fromArray(e);sleeve(a,e);arm(e,hand)
    glove.position.fromArray(hand);glove.rotation.z=-s*.18
    const hip=[s*.112,.912,0],step=s*sin(run),lift=run===0?0:max(0,s*cos(run))
    const foot=airborne?[s*.173,.586,-.728]:[s*.135,.099+.225*lift,-.247*step+.125*lift]
    const v=unit(sub(foot,hip)),normal=unit(cross(v,X))
    const k=add(mix(hip,foot,.5),scale(normal,-sqrt(max(.001,.423**2-.25*Math.hypot(...sub(foot,hip))**2))))
    thigh(hip,k);shin(k,foot)
    knee.position.fromArray(k);pad.position.fromArray(add(k,[0,.018,-.069]))
    boot.position.fromArray(foot);boot.rotation.x=airborne ? .29:-lift*.59
    return add(hand,[s*.11*sin(.18),.11*cos(.18),0])
  }
}

function buildGlider(ctx,root){
  const {T}=ctx,rig=new T.Group(),brakes={value:new T.Vector2()}
  root.add(rig);rig.position.y=pivot
  buildWing(ctx,rig,brakes)
  // pilot, harness and motor hang as one pendulum from the same point
  const swing=new T.Group(),body=new T.Group();root.add(swing);swing.position.y=pivot;swing.add(body);body.position.y=-pivot
  const lines=suspension(ctx,rig),power=motor(ctx,body)
  const {helmet,pan}=pilotBody(ctx,body),limb=sides.map(s=>limbs(ctx,body,s))
  const inverse=new T.Quaternion(),point=new T.Vector3()
  return state=>{
    const {x,y,z,yaw=0,bank=0,pitch=0,throttle=0,prop=0,run=0,airborne=false,brakeL=0,brakeR=0,firstPerson=false,bodyBank=0,bodyPitch=0}=state
    root.position.set(x,y,z);root.rotation.y=yaw
    swing.rotation.set(bodyPitch,0,-bodyBank,'ZXY')
    rig.rotation.set(pitch,0,-bank,'ZXY')
    ctx.insideView.value=+firstPerson
    helmet.visible=!firstPerson
    pan.scale.z=airborne?1:.4
    power(prop,throttle)
    brakes.value.set(brakeL,brakeR)
    inverse.copy(rig.quaternion).invert().multiply(swing.quaternion)
    for(let i=0;i<2;i++){
      const brake=i?brakeR:brakeL
      const hand=limb[i](airborne,run,brake)
      point.fromArray(hand).sub(rig.position).applyQuaternion(inverse)
      lines(sides[i],point.toArray(),brakeL,brakeR,inverse)
    }
  }
}
