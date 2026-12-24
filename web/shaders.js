import {common as base} from './base.js';
import {tileGLSL,shadowGLSL} from './tiles.js';
import {LOW,Q} from './device.js';
export {fsVert,skyBake,skyFrag,skyVert,cloudFrag,downFrag,upFrag} from './base.js';
import {taaFrag as taa_} from './base.js';
// what lies in the box of the moving car or paramotor is looked up where that vehicle was in the last frame
export const taaFrag=taa_.replace('uniform float uReset;','uniform float uReset;uniform mat4 uObjInv,uObjPrev;uniform vec3 uBoxA,uBoxB;')
 .replace('vec4 pp=uPrevVP*vec4(uCam+dir*D,1.);','vec3 P=uCam+dir*D,L=(uObjInv*vec4(P,1.)).xyz;if(D<60.&&all(greaterThan(L,uBoxA))&&all(lessThan(L,uBoxB)))P=(uObjPrev*vec4(L,1.)).xyz;vec4 pp=uPrevVP*vec4(P,1.);');
import {expFrag as exp0,finalFrag as fin0,compFrag as comp0} from './base.js';
const must=(s,a,b)=>{if(!s.includes(a))throw Error('shader text changed: '+a);return s.replace(a,b);};
export const expFrag=must(exp0,'clamp(.45*pow(.50/a,.35),.27,.60)','clamp(.31*pow(.50/a,.42),.17,.95)');
// contact shadows from the distance buffer
export const compFrag=must(must(comp0,'uniform float uFrame;','uniform float uFrame;uniform mat4 uInvVP;uniform vec3 uCam;uniform float uK;\nvec3 at(vec2 u){float d=texture2D(tScene,u).a;vec4 q=uInvVP*vec4(u*2.-1.,1.,1.);return normalize(q.xyz/q.w-uCam)*d;}'),'vec3 c=s.rgb*k.a+k.rgb;',`
  if(${LOW?'false':'s.a<450.'}){vec2 px=1./vec2(textureSize(tScene,0));vec3 P=at(vUv),a1=at(vUv+vec2(px.x,0))-P,a2=P-at(vUv-vec2(px.x,0)),b1=at(vUv+vec2(0,px.y))-P,b2=P-at(vUv-vec2(0,px.y));
    vec3 n=normalize(cross(dot(a1,a1)<dot(a2,a2)?a1:a2,dot(b1,b1)<dot(b2,b2)?b1:b2));if(dot(n,P)>0.)n=-n;float R=clamp(s.a*.05,.5,2.2),r=min(uK*R/s.a,.12),h=6.2832*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFrame*.618),o=0.;
    for(int i=0;i<12;i++){float t=(float(i)+.5)/12.,g=h+float(i)*2.39996;vec2 q=vUv+vec2(cos(g)*px.x/px.y,sin(g))*r*sqrt(t);if(q.x<0.||q.y<0.||q.x>1.||q.y>1.)continue;vec3 v=at(q)-P;float l=length(v)+1e-4;o+=max(0.,dot(n,v)/l-.12-s.a*.0006)*smoothstep(R*1.6,R*.4,l);}
    s.rgb*=1.-min(.72,o/12.*1.7)*smoothstep(450.,200.,s.a);}
  vec3 c=s.rgb*k.a+k.rgb;`);
export const finalFrag=must(fin0,'1.10-.12*uGray','1.20-.12*uGray');
export const common=base;
const kit=common+tileGLSL+shadowGLSL+/*glsl*/`
uniform sampler2DArray tMatC,tMatN;uniform float uFrameT;
#define PHOTO_E ((uSunE*.66+uSkyE)*.45/PI)       // turns the aerial photo (lit by the same sun) into radiance
float ign(){return fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFrameT*.618);}
vec2 h2(vec2 p){p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)));return fract(sin(p)*43758.5453);}
float h1(float n){return fract(sin(n*91.3458)*47453.5453);}
float lum(vec3 c){return dot(c,vec3(.3,.55,.15));}
// scanned material: colour ratio (1 = mean); n = slope.xy and height; two offset copies hide the repeat
vec3 mat(vec2 p,vec2 dx,vec2 dy,float size,float layer,bool free,out vec3 n){vec2 q=p/size;dx/=size;dy/=size;
  if(!free){n=textureGrad(tMatN,vec3(q,layer),dx,dy).xyz;n.xy=n.xy*2.-1.;n.y=-n.y;return pow(textureGrad(tMatC,vec3(q,layer),dx,dy).rgb,vec3(2.2))*2.5;}
  float k=textureLod(tNoise,q*.043+layer*.21,0.).g*7.,i=floor(k),f=smoothstep(.3,.7,k-i);vec2 oa=sin(vec2(3.,7.)*i)*3.,ob=sin(vec2(3.,7.)*(i+1.))*3.;
  vec3 na=textureGrad(tMatN,vec3(q+oa,layer),dx,dy).xyz,nb=textureGrad(tMatN,vec3(q+ob,layer),dx,dy).xyz;f=sat((f-.5+(nb.z-na.z)*.5*(1.-abs(f*2.-1.)))*1.6+.5);
  n=mix(na,nb,f);n.xy=n.xy*2.-1.;n.y=-n.y;return pow(mix(textureGrad(tMatC,vec3(q+oa,layer),dx,dy).rgb,textureGrad(tMatC,vec3(q+ob,layer),dx,dy).rgb,f),vec3(2.2))*2.5;}
// the photo already holds real shadows: darken only where it is still bright, and lift them when the sky is grey
vec3 relight(vec3 ph,float sun){ph=max(mix(vec3(lum(ph)),ph,1.18),.002);float q=smoothstep(.012,.075,lum(ph)),grey=uOver;vec3 lit=ph*mix(1.7,1.,q)*mix(1.,mix(1.,.24,q),1.-sun);
  vec3 dull=ph*mix(3.2,1.,q);return mix(lit*PHOTO_E,dull*vec3(.95,.985,1.03)*uSunE.g*.62/PI,grey);}
vec3 skyLight(vec3 n,float ao){vec3 e=mix(uSkyE,vec3(dot(uSkyE,vec3(.3,.5,.2))),.25);e=mix(e,vec3(.94,.98,1.04)*uSunE.g*.62,uOver);
  return e*ao*(.55+.45*n.y)+uSunE*(1.-uOver)*.11*vec3(1.,.93,.8)*(1.-n.y*.6)*ao;}                 // sky plus light bounced off sunny ground
float sunK(){return 1.-uOver;}
vec3 fog(vec3 c,vec3 p,vec3 V,float d){vec3 t=hazeT(uCam.y,p.y,d);return c*t+airlight(V)*(1.-t);}
`;
export const kitGLSL=kit;

export const terrainVert=fade=>/*glsl*/`
precision highp float;precision highp int;precision highp sampler2D;attribute vec4 aPatch;uniform vec3 uCam;uniform float uAgl;varying vec3 vP;varying float vC;
${tileGLSL}
${fade}
void main(){float cell=aPatch.z/64.;vec2 g=position.xz*64.,p=aPatch.xy+g*cell;float d=length(vec3(p-uCam.xz,uAgl)),k=smoothstep(.75,.98,d/(aPatch.z*${Q.split*2}.));
  p-=mod(g,2.)*cell*k;int l=hLevel(int(log2(cell/.5)+.5),p);float y=hAt(l,p);
  // canopy: rises as the individual trees fade out
  float up=treeFade(d);up=mix(1.,up,step(d,30000.));vC=0.;
  if(up>.01){int c=cAt(l,p);if(c!=5&&c!=9&&c!=4){float o=hA(l,p).a*63.75;vC=up*smoothstep(1.5,4.,o);y+=up*max(o-1.,0.);}}
  vP=vec3(p.x,y,p.y);vec2 r=p-uCam.xz;vec4 q=vec4(vP,1.);q.y-=dot(r,r)/1.47e7;gl_Position=projectionMatrix*viewMatrix*q;}`;

export const terrainFrag=fade=>kit+fade+/*glsl*/`
varying vec3 vP;varying float vC;
vec2 bump2(vec2 p,float s){return texture(tNoise,p/s).ba-.5;}
vec4 march(vec3 o,vec3 d,float jit){float t=1.5+jit,pt=0.;bool hit=false;                                    // mirror ray against ground, houses and trees
  #define SURF(p,T) (hOf(hB(l=hLevel(clamp(int(log2(T/90.)),0,8),p),ivec2(floor(p/hCell(l)+.5))))+hA(l,p).a*63.75)
  int l;if(d.y<.7)for(int i=0;i<${Q.march};i++){vec3 p=o+d*t;if(p.y>470.||t>9000.)break;if(p.y<SURF(p.xz,t)){hit=true;break;}pt=t;t*=${LOW?'1.42':'1.17'};t+=.4;}
  if(!hit)return vec4(0,0,0,-1.);for(int i=0;i<5;i++){float m=(pt+t)*.5;vec3 p=o+d*m;if(p.y<SURF(p.xz,m))t=m;else pt=m;}return vec4(o+d*t,t);}
void main(){vec2 p=vP.xz;vec3 V=vP-uCam;float dist=length(V);V/=dist;vec2 dx=dFdx(p),dy=dFdy(p);float jit=ign();
  float px=max(length(dx),length(dy));int l=hLevel(clamp(int(floor(log2(max(px,.01)/.55)+jit*.8)),0,8),p);
  vec4 A=hA(l,p);vec3 N;N.xz=(A.xy*255.-128.)/127.;N.y=sqrt(max(1.-dot(N.xz,N.xz),.02));float ao=A.z,obj=A.w*63.75;
  float c=hCell(l);vec2 jj=(h2(gl_FragCoord.xy+uFrameT*17.)-.5)*min(c,1.);int cls=cAt(l,p+jj);
  vec3 ph=photo(p,dx,dy,jit);float s=sunAt(vP)*cloudShadow(vP)*sunK();
  vec3 col;bool wet=cls==4;
  if(!wet){
    // under trees and beside walls the photo shows crowns and roofs, not the ground: use a plain material there
    float hid=(cls==5||cls==9?0.:smoothstep(1.2,2.6,obj))*(1.-treeFade(dist))*(1.-vC);
    vec3 bc=cls==0?vec3(.085,.125,.036):cls==2?vec3(.13,.105,.062):cls==3?vec3(.070,.056,.034):cls==6?vec3(.24,.21,.165):cls==7?vec3(.185,.17,.15):cls==8?vec3(.15,.13,.115):vec3(.115,.115,.118);
    float ly=cls==0?0.:cls==2?2.:cls==3?3.:cls==6?4.:cls==7?5.:cls==8?9.:1.,sz=cls==0?1.9:cls==1||cls==5||cls==9?2.6:cls==7?2.1:cls==3?2.2:1.8,near=smoothstep(120.,12.,dist);
    vec3 nd=N,det=vec3(1.);float cav=1.;
    if(near>.01&&vC<.5){vec3 n;det=mat(p,dx,dy,sz,ly,cls!=7,n);cav=mix(1.,.72+.45*n.z,near);det=mix(vec3(1.),clamp(det,.25,2.6),near*(cls==1||cls==5||cls==9?.38:.85));nd=normalize(N+vec3(n.x,0.,n.y)*near*(cls==1?.35:.7));
      vec3 n2;float mid=smoothstep(400.,60.,dist);det*=mix(vec3(1.),clamp(mat(p+7.,dx,dy,sz*5.3,ly,true,n2),.5,1.7),.35*mid);}
    float steep=smoothstep(.62,1.1,length(N.xz)/N.y)*(1.-vC);
    if(steep>.01){vec3 n,T=normalize(vec3(-N.z,0.,N.x)+1e-5);vec2 q=vec2(dot(vP,T),-vP.y);bool green=cls==0||cls==3;vec3 w=mat(q,dFdx(q),dFdy(q),green?2.2:3.,green?3.:8.,green,n);
      vec3 wc=green?mix(vec3(.085,.10,.04),vec3(.17,.15,.10),smoothstep(.4,.6,texture(tNoise,p/7.).r)):vec3(.27,.225,.165)*(.75+.5*texture(tNoise,q/11.).r);
      hid=max(hid,steep);bc=mix(bc,wc,steep);det=mix(det,clamp(w,.3,2.),steep);nd=normalize(mix(nd,N+(T*n.x-vec3(0,1,0)*n.y)*.6,steep));cav=mix(cav,.75+.35*n.z,steep);}
    float gr=(texture(tNoise,p/19.).r-.5)*.5+(texture(tNoise,p/4.1).g-.5)*.4;if(cls==0||cls==2||cls==3)det*=1.+gr*smoothstep(900.,80.,dist)*.7;
    float nl=sat(dot(nd,uSun)),nb=max(sat(dot(N,uSun)),.12);float rel=mix(1.,clamp(nl/nb,.25,1.8),s);
    if(cls==0||cls==2||cls==3)ph=mix(ph,bc*lum(ph)/lum(bc),.65*(1.-smoothstep(.012,.075,lum(ph))));  // shaded grass is green, not photo-blue
    vec3 a=relight(ph,s)*det*rel*cav;                                         // photo route
    float leaf=(cls==5?0.:smoothstep(2.,5.,obj))*(1.-s)*sunK();vec2 fp=p+vec2(sin(uTime*.7+p.y*.3),cos(uTime*.6+p.x*.3))*.06;
    float fl=smoothstep(.60,.72,texture(tNoise,fp/11.).r*.45+texture(tNoise,fp.yx/4.3).g*.55)*leaf;                     // sun flecks through the leaves
    vec3 b=bc*det/PI*(uSunE*nl*max(s,fl*.8)+uSunE*leaf*.035*vec3(.8,1.,.5)+skyLight(nd,mix(.42,1.,ao))*cav);                      // material route
    col=mix(a,b,hid);
    if(vC>.01){vec3 gn=normalize(cross(dFdy(vP),dFdx(vP)));gn*=sign(gn.y);float sh=mix(1.,.45+.9*sat(dot(gn,uSun)),.6*vC*sunK());col*=sh;}
    col*=mix(1.,.55+.45*ao,(1.-hid)*smoothstep(60.,8.,dist)*.6);
  }else{
    float calm=exp(-dist/900.),gust=.45+1.1*smoothstep(.35,.7,texture(tNoise,(p+uWind*.4)/310.).r);vec2 dr=vec2(uTime*.35,uTime*.5);
    vec2 r=(bump2(p+dr,23.)*.022+bump2(mat2(.8,.6,-.6,.8)*p-dr*1.3,7.)*.034*calm+bump2(p.yx+dr*1.7,2.1)*.05*exp(-dist/220.)+bump2(p-dr*2.,.7)*.045*exp(-dist/50.))*gust;
    vec3 n=normalize(vec3(r.x,1.,r.y)),R=reflect(V,normalize(vec3(r.x*.75,1.,r.y*.75)));R.y=max(abs(R.y),.004);float f=.02+.98*pow(1.-sat(dot(-V,n)),5.);
    vec3 body=mix(vec3(.020,.030,.013),min(ph,vec3(.05)),.35)*(uSunE*.62*s+uSkyE)*.55/PI*2.2;
    vec4 h=f>.03?march(vP+vec3(0,.15,0),R,jit):vec4(0,0,0,-1.);vec3 m;
    if(h.w>0.){m=photo(h.xz,vec2(h.w*.004+.2,0),vec2(0,h.w*.004+.2),jit)*PHOTO_E*.62;vec3 t=hazeT(vP.y,h.y,h.w);m=m*t+airlight(R)*(1.-t);}
    else{m=mix(airlight(R),sky(R),smoothstep(0.,.12,R.y));if(R.y>.02&&uLayer.x>vP.y){float k=cover(p+R.xz/R.y*(mix(uLayer.x,uLayer.y,.2)-vP.y))*smoothstep(.02,.12,R.y);m=mix(m,uSunE*.085+uSkyE*.10,sat(k*1.3)*.85);}}
    float sp=pow(sat(dot(reflect(V,n),uSun)),260.)*(h.w>0.?0.:1.);col=mix(body,m,f)+uSunE*sp*f*26.*s;
  }
  col=fog(col,vP,V,dist);float e=max(abs(p.x),abs(p.y));col=mix(col,airlight(V),smoothstep(33000.,40500.,e));
  gl_FragColor=vec4(col,min(dist,60000.));}`;

export const cityVert=/*glsl*/`
attribute vec2 aXZ;attribute vec2 aYS;attribute vec4 aN;attribute vec4 aUV;attribute vec4 aC;uniform vec3 uCam;uniform vec2 uCtr;
varying vec3 vP;varying vec3 vN;varying vec4 vU;flat varying vec4 vK;flat varying float vSeed;
void main(){vP=vec3(aXZ.x/50.+uCtr.x,aYS.x/50.,aXZ.y/50.+uCtr.y);vN=normalize(aN.xyz);vU=aUV/50.;vK=vec4(aN.w,aC.xyz);vSeed=aYS.y;
  vec2 r=vP.xz-uCam.xz;vec4 q=vec4(vP,1.);q.y-=dot(r,r)/1.47e7;gl_Position=projectionMatrix*viewMatrix*q;}`;

export const cityFrag=kit+/*glsl*/`
varying vec3 vP;varying vec3 vN;varying vec4 vU;flat varying vec4 vK;flat varying float vSeed;
float box(vec2 q,vec2 h,float w){vec2 d=smoothstep(h+w,h-w,abs(q));return d.x*d.y;}
void main(){vec3 V=vP-uCam;float dist=length(V);V/=dist;vec3 N=normalize(vN),nd=N;vec2 dx=dFdx(vP.xz),dy=dFdy(vP.xz);float jit=ign();int kind=int(vK.x+.5),cl=int(vK.y+.5);
  float r1=h1(vSeed*.013),r2=h1(vSeed*.027+3.),r3=h1(vSeed*.041+7.);vec3 col;float sun=sunAt(vP+N*(kind==1||kind==2||kind==4?1.1:.3)+uSun*.5)*cloudShadow(vP)*sunK();
  vec4 A=hA(hLevel(dist<500.?0:1,vP.xz+N.xz*2.),vP.xz+N.xz*2.);float ao=A.z;
  if(kind==0||kind==3||kind==5){                                                   // roofs and decks carry the photo
    vec3 ph=photo(vP.xz,dx,dy,jit),det=vec3(1.);float near=smoothstep(260.,25.,dist),cav=1.;
    if(near>.01&&kind!=5){vec3 n;float slope=1.-N.y;vec2 h=normalize(N.xz+1e-5),t=vec2(-h.y,h.x);
      if(slope>.06){float red=smoothstep(1.08,1.5,ph.r/max(ph.b,.004));vec2 q=vec2(dot(vP.xz,t),-vP.y/max(length(N.xz),.2));det=mat(q,dFdx(q),dFdy(q),cl==3?3.4:2.6,6.,false,n);det=mix(vec3(1.),clamp(det,.3,2.),near*mix(.45,.8,red));
        cav=mix(1.,.7+.45*n.z,near);nd=normalize(N+(vec3(t.x,0,t.y)*n.x+cross(vec3(t.x,0,t.y),N)*n.y)*.55*near);}
      else{det=mat(vP.xz,dx,dy,2.2,4.,true,n);det=mix(vec3(1.),clamp(det,.4,1.8),near*.45);nd=normalize(N+vec3(n.x,0,n.y)*.3*near);}}
    else if(kind==5&&near>.01){vec3 n;det=mix(vec3(1.),mat(vP.xz,dx,dy,2.1,cl==2?5.:1.,cl!=2,n),near*.6);nd=normalize(N+vec3(n.x,0,n.y)*.3*near);}
    float nb=max(sat(dot(N,uSun)),.1);col=relight(ph,max(sun,step(dot(N,uSun),.05)*sunK()))*det*cav*mix(1.,clamp(sat(dot(nd,uSun))/nb,.3,1.7),sunK()*step(.1,nb));
    vec3 H=normalize(uSun-V);col+=uSunE*sun*pow(sat(dot(nd,H)),30.)*.010*sat(dot(N,uSun));
  }else{
    vec3 a;float cav=1.,glz=0.,wsun=sat(dot(N,uSun))*sun,lamp=0.;vec3 T=normalize(vec3(-N.z,0.,N.x)+1e-5);T=-T;  // T: along the wall
    float u=vU.x,v=vU.y,L=vU.z,E=max(vU.w,2.),nF=max(vK.z,1.);if(nF<1.5&&E>5.2&&cl<2)nF=floor(E/3.1);if(cl==2)nF=max(1.,floor(E/8.5));float fw=max(length(vec2(dFdx(u),dFdy(u))),length(vec2(dFdx(v),dFdy(v))))*.7+.004;
    if(kind==2){vec3 ph=photo(vP.xz-N.xz*.35,dx,dy,jit);a=mix(clamp(ph*.9,.03,.4),vec3(.27,.235,.20),.62);}
    else if(kind==4||kind==6){vec3 n;vec2 q=vec2(dot(vP,T),-vP.y);if(kind==6)q=vP.xz;a=vec3(.30,.225,.165)*mat(q,dFdx(q),dFdy(q),3.,8.,false,n);nd=normalize(N+(T*n.x-vec3(0,1,0)*n.y*(kind==4?1.:0.))*.6);cav=(kind==6?.35:1.)*(.75+.35*n.z);}
    else{
      // ---- facade
      vec3 pal[8];pal[0]=vec3(.62,.58,.49);pal[1]=vec3(.60,.47,.27);pal[2]=vec3(.66,.63,.57);pal[3]=vec3(.55,.40,.30);pal[4]=vec3(.56,.55,.52);pal[5]=vec3(.62,.52,.36);pal[6]=vec3(.46,.48,.42);pal[7]=vec3(.52,.36,.26);
      a=pal[int(r1*7.99)]*(.52+.22*r2);vec3 stone=vec3(.34,.255,.175)*(.85+.3*r3);bool church=cl==2,shed=cl==3;if(church)a=mix(stone*1.05,vec3(.47,.42,.34),step(.45,r1));if(shed)a=mix(vec3(.42,.43,.43),vec3(.55,.52,.46),r1)*(.7+.4*r2);
      vec3 n=vec3(0,0,.5);float near=smoothstep(140.,15.,dist);vec2 q=vec2(u,-v);if(near>.01){bool st=church&&r1<.45;vec3 d=mat(q,dFdx(q),dFdy(q),st?3.:2.2,st?8.:7.,!st,n);a*=mix(vec3(1.),clamp(d,.4,1.7),near*(st?.8:.13));nd=normalize(N+(T*n.x-vec3(0,1,0)*n.y)*(st?.4:.14)*near);}
      float grime=texture(tNoise,vec2(u*.11+vSeed*.37,v*.021)).r;a*=.86+.28*grime;a*=mix(.72,1.,smoothstep(0.,1.6,v+grime));
      a=mix(a,stone*.8,smoothstep(.62+fw,.62-fw,v)*step(.3,r2));                          // plinth
      float cor=smoothstep(.36+fw,.36-fw,abs(v-E+.22));if(!shed)a=mix(a,stone*1.15,cor*.7);cav*=1.-.45*smoothstep(1.1,.0,E-.36-v)*step(v,E-.3)*(shed?.3:1.); // cornice and its shade
      float fH=E/nF,bw=church?3.9:shed?5.:2.35+r3*.7,nb=floor(L/bw+.35);
      vec2 cell,h,o;float id=0.;bool win=false,shop=false,door=false,arch=false;
      if(nb>=1.&&L>1.5){bw=L/nb;float fl=floor(v/fH),b=floor(u/bw);cell=vec2(u-(b+.5)*bw,v-(fl+.5)*fH);id=b*7.3+fl*13.7+vSeed*.31;
        if(fl<nF){win=true;h=vec2(min(.56+.1*r2,bw*.3),min(fH*.29,.92));o=vec2(0,.05*fH);
          if(shed){h=vec2(bw*.36,min(.45,fH*.15));o=vec2(0,fH*.22);win=r3>.35;}
          else if(church){h=vec2(min(.85,bw*.24),min(fH*.36,3.4));arch=true;win=fH>3.;}
          else if(fl<.5&&cl==1&&nF>1.5&&E>6.){shop=true;h=vec2(bw*.42,fH*.36);o=vec2(0,-fH*.06);}
          else if(fl<.5&&b==floor(nb*r1)&&r3>.3){door=true;h=vec2(.58,1.08);o=vec2(0,1.1-fH*.5);}}
        else if(abs(u-L*.5)<1.2&&L>5.&&v<E+3.&&L<16.&&!shed){win=true;cell=vec2(u-L*.5,v-E-1.35);h=vec2(.42,.6);o=vec2(0);id=vSeed;}
        if(win){vec2 c=cell-o;float top=arch?h.y-h.x:1e3;if(arch&&c.y>top){vec2 k=vec2(c.x,c.y-top);c=vec2(length(k),0.);h=vec2(h.x,1.);}
          float s_=church?.24:.15;if(!shed&&!shop){float fr=box(c,h+s_,fw)*(1.-box(c,h,fw));a=mix(a,(r2>.45||church)?stone*1.2:vec3(.68,.66,.6),fr*.85);   // surround and sill
              if(!door&&!arch){float sill=box(cell-o+vec2(0,h.y+.12),vec2(h.x+.22,.07),fw);a=mix(a,stone*1.35,sill);cav*=1.-.4*box(cell-o+vec2(0,h.y+.27),vec2(h.x+.2,.09),fw+.05);}
              if(cl==0&&r3>.62&&nF<4.&&!door){float sh=box(vec2(abs(cell.x)-h.x-.33-s_*.4,cell.y-o.y),vec2(.29,h.y),fw);float lou=.72+.28*smoothstep(.2,.8,abs(fract(v*9.)-.5)*2.);a=mix(a,(r1>.5?vec3(.05,.10,.07):vec3(.16,.085,.05))*mix(lou,.86,sat(fw*12.)),sh);}}
          float in_=box(c,h,fw);if(in_>.01){
            float dp=church?.32:shop?.25:.17;vec3 vt=vec3(dot(V,T),V.y,dot(V,N)),lt=vec3(dot(uSun,T),uSun.y,dot(uSun,N));vec2 g=c+(arch?vec2(0):vt.xy/max(-vt.z,.12)*dp);
            float open=arch?1.:box(g,h,fw);vec2 gs=g+lt.xy/max(lt.z,.05)*dp;float ls=lt.z>.02?(arch?.6:box(gs,h,.03)):0.;
            float mul=shop?.045:.035,cross_=max(smoothstep(mul+fw,mul-fw,abs(g.x)),church?0.:smoothstep(mul+fw,mul-fw,abs(g.y-h.y*.35))),rim=1.-box(g,h-.06,fw);if(shop)cross_=max(smoothstep(mul+fw,mul-fw,abs(g.x)),smoothstep(.05+fw,.05-fw,abs(g.y-h.y*.62)));if(church)cross_=max(cross_*.5,.6*smoothstep(.02+fw,.02-fw,abs(fract(cell.y*1.6)-.5)*.6));
            float fr=max(cross_,rim);vec3 frame=door?mix(vec3(.10,.06,.035),vec3(.07,.11,.09),r1):shed||shop?vec3(.12):r2>.8?vec3(.16,.09,.05):vec3(.62,.61,.58);
            // room behind the glass: dark, sometimes curtains or blinds
            float hh=h1(id);vec3 room=vec3(.018,.017,.016)*(1.+2.*hh);if(!church&&!shop&&!shed){float cur=smoothstep(.55,.62,hh)*smoothstep(h.x*.35,h.x*.42,abs(g.x+vt.x*.2));room=mix(room,vec3(.42,.40,.36)*.55,cur);if(hh<.2)room=mix(room,vec3(.36,.35,.33)*.6,smoothstep(h.y*(1.-hh*6.),h.y*(1.-hh*6.)+.03,g.y));}
            if(shop)room=mix(vec3(.05,.045,.038),texture(tNoise,vec2(g.x*.09+id,g.y*.07)).r*vec3(.32,.26,.2),.55);if(door){room=frame*(.7+.3*step(.08,abs(abs(g.x)-.3)));fr=1.;}
            vec3 w=mix(room,frame,fr),rev=a*.8;w=mix(rev,w,open);a=mix(a,w,in_);wsun=mix(wsun,mix(sat(dot(N,uSun))*sun*(1.-open)*.7,sat(dot(N,uSun))*sun*ls,open),in_);cav=mix(cav,mix(.55,.8,open),in_);glz=in_*open*(1.-fr);nd=normalize(mix(nd,N,in_));}
          }}
      cav*=mix(.62+.38*ao,1.,smoothstep(0.,E,v)*.7);
    }
    col=a/PI*(uSunE*(kind==1?wsun:sat(dot(nd,uSun))*sun)+skyLight(nd,mix(.5,1.,ao))*cav*.85);
    if(glz>.01){vec3 n=normalize(N+(vec3(h1(floor(u/1.3)+vSeed),h1(floor(v/2.9)+vSeed*2.),h1(floor(u/1.3)*3.+vSeed))-.5)*.035),R=reflect(V,n);float f=.04+.96*pow(1.-sat(dot(-V,n)),5.);f=mix(f,1.,.08);
      vec3 env=R.y>.04?mix(airlight(R),sky(R),.6):vec3(.10,.095,.085)*uSunE.g/PI*.8;float cl_=1.-ao,block=smoothstep(-.05+cl_*.35,.25+cl_*.9,R.y+(texture(tNoise,vec2(dot(R.xz,vec2(.7,.3)),R.y*.2)).r-.5)*.25);env=mix(vec3(.16,.13,.10)*uSunE.g/PI*.55,env,block);col=mix(col,env,f*glz);col+=uSunE*sun*pow(sat(dot(R,uSun)),700.)*glz*3.;}
  }
  gl_FragColor=vec4(fog(col,vP,V,dist),min(dist,60000.));}`;

// grass around the walker: blades sit on a lattice that wraps with the camera
export const grassVert=/*glsl*/`
attribute vec4 aB;varying vec3 vP;varying vec4 vG;
${common}
${tileGLSL}
${shadowGLSL}
uniform float uR;
void main(){vec2 p=mod(aB.xy*2.*uR-uCam.xz,2.*uR)-uR;float d=length(p);p+=uCam.xz;int l=hLevel(0,p);vec4 b=hB(l,ivec2(floor(p/hCell(l)+.5)));int c=int(b.a*255.+.5);float o=hA(l,p).a*63.75,n=textureLod(tNoise,p/9.,0.).r;
  float ok=(c==0?1.:c==2?.35:c==3?.3:0.)*smoothstep(uR,uR*.7,d)*step(.25,n)*step(c==2?.6:0.,aB.z);float h=ok*(.05+.13*aB.z*aB.z+.10*smoothstep(.45,.8,n))*(c==3?1.5:1.);
  float a=aB.w*6.2832,t=position.y;vec2 s=vec2(cos(a),sin(a)),w=(textureLod(tNoise,(p+uWind*2.+uTime*1.5)/31.,0.).ba-.5)*.5+vec2(sin(uTime*2.+p.x*2.),cos(uTime*1.7+p.y*2.))*.05;
  vec3 q=vec3(p.x,hAt(l,p)-.02,p.y);q.xz+=s*position.x*(.007+.004*d/uR*3.)*(1.-t*.9);vec2 lean=(vec2(-s.y,s.x)*(aB.z-.3)*.7+w)*t*t*h;q.xz+=lean;q.y+=t*h;vP=q;vG=vec4(photoL(1,p),t);if(c==3)vG.rgb*=.8;
  gl_Position=h<.02?vec4(2,2,2,1):projectionMatrix*viewMatrix*vec4(q,1.);}`;
export const grassFrag=kit+/*glsl*/`varying vec3 vP;varying vec4 vG;
void main(){vec3 V=vP-uCam;float d=length(V);V/=d;float s=sunAt(vP+vec3(0,.1,0))*cloudShadow(vP)*sunK();float L=clamp(lum(vG.rgb),.05,.16);vec3 c=mix(vec3(.62,1.,.26),vG.rgb/max(lum(vG.rgb),.01),.45);c*=L*1.15/max(lum(c),.01);
  c*=mix(.35,1.25,vG.a);vec3 r=c/PI*(uSunE*s*(.45+.55*vG.a)+skyLight(vec3(0,1,0),1.)*mix(.5,1.,vG.a)+uSunE*(1.-s)*sunK()*.03)+c*uSunE*s*pow(sat(dot(V,uSun)),3.)*.35*vG.a;
  gl_FragColor=vec4(fog(r,vP,V,d),d);}`;

// parked cars, standing where the survey flight saw them
export const carVert=/*glsl*/`attribute vec4 aP;attribute vec3 aD,aCol;attribute float aPart;varying vec3 vP,vN,vL;varying float vPart;flat varying vec3 vCol;uniform vec3 uCam;
void main(){float c=cos(aP.w),s=sin(aP.w);vec3 k=vec3(aD.x,aD.z,aD.y),q=position*k,n=normalize(normal/k);vL=position;vPart=aPart;vCol=aCol;
  vP=aP.xyz+vec3(c*q.x-s*q.z,q.y,s*q.x+c*q.z);vN=vec3(c*n.x-s*n.z,n.y,s*n.x+c*n.z);vec2 r=vP.xz-uCam.xz;vec4 w=vec4(vP,1.);w.y-=dot(r,r)/1.47e7;gl_Position=projectionMatrix*viewMatrix*w;}`;
export const carFrag=kit+/*glsl*/`varying vec3 vP,vN,vL;varying float vPart;flat varying vec3 vCol;
void main(){vec3 V=vP-uCam;float d=length(V);V/=d;vec3 N=normalize(vN);float s=sunAt(vP+vec3(0,.9,0))*cloudShadow(vP)*sunK();vec3 a=vCol;float gls=0.,sp=.35;
  if(vPart>.5){a=vec3(.018);sp=.03;float r=vPart-1.;if(r<.62&&abs(N.y)<.3)a=vec3(.32);}
  else{float cab=smoothstep(.60,.63,vL.y)*smoothstep(.965,.94,vL.y);bool side=abs(N.y)<.86;if(cab>.5&&side){gls=1.;a=vec3(.012);float px=abs(fract(vL.x*4.4+.12)-.5);if(abs(vL.z)>.3&&px>.455&&abs(vL.x)<.3){gls=0.;a=vCol*.5;}}
    if(vL.y<.2){a=vec3(.03);sp=.05;}if(abs(vL.x)>.465&&vL.y>.38&&vL.y<.52&&abs(vL.z)>.27)a=vL.x>0.?vec3(.8):vec3(.35,.02,.015);if(abs(vL.x)>.485&&abs(vL.z)<.12&&vL.y>.28&&vL.y<.36)a=vec3(.6);}
  vec3 c=a/PI*(uSunE*sat(dot(N,uSun))*s+skyLight(N,mix(.55,1.,sat(vL.y*1.4))));vec3 R=reflect(V,N);float f=mix(.04,1.,pow(1.-sat(dot(-V,N)),5.));
  vec3 env=mix(vec3(.10,.09,.075)*uSunE.g/PI*.6,mix(airlight(vec3(R.x,max(R.y,.02),R.z)),sky(vec3(R.x,max(R.y,.02),R.z)),.5),smoothstep(-.02,.2,R.y));
  c+=env*f*(gls>.5?.5:sp*1.6)+uSunE*s*pow(sat(dot(R,uSun)),gls>.5?900.:260.)*(gls>.5?6.:2.2)*sp*step(vPart,.5);gl_FragColor=vec4(fog(c,vP,V,d),min(d,60000.));}`;

export const lampFrag=kit+/*glsl*/`varying vec3 vP,vN,vL;varying float vPart;flat varying vec3 vCol;
void main(){vec3 V=vP-uCam;float d=length(V);V/=d;vec3 N=normalize(vN);float s=sunAt(vP)*cloudShadow(vP)*sunK();vec3 a=vPart>.5?vec3(.62,.62,.58):vCol;vec3 c=a/PI*(uSunE*sat(dot(N,uSun))*s+skyLight(N,.9));c+=uSunE*s*pow(sat(dot(reflect(V,N),uSun)),60.)*.12;gl_FragColor=vec4(fog(c,vP,V,d),min(d,60000.));}`;
