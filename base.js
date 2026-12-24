const rockShadowGLSL='';
// GLSL shared by the passes. World axes: x east, y up, z south. Units: metres.
export const common=/*glsl*/`
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D; precision highp sampler2DArray;
#define PI 3.14159265
uniform sampler2D tSky,tNoise; uniform sampler3D tVol;
uniform vec3 uCam,uSun,uSunE,uSkyE; uniform float uTime,uHaze,uOver;
uniform vec4 uLayer;   // cloud base, top, coverage, density
uniform vec2 uWind;    // accumulated drift, m
float sat(float x){return clamp(x,0.,1.);}
vec2 skyUV(vec3 d){float e=asin(clamp(d.y,-1.,1.))/(PI*.5);return vec2(atan(d.z,d.x)/(2.*PI)+.5,.5+.5*sign(e)*sqrt(abs(e)));}
vec3 sky(vec3 d){return textureLod(tSky,skyUV(d),0.).rgb;}
vec3 airlight(vec3 d){d.y=max(d.y,.012);vec3 c=sky(normalize(d));return mix(c,vec3(.95,.985,1.03)*(dot(c,vec3(.3,.5,.2))*.35+uSunE.g*.062),uOver);}
// height-dependent haze along a ray; returns transmittance
vec3 hazeT(float y0,float y1,float d){float H=1500.,a=exp(-max(y0,0.)/H),b=exp(-max(y1,0.)/H),k=abs(y1-y0)<1.?a:H*(a-b)/(y1-y0);
  return exp(-d*k*uHaze*vec3(.62,.86,1.25));}
float cover(vec2 p){p+=uWind;float n=textureLod(tNoise,p/21000.,0.).r*.62+textureLod(tNoise,p/6100.+.37,0.).r*.38;
  return smoothstep(1.-uLayer.z,1.-uLayer.z+.34,n*1.25-.1+uLayer.z*.12);}
float cloudShadow(vec3 p){float h=mix(uLayer.x,uLayer.y,.4);if(p.y>uLayer.y)return 1.;vec2 q=p.xz+uSun.xz/uSun.y*max(h-p.y,0.);
  return exp(-cover(q)*uLayer.w*min(uLayer.y-max(p.y,uLayer.x),700.)*.35);}
`;
export const fsVert=/*glsl*/`varying vec2 vUv;void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,1.,1.);}`;

// Rayleigh + Mie + ozone single scattering with an isotropic multi-scatter term, baked once (the sun is fixed)
export const skyBake=/*glsl*/`
precision highp float;varying vec2 vUv;uniform vec3 uSun;uniform float uI;
#define PI 3.14159265
const float R=6371e3,A=6471e3;const vec3 bR=vec3(5.8,13.5,33.1)*1e-6,bO=vec3(.65,1.88,.085)*1e-6;const float bM=3.2e-6;
float ex(vec3 o,vec3 d,float r){float b=dot(o,d),c=dot(o,o)-r*r,h=b*b-c;return h<0.?-1.:-b+sqrt(h);}
vec3 dens(float h){return vec3(exp(-h/8000.),exp(-h/1300.),max(0.,1.-abs(h-25000.)/15000.));}
vec3 T(vec3 o){float L=ex(o,uSun,A),s=L/16.;vec3 t=vec3(0);for(int i=0;i<16;i++)t+=dens(length(o+uSun*(float(i)+.5)*s)-R)*s;return exp(-(bR*t.x+bM*1.1*t.y+bO*t.z));}
void main(){
  float a=(vUv.x-.5)*2.*PI,e=(vUv.y-.5)*2.;e=max(sign(e)*e*e*PI*.5,.0005);
  vec3 d=vec3(cos(a)*cos(e),sin(e),sin(a)*cos(e)),o=vec3(0,R+300.,0);
  float L=ex(o,d,A),mu=dot(d,uSun),g=.78,t=0.;vec3 od=vec3(0),S=vec3(0);
  float pR=3./(16.*PI)*(1.+mu*mu),pM=(1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*mu,1.5));
  for(int i=0;i<48;i++){float t1=L*pow((float(i)+1.)/48.,2.),s=t1-t;vec3 p=o+d*(t+s*.5);t=t1;float h=length(p)-R;vec3 n=dens(h);od+=n*s*.5;
    vec3 tr=exp(-(bR*od.x+bM*1.1*od.y+bO*od.z)),ts=T(p);od+=n*s*.5;
    S+=s*tr*(ts*(bR*n.x*pR+bM*n.y*pM)+(bR*n.x+bM*n.y)*.028*mix(vec3(1.),ts,.5));}
  gl_FragColor=vec4(S*uI,1.);}`;

export const normalBake=/*glsl*/`
precision highp float;precision highp sampler2D;varying vec2 vUv;uniform sampler2D tH,tO;uniform float uCell;
void main(){ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(tH,0)-1;
  #define H(x,y) texelFetch(tH,clamp(p+ivec2(x,y),ivec2(0),m),0).r
  float dx=(H(1,0)-H(-1,0))*2.+H(1,1)-H(-1,1)+H(1,-1)-H(-1,-1),dz=(H(0,1)-H(0,-1))*2.+H(1,1)-H(1,-1)+H(-1,1)-H(-1,-1);
  vec3 n=normalize(vec3(-dx,8.*uCell,-dz));gl_FragColor=vec4(n*.5+.5,texture(tO,vUv).r);}`;

export const skyFrag=common+/*glsl*/`
varying vec3 vDir;uniform float uCirrus;
void main(){vec3 d=normalize(vDir);vec3 c=mix(sky(d),airlight(d),uOver*.8);
  float mu=dot(d,uSun);
  if(d.y>.01&&uCirrus>0.){float t=(9000.-uCam.y)/(d.y+.03);vec2 p=(uCam.xz+d.xz*t+uWind*2.);mat2 r=mat2(.8,.6,-.6,.8);vec2 q=r*p;
    vec2 w=(texture(tNoise,q/52000.).rg-.5)*.16;
    float f=texture(tNoise,q*vec2(1.,.22)/30000.+w).r*.55+texture(tNoise,q*vec2(1.,.16)/8200.+w*2.).r*.3+texture(tNoise,q*vec2(1.,.3)/2300.).r*.15;
    float a=smoothstep(.75-uCirrus*.5,1.02-uCirrus*.3,f+.12)*smoothstep(.01,.2,d.y)*.42;
    c=mix(c,uSunE*(.075+.10*pow(sat(mu),6.)+.5*pow(sat(mu),90.))+uSkyE*.12,a);}
  c+=uSunE*(smoothstep(.99996,.999985,mu)*220.+pow(sat(mu),1800.)*2.5)*pow(1.-uOver,8.);
  gl_FragColor=vec4(c,60000.);}`;
export const skyVert=/*glsl*/`varying vec3 vDir;uniform mat4 uInvVP;uniform vec3 uCam;void main(){vec4 p=uInvVP*vec4(position.xy,1.,1.);vDir=p.xyz/p.w-uCam;gl_Position=vec4(position.xy,.99999,1.);}`;

export const terrainVert=/*glsl*/`
precision highp float;precision highp sampler2D;
attribute vec4 aPatch; // x,z origin, size, unused
uniform sampler2D tHin,tHmid,tHout,tNoise;uniform vec3 uCam;uniform float uAgl;varying vec3 vP;
float bil(sampler2D t,vec2 p,float half_){vec2 s=vec2(textureSize(t,0)),q=(p/half_+1.)*.5*s-.5;vec2 f=fract(q);ivec2 i=ivec2(floor(q)),m=ivec2(s)-1;
  #define F(a,b) texelFetch(t,clamp(i+ivec2(a,b),ivec2(0),m),0).r
  return mix(mix(F(0,0),F(1,0),f.x),mix(F(0,1),F(1,1),f.x),f.y);}
void main(){float cell=aPatch.z/64.;vec2 g=position.xz*64.,p=aPatch.xy+g*cell;
  float d=length(vec3(p-uCam.xz,uAgl)),k=smoothstep(.75,.98,d/(aPatch.z*6.));
  p-=mod(g,2.)*cell*k;
  float m=max(abs(p.x),abs(p.y)),w=1.-smoothstep(5900.,6350.,m),y=0.;
  if(w>0.)y+=w*bil(tHin,p,6400.);
  if(w<1.){float u=1.-smoothstep(24300.,25400.,m),b=0.;if(u>0.)b+=u*bil(tHmid,p,25600.);if(u<1.)b+=(1.-u)*bil(tHout,p,64000.);y+=(1.-w)*b;}
  float rel=smoothstep(520.,160.,d)*smoothstep(.4,3.,y);
  if(rel>0.)y+=rel*((textureLod(tNoise,p/29.,1.).r-.5)*.62+(textureLod(tNoise,p.yx/9.,2.).g-.5)*.22);
  vP=vec3(p.x,y,p.y);vec2 r=p-uCam.xz;vec4 q=vec4(vP,1.);q.y-=dot(r,r)/1.47e7;
  gl_Position=projectionMatrix*viewMatrix*q;}`;

export const terrainFrag=common+rockShadowGLSL+/*glsl*/`
varying vec3 vP;uniform sampler2D tAin,tMin,tNin,tAmid,tMmid,tNmid,tAout,tMout,tNout,tHmid,tHout;uniform sampler2DArray tMatC,tMatN;uniform float uFrameT;
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
// noise lookup without visible repeats: blend two randomly offset copies
const mat2 NR=mat2(.829,.559,-.559,.829);
vec4 N3g(vec2 p,vec2 dx,vec2 dy){p=NR*p;dx=NR*dx;dy=NR*dy;float k=textureLod(tNoise,p*.071+.13,0.).g*9.,i=floor(k),f=k-i;
  vec4 a=textureGrad(tNoise,p+sin(vec2(3.,7.)*i),dx,dy),b=textureGrad(tNoise,p+sin(vec2(3.,7.)*(i+1.)),dx,dy);
  return mix(a,b,smoothstep(.25,.75,f));}
vec2 bump2(vec2 p,float s){return texture(tNoise,p/s).ba-.5;}
// photoscanned material: rgb = colour ratio (1 = mean), returns slope.xy and height in n
vec3 mat(vec2 p,vec2 dx,vec2 dy,float size,float layer,out vec3 n){
  vec2 q=p/size;dx/=size;dy/=size;float k=textureLod(tNoise,q*.043+layer*.21,0.).g*7.,i=floor(k),f=smoothstep(.3,.7,k-i);
  vec2 oa=sin(vec2(3.,7.)*i)*3.,ob=sin(vec2(3.,7.)*(i+1.))*3.;
  vec3 na=textureGrad(tMatN,vec3(q+oa,layer),dx,dy).xyz,nb=textureGrad(tMatN,vec3(q+ob,layer),dx,dy).xyz;
  f=sat((f-.5+(nb.z-na.z)*.5*(1.-abs(f*2.-1.)))*1.6+.5); // stones win over gaps where copies meet
  n=mix(na,nb,f);n.xy=n.xy*2.-1.;n.y=-n.y;
  return pow(mix(textureGrad(tMatC,vec3(q+oa,layer),dx,dy).rgb,textureGrad(tMatC,vec3(q+ob,layer),dx,dy).rgb,f),vec3(2.2))*2.5;}
float hgt(vec2 p){bool md=max(abs(p.x),abs(p.y))<25000.;ivec2 s=ivec2(4096);
  vec2 q=clamp((p/(md?25600.:64000.)+1.)*2048.-.5,vec2(0),vec2(4094)),f=fract(q);ivec2 i=ivec2(q);
  #define HT(o) (md?texelFetch(tHmid,i+o,0).r:texelFetch(tHout,i+o,0).r)
  return mix(mix(HT(ivec2(0)),HT(ivec2(1,0)),f.x),mix(HT(ivec2(0,1)),HT(ivec2(1)),f.x),f.y);}
// weights of the inner and middle maps at p
vec2 rings(vec2 p){float m=max(abs(p.x),abs(p.y));return vec2(1.-smoothstep(5900.,6350.,m),1.-smoothstep(24300.,25400.,m));}
// Erosion channels: in each cell, stripes running down the local slope; blending neighbours makes branching rills.
// returns height (-1..1) and its horizontal gradient
vec2 h2(vec2 p){p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)));return fract(sin(p)*43758.5453);}
vec3 rills(vec2 x,vec2 dn){vec2 n=floor(x),f=x-n,sd=vec2(-dn.y,dn.x)*6.2832;vec3 v=vec3(0);float ws=0.;
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 o=vec2(i,j),d=f-o-h2(n+o)*.6-.2;float w=max(0.,1.-dot(d,d)*.62);w*=w*w;float ph=dot(d,sd)*1.35;v+=vec3(cos(ph),-sin(ph)*sd*1.35)*w;ws+=w;}
  return v/max(ws,1e-3);}
// mirror image: march the reflected ray through the real height field, else sky and cloud
vec3 mirror(vec3 o,vec3 d,float jit){
  float t=5.+jit*1.5,pt=0.;bool hit=false;
  if(d.y<.5)for(int i=0;i<30;i++){vec3 p=o+d*t;if(p.y>1950.||max(abs(p.x),abs(p.z))>63000.)break;if(p.y<hgt(p.xz)){hit=true;break;}pt=t;t*=1.25;}
  if(hit){for(int i=0;i<5;i++){float m=(pt+t)*.5;vec3 p=o+d*m;if(p.y<hgt(p.xz))t=m;else pt=m;}
    vec3 p=o+d*t;vec2 w=rings(p.xz),um=(p.xz/25600.+1.)*.5,uo=(p.xz/64000.+1.)*.5;
    vec3 a=lin(mix(textureLod(tAout,uo,0.).rgb,textureLod(tAmid,um,0.).rgb,w.y)),n=normalize(mix(textureLod(tNout,uo,0.).xyz,textureLod(tNmid,um,0.).xyz,w.y)*2.-1.);
    float v=mix(textureLod(tMout,uo,0.).b,textureLod(tMmid,um,0.).b,w.y);
    vec3 T=hazeT(o.y,p.y,t);return a/PI*(uSunE*sat(dot(n,uSun))*v*cloudShadow(p)+uSkyE*.75)*T+airlight(d)*(1.-T);}
  vec3 c=mix(airlight(d),sky(d),smoothstep(.0,.12,d.y));
  if(d.y>.02&&uLayer.x>o.y){float k=cover(o.xz+d.xz/d.y*(mix(uLayer.x,uLayer.y,.2)-o.y))*smoothstep(.02,.12,d.y);c=mix(c,uSunE*.085+uSkyE*.10,sat(k*1.3)*.85);}
  return c;}
// distance to the nearest polygon edge of a Voronoi pattern: refrozen crack network
float cracks(vec2 x){vec2 n=floor(x),f=x-n,mg,mr;float md=8.;
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=vec2(i,j),r=g+h2(n+g)-f;float d=dot(r,r);if(d<md){md=d;mr=r;mg=g;}}
  md=8.;for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=mg+vec2(i,j),r=g+h2(n+g)-f;if(dot(mr-r,mr-r)>1e-5)md=min(md,dot(.5*(mr+r),normalize(r-mr)));}
  return md;}
void main(){
  vec2 p=vP.xz;vec3 V=vP-uCam;float dist=length(V);V/=dist;vec3 dX=dFdx(vP),dY=dFdy(vP);
  vec2 ui=(p/6400.+1.)*.5,um=(p/25600.+1.)*.5,uo=(p/64000.+1.)*.5,w=rings(p);
  #define RING(a,b,c,sw) mix(mix(texture(c,uo).sw,texture(b,um).sw,w.y),texture(a,ui).sw,w.x)
  vec3 alb=lin(RING(tAin,tAmid,tAout,rgb)),M=RING(tMin,tMmid,tMout,rgb);vec4 Nt=RING(tNin,tNmid,tNout,xyzw);
  vec3 broad=lin(mix(textureLod(tAout,uo,3.5).rgb,textureLod(tAmid,um,5.).rgb,w.y));
  float ao=Nt.w;vec3 N=normalize(Nt.xyz*2.-1.);
  vec4 n4=texture(tNoise,p/790.);float steep=1.-N.y,near=exp(-dist/1400.),jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFrameT*.618);
  // steep faces: project the detail from the side so it does not stretch (gradients taken before the switch, so no seams)
  bool side=steep+(jit-.5)*.10>.32,xs=abs(N.x)+(jit-.5)*.15>abs(N.z);
  vec3 tU=side&&xs?vec3(0,0,1):vec3(1,0,0),tV=side?vec3(0,-1,0):vec3(0,0,1);
  vec2 dp=vec2(dot(vP,tU),dot(vP,tV)),gx=vec2(dot(dX,tU),dot(dX,tV)),gy=vec2(dot(dY,tU),dot(dY,tV));
  vec4 n1=vec4(.5),n2=n1,n3=n1;
  if(dist<24000.)n1=N3g(dp/173.,gx/173.,gy/173.);if(dist<9000.)n2=N3g(dp/23.,gx/23.,gy/23.);if(dist<1500.)n3=N3g(dp/3.7,gx/3.7,gy/3.7);
  // open water and ice; edges broken up below image resolution
  float br=(n1.r-.5)*.5+(n2.r-.5)*.4*near;
  float flat_=smoothstep(.0008,.0002,steep)*step(vP.y,1.);
  float water=smoothstep(.42,.58,M.r+br*(1.-abs(M.r*2.-1.)*.75));
  float ice=smoothstep(.38,.62,M.g+br*(1.-abs(M.g*2.-1.)*.7))*(1.-water);
  float land=(1.-ice)*(1.-water),gloss=0.,rough=.04,cav=1.,trans=0.;vec3 nd=N,a=alb;
  if(land>.01){
    vec3 det=vec3(1.),n,c;vec2 g=vec2(0);
    float cliff=smoothstep(.16,.34,steep+(n1.g-.5)*.12+(n2.g-.5)*.06),scree=smoothstep(.40,.60,n1.g*.55+n4.r*.45+steep*.5);
    // 90 m scan carries the mid distance, stones and gravel take over close by
    float f4=smoothstep(9000.,2500.,dist)*(1.-cliff)*(.35+.65*smoothstep(.45,.65,n4.g*.6+n1.r*.4));
    if(f4>.01){c=mat(dp,gx,gy,97.,4.,n);det*=mix(vec3(1.),c,f4*.42);g+=n.xy*f4*.30;}
    // real reflectance contrast of the satellite image, brought out where detail textures cannot reach
    vec3 cr=clamp(alb/max(broad,vec3(.012)),vec3(.45),vec3(2.2));float far=smoothstep(300.,2500.,dist);a*=mix(vec3(1.),pow(cr,vec3(.6)),far);
    float al=dot(a,vec3(.3,.5,.2));a=max(mix(vec3(al),a,1.-.12*far),vec3(.004));
    // rills and scree chutes down every slope, at three sizes, each fading before it gets smaller than a pixel
    float sl=length(N.xz);if(sl>.05){vec2 dn=N.xz/sl;float px=max(length(dFdx(p)),length(dFdy(p))),st=smoothstep(.06,.30,sl)*(1.-.35*cliff),e=0.;vec2 eg=vec2(0);
      vec2 wv=(n4.ba-.5)*260.+(n1.ba-.5)*50.;vec3 q;float k;
      k=smoothstep(70.,22.,px);if(k>.01){q=rills((p+wv)/210.,dn);e+=q.x*k*.5;eg+=q.yz*k*.060;}
      k=smoothstep(26.,8.,px);if(k>.01){q=rills((p+wv*.5)/74.+7.,normalize(dn+eg*.8));e+=q.x*k*.32;eg+=q.yz*k*.052;}
      k=smoothstep(9.,2.5,px)*smoothstep(60.,250.,dist);if(k>.01){q=rills((p+wv*.2)/25.+3.,normalize(dn+eg*.8));e+=q.x*k*.2;eg+=q.yz*k*.045;}
      nd-=vec3(eg.x,0.,eg.y)*st*land*(.55+.9*n4.r);det*=1.+e*st*.30;cav*=1.-st*.22*smoothstep(.1,-.7,e);}
    float fm=smoothstep(5000.,1200.,dist)*(1.-cliff*.8);
    if(fm>.01){c=mat(dp+31.,gx,gy,19.,scree>.5?0.:1.,n);det*=mix(vec3(1.),c,fm*.42);g+=n.xy*fm*.34;}
    float fn=smoothstep(420.,60.,dist);
    if(fn>.01){vec3 c1,n1_;c=mat(dp,gx,gy,2.6,0.,n);if(scree<.98){c1=mat(dp,gx,gy,3.4,1.,n1_);float k=sat((scree-.5+(n.z-n1_.z)*.35)*3.+.5);c=mix(c1,c,k);n=mix(n1_,n,k);}
      float q=fn*(1.-cliff*.6);det*=mix(vec3(1.),c*1.28,q*.8);g+=n.xy*q*.6;cav=mix(1.,.86+.34*n.z,q);}
    if(cliff>.01){float fc=smoothstep(16000.,5000.,dist)*cliff;if(fc>.01){c=mat(dp,gx,gy,52.,2.,n);det*=mix(vec3(1.),c,fc*.8);g+=n.xy*fc*1.1;}
      fc=smoothstep(1800.,350.,dist)*cliff;if(fc>.01){c=mat(dp+7.,gx,gy,8.5,2.,n);det*=mix(vec3(1.),c,fc*.85);g+=n.xy*fc*1.2;cav*=mix(1.,.5+.7*n.z,fc);}}
    float strata=(texture(tNoise,vec2(vP.y/46.+n4.r*.8,.3)).r-.5)*smoothstep(.12,.4,steep);
    float grit=(n1.r-.5)*.22*exp(-dist/12000.)+(n2.r-.5)*.30*exp(-dist/4000.);
    vec3 la=mix(a,vec3(dot(a,vec3(.3,.5,.2))),(.34+.22*n4.g)*(1.-far))*clamp(det,vec3(.38),vec3(2.2))*1.12*max(.35,1.+grit+strata*.7);
    // lichen darkens stable ground, damp hollows near the shore are darker
    la*=mix(1.,.72,smoothstep(.62,.8,n2.g)*smoothstep(3000.,300.,dist)*(1.-cliff));la*=mix(.62,1.,smoothstep(.2,2.6,vP.y+n2.r));
    a=mix(a,la,land);vec2 gn=((n1.ba-.5)*.5*exp(-dist/9000.)+(n2.ba-.5)*.6*exp(-dist/2500.))*(.4+smoothstep(.02,.3,steep));
    nd+=(tU*(g.x+gn.x)+tV*(g.y+gn.y))*land;
  }
  // sea ice: wind crust with melt ponds (darker image areas hold more pond water) and refrozen cracks
  float isle=ice*flat_;
  if(isle>.01){float lum=dot(alb,vec3(.333)),pn=n1.g*.5+texture(tNoise,NR*p/61.+.2).g*.35+n2.g*.15;
    float df=pn-.40+(lum-.26)*1.1,pond=smoothstep(mix(.028,.009,near),mix(-.016,-.004,near),df)*isle*exp(-dist/2600.),deep=smoothstep(.0,-.10,df);
    vec3 sn=vec3(1.),nn=vec3(0,0,.5);float fs=smoothstep(600.,60.,dist);if(fs>.01){sn=mat(p,dX.xz,dY.xz,4.5,3.,nn);sn=mix(vec3(1.),sn,fs);}
    vec3 dn=vec3(0,0,.5);float fd=smoothstep(7000.,1500.,dist);if(fd>.01)mat(p,dX.xz,dY.xz,41.,3.,dn);
    float crust=1.+((n1.r-.5)*.25+(n2.r-.5)*.40+(n3.r-.5)*.25)*near+(n4.r-.5)*.12;
    vec3 ic=mix(alb,vec3(lum),.35)*1.55*crust*sn;
    vec3 pc=mix(vec3(.25,.345,.365),vec3(.075,.170,.205),deep)*(.62+lum*1.5)*(1.+(n3.g-.5)*.25*near);
    nd+=vec3(nn.x*.55*fs+dn.x*.5*fd+(n2.b-.5)*.25*near,0.,nn.y*.55*fs+dn.y*.5*fd+(n2.a-.5)*.25*near)*isle*(1.-pond);
    float rim=smoothstep(.055,.0,df)*(1.-pond);ic=mix(ic,ic*vec3(.80,.93,.97),rim*.8);
    if(dist<2600.){vec2 wp=(p+(n1.ba-.5)*46.)/64.;float px=fwidth(p.x)+fwidth(p.y),e=cracks(wp)*64.,fw=smoothstep(2600.,900.,dist);
      float cr=smoothstep(.34+px*.6,.10,e)*fw*min(1.,.5/max(px,.5)),lip=smoothstep(1.7,.45,e)*(1.-cr)*fw*near;
      ic=mix(ic*(1.+lip*.16),vec3(.10,.20,.235),cr*.8);pc=mix(pc,pc*.55,cr*.7);cav*=1.-cr*.35;}
    a=mix(a,mix(ic,pc,pond),isle);trans=isle*(1.-pond);gloss=max(gloss,pond*.92);rough=.010;
    vec2 rp=bump2(p+uTime*.35,5.3)*.02*near+bump2(p-uTime*.22,1.7)*.02*exp(-dist/90.);nd+=vec3(rp.x,0.,rp.y)*pond;}
  float snow=ice*(1.-flat_);
  if(snow>.01){vec3 n,c=vec3(1.);float fs=smoothstep(500.,60.,dist);if(fs>.01){c=mat(dp,gx,gy,4.5,3.,n);c=mix(vec3(1.),c,fs);nd+=(tU*n.x+tV*n.y)*.5*fs*snow;}
    float fd=smoothstep(9000.,2000.,dist);if(fd>.01){mat(dp,gx,gy,57.,3.,n);nd+=(tU*n.x+tV*n.y)*.55*fd*snow;}
    a*=mix(vec3(1.),c*(1.12+(n2.r-.5)*.15*near),snow);trans=max(trans,snow);}
  // open water: wind ripples in patches
  if(water>.01){vec2 dr=vec2(uTime*.9,uTime*.5);float calm=exp(-dist/2200.),gust=.35+1.1*smoothstep(.35,.7,texture(tNoise,(p+uWind*.5)/930.).r);
    vec2 r=(bump2(p+dr,37.)*.045+bump2(NR*p-dr*1.3,11.)*.065*calm+bump2(p.yx+dr*1.7,2.9)*.085*exp(-dist/500.)+bump2(NR*p.yx-dr*1.1,.9)*.08*exp(-dist/110.))*gust;
    nd=mix(nd,vec3(r.x,1.,r.y),water);a=mix(a,alb*.72,water);gloss=mix(gloss,1.,water);rough=mix(rough,.012+.05*(1.-calm),water);cav=mix(cav,1.,water);}
  nd=normalize(nd);
  float rs=dist<400.?rockShadow(vP+N*.06):1.,sh=M.b*cloudShadow(vP)*rs,nl=sat(dot(nd,uSun));
  // the terrain shadow is baked; the lit side of small bumps still needs the large-scale normal
  nl*=smoothstep(-.05,.08,dot(N,uSun));
  nl=mix(nl,sat((dot(nd,uSun)+.12)/1.12),land*.5); // gravel scatters light into its own small shadows
  nl=mix(nl,sat((dot(nd,uSun)+.25)/1.25)*.92,trans*.5); // light diffuses through snow and ice
  vec3 sE=mix(uSkyE,vec3(dot(uSkyE,vec3(.3,.5,.2))),.38);sE=mix(sE,vec3(.94,.98,1.04)*uSunE.g*.27,uOver);
  vec3 skyA=(sE*(ao*ao)*(.62+.38*nd.y)+uSunE*.018*(1.-N.y)+uSkyE*.06)*cav*mix(.8,1.,rs)*(1.+.3*land);
  vec3 c=a/PI*(uSunE*nl*sh*mix(1.,cav,.35)+skyA);
  if(trans>.01&&dist<120.){vec2 s=floor(p*38.);vec2 h=h2(s);vec3 q=normalize(nd+vec3(h.x-.5,0.,h.y-.5)*.9);c+=uSunE*sh*step(.985,h.x)*pow(sat(dot(reflect(V,q),uSun)),60.)*.5*trans*smoothstep(120.,15.,dist);}
  if(land>.01&&dist<3000.){vec3 H=normalize(uSun-V);c+=uSunE*sh*nl*land*pow(sat(dot(nd,H)),18.)*.012;}
  if(gloss>.01){float cf=1.-sat(dot(-V,nd)),f=.02+.98*pow(cf,5.);
    // distant ripples are smaller than a pixel: bend the mirror ray by their average slope instead
    vec3 R=reflect(V,normalize(mix(nd,vec3(0,1,0),.35)));R.y=max(abs(R.y),.004);
    vec3 m=f*gloss>.035?mirror(vP+vec3(0,.4,0),R,jit):airlight(R);
    vec3 R2=reflect(V,nd);float s=pow(sat(dot(R2,uSun)),1./rough);
    c=mix(c,c*(1.-f)+m*f+uSunE*s*sh*f*.7/rough*.12,gloss);}
  vec3 T=hazeT(uCam.y,vP.y,dist);
  T*=1.-smoothstep(57000.,63500.,max(abs(p.x),abs(p.y))); // data ends at 64 km: dissolve into haze
  gl_FragColor=vec4(c*T+airlight(V)*(1.-T),min(dist,60000.));}`;

export const cloudFrag=common+/*glsl*/`
varying vec3 vDir;uniform sampler2D tScene;uniform vec2 uRes;uniform float uFrame,uSteps;
float dens(vec3 p,bool fine){float h=(p.y-uLayer.x)/(uLayer.y-uLayer.x);if(h<0.||h>1.)return 0.;
  float c=cover(p.xz);if(c<.01)return 0.;
  vec3 q=p+vec3(uWind.x,0.,uWind.y);float s=clamp((uLayer.y-uLayer.x)*2.6,700.,2400.);
  float prof=smoothstep(0.,.12,h)*smoothstep(1.,.25,h/max(.25,c));
  float b=textureLod(tVol,q/s,0.).r,d=c*prof*1.35-(1.-b)*.95;
  if(d<=0.)return 0.;
  if(fine)d-=(1.-textureLod(tVol,q/s*5.3+uTime*.002,0.).g)*.28*(1.-d);
  return sat(d*2.6)*uLayer.w;}
float hg(float m,float g){return(1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*m,1.5));}
void main(){
  vec3 d=normalize(vDir);float D=texelFetch(tScene,min(ivec2(gl_FragCoord.xy)*2,textureSize(tScene,0)-1),0).a;if(D>59000.)D=1e6;
  float t0=(uLayer.x-uCam.y)/d.y,t1=(uLayer.y-uCam.y)/d.y;
  if(abs(d.y)<1e-4){bool in_=uCam.y>uLayer.x&&uCam.y<uLayer.y;t0=in_?0.:1e7;t1=1e6;}
  float a=max(min(t0,t1),0.),b=min(min(max(t0,t1),D),38000.);
  if(uLayer.z<.02||a>=b){gl_FragColor=vec4(0,0,0,1);return;}
  float mu=dot(d,uSun),ph=mix(hg(mu,.72),hg(mu,-.15),.45)+.03;
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFrame*.618);
  float thick=uLayer.y-uLayer.x,T=1.,tw=0.,wd=0.;vec3 S=vec3(0);
  float t=a,st=max((b-a)/(uSteps*1.5),thick/(uSteps*.7));t+=st*j;
  for(int i=0;i<128;i++){if(t>b||T<.015)break;vec3 p=uCam+d*t;float n=dens(p,t<9000.);
    if(n>0.){float od=0.,ls=thick*.05;vec3 q=p;for(int k=0;k<4;k++){q+=uSun*ls;od+=dens(q,false)*ls;ls*=1.95;}
      float h=sat((p.y-uLayer.x)/thick);
      float beer=exp(-od)+.35*exp(-od*.22)+.10*exp(-od*.06);
      vec3 L=uSunE*ph*beer*1.9*(1.-.45*exp(-n*140.))+mix(uSkyE/PI*(.42+.5*h),vec3(.95,.98,1.02)*uSunE.g*(.068+.05*h),uOver);
      float e=exp(-n*st);S+=T*(1.-e)*L;wd+=t*T*(1.-e);tw+=T*(1.-e);T*=e;}
    t+=st*(n>0.?1.:1.6)*(1.+t/14000.);}
  if(tw>0.){float m=wd/tw;vec3 h=hazeT(uCam.y,uCam.y+d.y*m,m);S=S*h+airlight(d)*(1.-h)*(1.-T);}
  float far=smoothstep(38000.,24000.,a);gl_FragColor=vec4(S*far,mix(1.,T,far));}`;

// scene + clouds + sun shafts, still at internal resolution; alpha stays distance
export const compFrag=/*glsl*/`
precision highp float;varying vec2 vUv;uniform sampler2D tScene,tCloud;uniform vec2 uCr;uniform vec4 uSunS;uniform vec3 uSunE;uniform float uFrame;
void main(){vec4 s=texture2D(tScene,vUv);vec2 e=.75/uCr;
  vec4 k=texture2D(tCloud,vUv)*.4+(texture2D(tCloud,vUv+e*vec2(1.,.3))+texture2D(tCloud,vUv+e*vec2(-.3,1.))+texture2D(tCloud,vUv+e*vec2(-1.,-.3))+texture2D(tCloud,vUv+e*vec2(.3,-1.)))*.15;
  vec3 c=s.rgb*k.a+k.rgb;
  if(uSunS.z>0.){float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFrame*.618),v=0.;vec2 d=(uSunS.xy-vUv)*min(1.,.55/max(length(uSunS.xy-vUv),1e-3));
    for(int i=0;i<14;i++){vec2 q=vUv+d*(float(i)+j)/14.;if(q.x<0.||q.y<0.||q.x>1.||q.y>1.){v+=.5;continue;}v+=step(59000.,texture2D(tScene,q).a)*texture2D(tCloud,q).a;}
    v/=14.;vec2 a=(vUv-uSunS.xy)*vec2(uSunS.w,1.);float g=exp(-dot(a,a)*3.2);c+=uSunE*v*v*g*.028*uSunS.z;}
  gl_FragColor=vec4(c,s.a);}`;

// temporal anti-aliasing and upscaling from internal to screen resolution
export const taaFrag=/*glsl*/`
precision highp float;varying vec2 vUv;uniform sampler2D tCur,tHist;uniform vec2 uJit;uniform mat4 uInvVP,uPrevVP;uniform vec3 uCam;uniform float uReset;
vec3 enc(vec3 c){c=max(c,0.)/(1.+max(c.r,max(c.g,c.b)));return vec3(dot(c,vec3(.25,.5,.25)),c.r*.5-c.b*.5,-.25*c.r+.5*c.g-.25*c.b);}
vec3 dec(vec3 y){float t=y.x-y.z;vec3 c=clamp(vec3(t+y.y,y.x+y.z,t-y.y),0.,.9995);return c/(1.-max(c.r,max(c.g,c.b)));}
vec3 hist(vec2 uv){vec2 s=vec2(textureSize(tHist,0)),p=uv*s,c=floor(p-.5)+.5,f=p-c,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2;
  vec2 a=(c-1.)/s,b=(c+w2/w)/s,d=(c+2.)/s;vec3 r=texture2D(tHist,vec2(b.x,a.y)).rgb*(w.x*w0.y)+texture2D(tHist,vec2(a.x,b.y)).rgb*(w0.x*w.y)+texture2D(tHist,b).rgb*(w.x*w.y)+texture2D(tHist,vec2(d.x,b.y)).rgb*(w3.x*w.y)+texture2D(tHist,vec2(b.x,d.y)).rgb*(w.x*w3.y);
  return max(r/(w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y),0.);}
void main(){ivec2 sz=textureSize(tCur,0);vec2 pos=vUv*vec2(sz);ivec2 c=ivec2(floor(pos));
  vec3 sum=vec3(0),m1=vec3(0),m2=vec3(0);float ws=0.,wm=0.,D=6e4;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ivec2 q=clamp(c+ivec2(x,y),ivec2(0),sz-1);vec4 s=texelFetch(tCur,q,0);vec3 k=enc(s.rgb);vec2 o=vec2(c+ivec2(x,y))+.5-uJit-pos;
    float w=exp(-2.6*dot(o,o));sum+=k*w;ws+=w;wm=max(wm,w);m1+=k;m2+=k*k;D=min(D,s.a);}
  sum/=ws;m1/=9.;vec3 sd=sqrt(max(m2/9.-m1*m1,0.));
  vec4 f=uInvVP*vec4(vUv*2.-1.,1.,1.);vec3 dir=normalize(f.xyz/f.w-uCam);vec4 pp=uPrevVP*vec4(uCam+dir*D,1.);vec2 pv=pp.xy/pp.w*.5+.5;
  float out_=step(.001,uReset)+step(pp.w,0.)+step(pv.x,0.)+step(1.,pv.x)+step(pv.y,0.)+step(1.,pv.y);
  vec3 h=enc(hist(pv)),lo=m1-sd*1.35,hi=m1+sd*1.35;lo=min(lo,sum);hi=max(hi,sum);
  vec3 ctr=(lo+hi)*.5,ex=(hi-lo)*.5+1e-4,v=(h-ctr)/ex;float mx=max(abs(v.x),max(abs(v.y),abs(v.z)));if(mx>1.)h=ctr+(h-ctr)/mx;
  float a=mix(.035,.13,wm);if(out_>0.)a=1.;
  gl_FragColor=vec4(dec(mix(h,sum,a)),1.);}`;
export const downFrag=/*glsl*/`precision highp float;varying vec2 vUv;uniform sampler2D tA;uniform vec2 uE;
void main(){vec3 c=texture2D(tA,vUv).rgb*4.;for(int i=0;i<4;i++){vec2 o=vec2(i<2?-1.:1.,i==0||i==2?-1.:1.);c+=texture2D(tA,vUv+uE*o).rgb;}gl_FragColor=vec4(min(c/8.,vec3(400.)),1.);}`;
export const upFrag=/*glsl*/`precision highp float;varying vec2 vUv;uniform sampler2D tA,tB;uniform vec2 uE;
void main(){vec3 c=vec3(0);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)c+=texture2D(tA,vUv+uE*vec2(x,y)).rgb*float((2-abs(x))*(2-abs(y)));gl_FragColor=vec4(texture2D(tB,vUv).rgb+c/16.*.85,1.);}`;
// eye adaptation: one pixel holding the current exposure
export const expFrag=/*glsl*/`precision highp float;uniform sampler2D tA,tP;uniform float uK;
void main(){float l=0.,w=0.;for(int y=0;y<8;y++)for(int x=0;x<12;x++){vec2 u=(vec2(x,y)+.5)/vec2(12.,8.);float k=1.2-length(u-.5);vec3 c=texture2D(tA,u).rgb;l+=k*log(dot(c,vec3(.25,.6,.15))+.02);w+=k;}
  float a=exp(l/w),e=clamp(.45*pow(.50/a,.35),.27,.60);gl_FragColor=vec4(mix(texture2D(tP,vec2(.5)).r,e,uK),a,0.,1.);}`;
export const finalFrag=/*glsl*/`
precision highp float;varying vec2 vUv;uniform sampler2D tHist,tBloom,tExp;uniform float uTime,uGray;
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){vec2 e=1./vec2(textureSize(tHist,0));float ev=texture2D(tExp,vec2(.5)).r;
  #define S(o) aces(texture2D(tHist,vUv+o*e).rgb*ev)
  vec3 hc=mix(texture2D(tHist,vUv).rgb,texture2D(tBloom,vUv).rgb/3.7,.07)*ev,c=aces(hc);
  vec3 a=S(vec2(0,1)),b=S(vec2(0,-1)),d=S(vec2(1,0)),f=S(vec2(-1,0)),mn=min(min(a,b),min(d,f)),mxx=max(max(a,b),max(d,f));
  c=clamp(c+(c-(a+b+d+f)*.25)*.55,mn*.92,mxx*1.06);                    // contrast-limited sharpening
  c=pow(max(c,0.),vec3(1./2.2));
  float l=dot(c,vec3(.3,.55,.15));c=mix(vec3(l),c,1.10-.12*uGray);         // grade: slightly richer colour, soft contrast,
  c=mix(c,c*c*(3.-2.*c),.12);c*=mix(vec3(.97,.995,1.03),vec3(1.02,1.,.975),smoothstep(.15,.75,l)); // cool shadows, warm light
  vec2 q=vUv-.5;c*=1.-dot(q,q)*.34;
  float n=fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.,vec2(12.9898,78.233)))*43758.5453);
  gl_FragColor=vec4(c+(n-.5)*.014,1.);}`;

export const snowVert=/*glsl*/`uniform vec3 uCam,uDrift;uniform float uPx;varying float vA;
void main(){vec3 b=vec3(50.,36.,50.),p=mod(position*b+uDrift*(.8+.4*fract(position.x*91.7))-uCam,b)-b*.5;
  p.x+=sin(uDrift.y*.6+position.z*60.)*.4;vec4 v=viewMatrix*vec4(p+uCam,1.);gl_Position=projectionMatrix*v;gl_Position.z=0.; // never clipped by the terrain near plane
  float d=max(-v.z,.1);gl_PointSize=clamp(uPx*.05/d,2.,16.);vA=smoothstep(25.,8.,d)*smoothstep(.4,1.5,d);}`;
export const snowFrag=/*glsl*/`precision highp float;varying float vA;uniform float uA;
void main(){float r=length(gl_PointCoord-.5);gl_FragColor=vec4(vec3(.93,.95,.97),smoothstep(.5,.1,r)*vA*uA*.95);}`;
