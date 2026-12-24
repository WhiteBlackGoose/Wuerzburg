// Local tree space is a unit cylinder centred on the origin. Both the bake
// and the live mesh use the same coordinates, including the lean of the stem.
import {Q} from './device.js';
const TAU = Math.PI * 2, SIDE = Q.atlas, COLS = 24, ROWS = 27;
const LIMIT = Q.trees, CLOSE = Q.close, STRIDE = 12;
const clamp = x => Math.max(0, Math.min(1, x));
function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// A spray per tile. R stores reflectance, GB store small changes in leaf
// orientation. The last row is continuous bark, sampled with cylindrical UVs.
function surfaces(T) {
  const c = document.createElement('canvas'), s = 256, rand = random(137);
  c.width = c.height = 4*s;
  const g = c.getContext('2d');
  const paint = (r,b=128,a=128) => 'rgb('+[r,b,a].map(Math.round).join(',')+')';
  function line(x,y,u,v,w,color) {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.beginPath(); g.moveTo(x,y); g.lineTo(u,v); g.stroke();
  }
  for (let tile=0; tile<12; ++tile) {
    g.save();
    g.translate(tile%4*s, (tile>>2)*s);
    const needle = tile>=8;
    function leaf(x,y,angle,len) {
      g.save();
      g.translate(x,y);
      g.rotate(angle);
      const w = len * (.16+rand()*.21);
      const r = 104+rand()*117, b = 66+rand()*124, a = 70+rand()*116;
      for (let side of [-1,1]) {
        g.beginPath(); g.moveTo(0,0);
        const n = tile<4 ? 12 : 22;
        for (let k=1; k<=n; ++k) {
          const t = k/n;
          const lobe = k%2 ? 1 : (tile<4 ? .62 : .9);
          g.lineTo(t*len,side*w*lobe*Math.pow(Math.sin(Math.PI*t),.78)*(1.2-.45*t));
        }
        g.fillStyle = paint(r*(1+side*.085),b+side*22,a);
        g.fill();
      }
      line(0,0,len*.87,0,1.3,paint(r*1.17,b,a));
      for(let j=1;j<5;j++) for(let sign of [-1,1])
        line(len*j*.15,0,len*(j*.15+.14),sign*w*.67,.65,paint(r*1.09,b,a));
      g.restore();
    }
    function shoot(x,y,angle,len,main) {
      const n = main ? 8 : needle ? 34 : 6;
      for (let k=0;k<n;k++) {
        angle += (rand()-.5)*(main ? .16 : .21);
        const u=x+len/n*Math.cos(angle), v=y+len/n*Math.sin(angle);
        line(x,y,u,v,(main?5:3)*(1-.7*k/n),paint(88));
        x=u; y=v;
        if(main && k<7) {
          shoot(x,y,angle+(k%2?1:-1)*(.78+rand()*.57), (85-5*k)*(.81+.24*rand()),false);
        } else if(needle) {
          for(const sign of [-1,1]) {
            const t=angle+sign*(.41+rand()*.98), d=10+rand()*20;
            line(x,y,x+d*Math.cos(t),y+d*Math.sin(t),1+rand()*2.2,paint(88+rand()*130,64+rand()*128));
          }
        } else leaf(x,y,angle+(k%2?1:-1)*(.45+rand()*.98),25+rand()*20);
      }
    }
    shoot(128,244,-Math.PI/2,188,true);
    g.restore();
  }
  // Multiscale ridges with wandering longitudinal cracks.
  g.fillStyle=paint(150); g.fillRect(0,768,1024,256);
  for(let i=0;i<7200;i++) {
    let x=rand()*1024, y=768+rand()*256;
    const w=rand()**3*6+.5, shade=rand()*100+58;
    for(let k=0;k<6;k++) {
      const u=x+rand()*4-2, v=y+w*rand()*3;
      line(x,y,u,v,w,paint(shade,84));
      line(x+w*.6,y,u+w*.6,v,w*.46,paint(shade+55,180));
      x=u; y=v;
    }
  }
  const tex = new T.CanvasTexture(c);
  tex.flipY=false;
  tex.premultiplyAlpha=true;
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  return tex;
}

// Nominal crown width, skirt height, scaffold count, size of terminal sprays.
const forms = [
  [.87,.26,21,.076], [.66,.19,23,.067], [.95,.33,19,.085], [.74,.26,20,.074],
  [.43,.1,15,.07], [.53,.2,13,.079],
  [1.32,.055,19,.099], [1.01,.04,17,.094], [.29,.12,24,.049]
];

function grow(T,id) {
  const [width,base,count,size]=forms[id], radius=width*.5;
  const pine=id===4||id===5, shrub=id===6||id===7, spire=id===8;
  const rand=random(5387+id*173), jitter=()=>rand()*2-1;
  const vec=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
  const polar=(a,r,y)=>vec(Math.sin(a)*r,y,Math.cos(a)*r);
  const pos=[], normals=[], info=[], indices=[];
  function vertex(p,n,u,v,tile,tint) {
    pos.push(p.x,p.y,p.z);
    normals.push(n.x,n.y,n.z);
    info.push(u,v,tile,tint);
  }
  // Parallel transport the section around bends to avoid twists in the bark.
  function limb(path,r0,r1,sides) {
    let right=vec(1,0,0), length=rand();
    for(let k=0;k<path.length;k++) {
      const p=path[k], t=k/(path.length-1);
      const tangent=path[Math.min(path.length-1,k+1)].clone().sub(path[Math.max(0,k-1)]).normalize();
      const f=vec().crossVectors(tangent,right).normalize();
      right=vec().crossVectors(f,tangent).normalize();
      const r=r1+(r0-r1)*(1-t)**1.17;
      if(k) length+=p.distanceTo(path[k-1])*4;
      for(let i=0;i<=sides;i++) {
        const a=i/sides*TAU;
        const n=right.clone().multiplyScalar(Math.cos(a)).addScaledVector(f,Math.sin(a));
        const o=pos.length/3;
        vertex(p.clone().addScaledVector(n,r*(1+.07*Math.sin(a*5))),n,i/sides,length,-1,.86+.22*rand());
        if(i && k) indices.push(o-sides-2,o-sides-1,o,o-sides-2,o,o-1);
      }
    }
  }
  function fork(p,q,r,bend) {
    const mid=p.clone().lerp(q,.51).add(vec(jitter()*bend,bend*jitter(),jitter()*bend));
    limb([p,mid,q],r,r*.19,r>.007?6:4);
  }
  // A leaf card points along an emerging twig, with roll independent of
  // its shading normal. Blend the local tuft and whole-crown normal fields.
  function tuft(c,rx,ry,rz,n,axis) {
    const out=vec(c.x/radius,(c.y-.59)*2.1,c.z/radius).normalize();
    const shade=.81+rand()*.3;
    for(let k=0;k<n;k++) {
      const dy=jitter(), dir=polar(rand()*TAU,Math.sqrt(1-dy*dy),dy);
      const reach=(.26+.71*Math.sqrt(rand()))*(1-.32*clamp((c.y-.83)*9)*Math.max(0,dy));
      const center=c.clone().addScaledVector(vec(dir.x*rx,dir.y*ry,dir.z*rz),reach);
      const normal=dir.clone().addScaledVector(out,.74).add(vec(jitter()*.66,.32+jitter()*.67,jitter()*.66)).normalize();
      const along=dir.clone().addScaledVector(axis,pine?1.6:.62)
        .addScaledVector(vec(jitter(),jitter(),jitter()),pine?.35:.98).normalize();
      const across=vec().crossVectors(along,vec(jitter(),jitter(),jitter())).normalize();
      const scale=size*(.68+rand()*.56)*(pine ? .55+.57*(1-c.y) : .93);
      along.multiplyScalar(scale*.49); across.multiplyScalar(scale*(.38+.18*rand()));
      const start=pos.length/3, tile=(pine?8:id%2?4:0)+Math.floor(rand()*4);
      const tint=shade*(.62+.42*rand());
      for(let j=0;j<4;j++) {
        const u=j&1, v=j>>1;
        const offset=across.clone().multiplyScalar(u*2-1).addScaledVector(along,1-v*2);
        vertex(center.clone().add(offset),normal.clone().addScaledVector(offset,6).normalize(),u,v,tile,tint);
      }
      indices.push(start,start+1,start+2,start+2,start+1,start+3);
      // A tapered twig ties exposed sprays back to the terminal fork.
      // Keep these to one triangle each, narrow enough to vanish in the bake.
      if((reach>.77 || c.y>.86) && dir.dot(out)>.03) {
        const stem=center.clone().addScaledVector(along,-.32);
        const side=across.clone().setLength(.002);
        vertex(c.clone().sub(side),normal,0,0,-1,.71);
        vertex(c.clone().add(side),normal,.06,0,-1,.66);
        vertex(stem,normal,.03,.24,-1,.78);
        indices.push(start+4,start+5,start+6);
      }
    }
  }
  const lean=polar(rand()*TAU,radius*(pine?.045:.21),0);
  const trunk=[], steps=19;
  for(let i=0;i<=steps;i++) {
    const t=i/steps;
    trunk.push(lean.clone().multiplyScalar(t*t).add(vec(
      Math.sin(t*16)*radius*t*(pine?.045:.118),t*.95-(i===0?.025:0),Math.sin(t*13)*radius*t*(pine?.048:.081))));
  }
  const thick=shrub?.013:pine||spire?.015:.021;
  limb(trunk,thick,.002,12);
  for(let k=0;k<7;k++) {
    const a=TAU*(k+rand()*.54)/7;
    limb([polar(a,thick*2.7,-.016),polar(a,thick,.015),trunk[2]],thick*.6,.004,6);
  }
  if(pine) {
    for(let i=0;i<count;i++) {
      const t=i/count, y=base+t*(.96-base), h=Math.round(y*steps/.95);
      const branches=7-(i>9?2:0);
      for(let j=0;j<branches;j++) {
        const a=(j+rand()*.32)*TAU/branches+i*2.4;
        const r=radius*(1-t)**(id===4?.84:.68)*(.67+.34*rand());
        const end=trunk[h].clone().add(polar(a,r,r*(id===4?-.24:.15)+jitter()*.027));
        fork(trunk[h],end,.0048*(1-.64*t),.014);
        for(let l=0;l<4;l++) {
          const c=trunk[h].clone().lerp(end,.31+l*.21);
          c.add(polar(a+Math.PI*.5,(l%2?1:-1)*r*.126,-.026*(1-t)));
          tuft(c,.12*r+.009,.012+.025*(1-t),.12*r+.009,7,polar(a,1,-.38));
        }
      }
    }
    tuft(trunk[steps],.014,.045,.014,32,vec(0,1,0));
  } else {
    for(let i=0;i<count;i++) {
      const t=(i+rand()*.37)/count, a=i*2.39996+jitter()*.35;
      const shape=spire ? .68+.29*Math.sin(t*3.8) : id===1 ? (1-t*t)**.86 : Math.sqrt(1-t*t);
      const y=base+.075+t*(.88-base)+jitter()*.042;
      const r=radius*shape*(.58+rand()*.34);
      const start=trunk[shrub?1:Math.max(spire?2:4,Math.floor((y-(spire?.24:.117)-rand()*.135)*steps))];
      const tip=polar(a,r,y).addScaledVector(lean,t*t);
      const elbow=start.clone().lerp(tip,.51).add(polar(a+1.57,r*jitter()*.21,.054*jitter()));
      const root=thick*(.58-.31*t)*(.81+rand()*.42);
      const crook=start.clone().lerp(elbow,.44).add(polar(a+1.57,.026*jitter(),.035*jitter()));
      limb([start,crook,elbow,elbow.clone().lerp(tip,.62).add(polar(a,.014,.026)),tip],root,.002,7);
      for(let j=0;j<6;j++) {
        const axis=polar(a+jitter()*1.34,1,spire?2:.54).normalize();
        const c=elbow.clone().lerp(tip,.44+.62*rand()).add(polar(a+j*2.4,
          (.095+.22*rand())*radius,jitter()*.092+(spire?.05:.009)));
        const from=j&1?elbow:tip;
        fork(from,c,.0036,.013);
        const span=radius*(.134+.13*rand());
        tuft(c,span,spire?.077:.052+rand()*.049,span,shrub?20:24,axis);
      }
    }
    tuft(trunk[steps],radius*.26,.059,radius*.26,42,vec(0,1,0));
  }
  let maxY=0,maxR=0;
  for(let i=0;i<pos.length;i+=3) {
    maxY=Math.max(maxY,pos[i+1]);
    maxR=Math.max(maxR,pos[i]**2+pos[i+2]**2);
  }
  const diameter=2*Math.sqrt(maxR);
  for(let i=0;i<pos.length;i+=3) {
    pos[i]/=diameter; pos[i+1]=pos[i+1]/maxY-.5; pos[i+2]/=diameter;
    normals[i]*=diameter; normals[i+1]*=maxY; normals[i+2]*=diameter;
  }
  const geo=new T.InstancedBufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  geo.setAttribute('aSpray',new T.Float32BufferAttribute(info,4));
  geo.setIndex(indices);
  return geo;
}

const atlas = /* glsl */`
const vec2 grid = vec2(${COLS}.,${ROWS}.);
const float tilePixels = ${SIDE}.;
const float angleStep = .3926990817;
vec2 tileCentre(float id) {
  return vec2(mod(id,grid.x),floor(id/grid.x))+.5;
}
// Columns are right, up and direction towards the observer.
mat3 frameOf(vec2 angles) {
  vec2 s=sin(angles), c=cos(angles);
  vec3 right=vec3(c.x,0.,-s.x), eye=vec3(s.x*c.y,s.y,c.x*c.y);
  return mat3(right,cross(eye,right),eye);
}
vec2 extent(mat3 basis) {
  return 1.09*vec2(1.,abs(basis[1].y)+abs(basis[2].y));
}
`;

const surface = /* glsl */`
uniform sampler2D tSprays;
varying vec4 vSpray;
varying vec3 vLocal, vNormal;
// Two albedo coefficients so bark can retain its own hue independently
// of the measured crown. Both coefficients and AO filter with coverage.
vec3 treeSurface(out vec3 n) {
  bool wood=vSpray.z<0.;
  vec2 uv=wood ? vec2(vSpray.x,.755+.24*fract(vSpray.y))
               : (clamp(vSpray.xy,.008,.992)+vec2(mod(vSpray.z,4.),floor(vSpray.z/4.)))*.25;
  vec2 gx=dFdx(vSpray.xy)*.25, gy=dFdy(vSpray.xy)*.25;
  if(wood){gx.x*=4.;gy.x*=4.;}
  vec4 tex=textureGrad(tSprays,uv,gx,gy);
  float footprint=1024.*max(length(gx),length(gy));
  if(!wood && tex.a < mix(.47,.33,smoothstep(1.,12.,footprint))) discard;
  tex.rgb/=max(.01,tex.a);
  n=normalize(vNormal);
  if(wood) n=normalize(n+vec3(n.z,0.,-n.x)*(tex.g-.5)*1.75);
  else n=normalize(n+vec3(tex.g-.5,tex.b-.5,.5-tex.g)*.79);
  float outside=length(vec3(2.16*vLocal.xz,2.52*(vLocal.y-.09)));
  float ao=wood ? .73-.25*vLocal.y : .36+.64*smoothstep(.22,.96,outside);
  float value=tex.r*vSpray.w*1.59;
  if(wood) {
    vec2 fineUV=vec2(uv.x*2.0,.755+.24*fract(vSpray.y*2.8));
    value*=.53+.84*textureGrad(tSprays,fineUV,gx*2.,gy*2.).r;
    value*=.74+.32*smoothstep(-.5,-.4,vLocal.y);
  }
  return vec3(wood?0.:value,wood?value:0.,ao);
}
`;

function bake(T,renderer,geos,sprays) {
  const target=new T.WebGLRenderTarget(SIDE*COLS,SIDE*ROWS,{
    count:2, generateMipmaps:true, minFilter:T.LinearMipmapLinearFilter
  });
  const scene=new T.Scene();
  geos.forEach((g,i)=>{
    const mat=new T.ShaderMaterial({
      uniforms:{tSprays:{value:sprays}, uSpecies:{value:i}},
      side:T.DoubleSide,
      vertexShader:atlas+/* glsl */`
        uniform float uSpecies;
        attribute vec4 aSpray;
        varying vec4 vSpray;
        varying vec3 vLocal,vNormal;
        void main(){
          float viewID=float(gl_InstanceID);
          mat3 m=frameOf(vec2(mod(viewID,12.)*.523598776,(floor(viewID/12.)-1.)*angleStep));
          vec3 q=position*m;
          vec2 uv=tileCentre(uSpecies*72.+viewID)+q.xy/extent(m);
          vLocal=position; vNormal=normal; vSpray=aSpray;
          gl_Position=vec4(uv/grid*2.-1.,-q.z,1.);
        }`,
      fragmentShader:surface+/* glsl */`
        layout(location=1) out highp vec4 normalDepth;
        void main(){
          vec3 n;
          gl_FragColor=vec4(treeSurface(n),1.);
          normalDepth=vec4(n*.5+.5,1.-gl_FragCoord.z);
        }`
    });
    const mesh=new T.Mesh(g,mat);
    mesh.frustumCulled=false;
    g.instanceCount=72;
    scene.add(mesh);
  });
  const old=renderer.getRenderTarget(), face=renderer.getActiveCubeFace(), level=renderer.getActiveMipmapLevel();
  const color=renderer.getClearColor(new T.Color()), alpha=renderer.getClearAlpha(), auto=renderer.autoClear;
  const xr=renderer.xr.enabled;
  try {
    renderer.xr.enabled=false;
    renderer.autoClear=false;
    renderer.setRenderTarget(target);
    renderer.setClearColor(0,0);
    renderer.clear();
    renderer.render(scene,new T.Camera());
  } finally {
    renderer.setRenderTarget(old,face,level);
    renderer.setClearColor(color,alpha);
    renderer.autoClear=auto;
    renderer.xr.enabled=xr;
    for(const mesh of scene.children) mesh.material.dispose();
  }
  return target;
}

const treeVaryings = /* glsl */`
varying vec3 vWorld;
flat varying vec4 vBase, vForm, vTint;
mat2 treeRotation(vec2 cs) { return mat2(cs.x,-cs.y,cs.y,cs.x); }
vec3 treeScale() { return vec3(vForm.x,vBase.w,vForm.x); }
`;

const vertex = treeVaryings+/* glsl */`
attribute vec4 aBase, aForm, aTint;
#ifdef MESH_TREE
  uniform vec3 uCam;
  uniform float uTime;
  attribute vec4 aSpray;
  varying vec4 vSpray;
  varying vec3 vNormal, vLocal;
#else
  ${atlas}
  varying vec2 vUV0,vUV1,vUV2;
  flat varying float vSunlight;
  flat varying vec3 vWeights,vRay;
  flat varying vec2 vTile0,vTile1,vTile2;
  varying vec3 vPlane;

  // Project along the viewing ray onto a proxy through the axis of
  // the stem. Tilt the proxy towards horizontal for overhead views.
  vec2 treeUV(vec2 ij,vec3 proxy,out vec2 centre) {
    mat3 m=frameOf(vec2(ij.x*.523598776,(ij.y-1.)*angleStep));
    float id=vForm.w*72.+12.*ij.y+mod(ij.x,12.);
    centre=tileCentre(id)/grid;
    return (proxy*m).xy/extent(m);
  }
#endif
void main(){
  vBase=aBase; vForm=aForm; vTint=aTint;
  mat2 rot=treeRotation(aForm.yz);
  vec3 scale=treeScale();
  vec3 centre=aBase.xyz+vec3(0.,scale.y*.5,0.);
  #ifdef MESH_TREE
    vNormal=normal; vLocal=position; vSpray=aSpray;
    vec3 local=position;
    float phase=dot(centre.xz,vec2(.31,.28))+uTime*1.38;
    float gust=sin(phase)+.36*sin(phase*2.35+position.y*4.);
    local.xz+=vec2(.004,.002)*gust*pow(max(0.,position.y+.5),2.);
    if(aSpray.z>=0.) local.xz+=.0016*vec2(sin(phase*3.+position.x*27.),cos(phase*2.+position.z*19.));
  #else
    vec3 top=aBase.xyz+vec3(0.,aBase.w+.18,0.);
    vSunlight=sunAt(top)*cloudShadow(top);
    vec3 d=uCam-centre;
    d.xz=d.xz*rot;
    d=normalize(d/scale);
    float az=atan(d.x,d.z+1.e-7);
    float el=clamp(asin(clamp(d.y,-1.,1.)),-angleStep,1.57079633);
    mat3 m=frameOf(vec2(az,el));
    vRay=m[2];
    vec3 local=m*vec3(position.xy*extent(m),0.);
    vPlane=local;
    vec3 proxy=local+vRay*(local.y*vRay.y/max(.28,1.-vRay.y*vRay.y))
                          *(1.-smoothstep(.42,.88,abs(vRay.y)));
    vec2 index=vec2(az*1.909859317,clamp(el/angleStep+1.,0.,5.));
    vec2 ij=floor(index), f=fract(index);
    // Triangulate each view cell. Wrap the azimuth, including at the pole.
    if(f.x+f.y>1.) {
      ij+=1.; f=1.-f;
      vUV1=treeUV(ij-vec2(1.,0.),proxy,vTile1);
      vUV2=treeUV(ij-vec2(0.,1.),proxy,vTile2);
    } else {
      vUV1=treeUV(ij+vec2(1.,0.),proxy,vTile1);
      vUV2=treeUV(ij+vec2(0.,1.),proxy,vTile2);
    }
    vUV0=treeUV(ij,proxy,vTile0);
    vec3 weights=max(vec3(1.-f.x-f.y,f),vec3(0.));
    weights*=weights;
    vWeights=weights/dot(weights,vec3(1.));
  #endif
  vec3 p=local*scale;
  p.xz=rot*p.xz;
  vWorld=centre+p;
  vec2 r=vWorld.xz-uCam.xz;
  vec3 curved=vWorld;
  curved.y-=dot(r,r)/1.47e7;
  gl_Position=projectionMatrix*viewMatrix*vec4(curved,1.);
}`;

const fragment = treeVaryings+/* glsl */`
uniform float uFrameT;
#ifdef MESH_TREE
  ${surface}
#else
  ${atlas}
  uniform sampler2D tTreeColour,tTreeShape;
  uniform mat4 projectionMatrix;
  varying vec2 vUV0,vUV1,vUV2;
  flat varying float vSunlight;
  flat varying vec3 vWeights,vRay;
  flat varying vec2 vTile0,vTile1,vTile2;
  varying vec3 vPlane;
#endif
vec3 treeLight(vec3 V,vec3 local,vec3 n,vec3 surfaceData) {
  vec3 albedo=vTint.rgb*surfaceData.x+vec3(.104,.074,.047)*surfaceData.y;
  float ao=surfaceData.z;
  #ifdef MESH_TREE
    vec3 top=vBase.xyz+vec3(0.,vBase.w+.18,0.);
    float light=sunAt(top)*cloudShadow(top);
  #else
    float light=vSunlight;
  #endif
  light*=1.-uOver;
  vec3 skyE=mix(uSkyE*1.15,vec3(.94,.98,1.04)*uSunE.g*.62,uOver);
  float ndl=max(dot(n,uSun),0.);
  // Approximate the length of the path through the crown towards the sun.
  vec3 q=vec3(local.x*2.,(local.y-.09)*2.46,local.z*2.);
  vec3 ray=uSun;
  ray.xz=ray.xz*treeRotation(vForm.yz);
  ray=normalize(ray*vec3(2.,2.46,2.)/treeScale());
  float b=dot(q,ray);
  float path=max(0.,sqrt(max(0.,b*b+.8-dot(q,q)))-b);
  float direct=light*(.095+.905*exp(-2.8*path))*mix(.48,1.,ao);
  float back=pow(max(0.,dot(V,uSun)),4.);
  // Some shafts reach the lower branches through holes in the canopy.
  if(surfaceData.y>.05) {
    float shaft=sin(dot(local,vec3(57.,41.,27.)))+sin(dot(local,vec3(21.,-97.,48.)));
    direct+=light*.49*surfaceData.y*smoothstep(1.22,1.66,shaft);
  }
  vec3 scatter=vec3(.93,1.,.51)*surfaceData.x*vTint.rgb*direct*uSunE
              *(.085+.55*back)*(.94-.63*ndl);
  return (albedo*(uSunE*ndl*direct+skyE*(.62+.38*n.y)*ao)+scatter)/PI;
}
void main() {
  float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFrameT*.618034+vForm.y*7.13);
  vec3 p=vWorld, n, data, local;
  #ifdef MESH_TREE
    data=treeSurface(n);
    if(jitter>=vTint.a) discard;
    local=vLocal;
  #else
    vec2 dx=dFdx(vUV0)*tilePixels,dy=dFdy(vUV0)*tilePixels;
    float lod=clamp(.5*log2(max(.01,max(dot(dx,dx),dot(dy,dy))))-.36,0.,4.);
    if(jitter<vTint.a) discard;
    vec2 uv0=vTile0+clamp(vUV0,-.463,.463)/grid;
    vec2 uv1=vTile1+clamp(vUV1,-.463,.463)/grid;
    vec2 uv2=vTile2+clamp(vUV2,-.463,.463)/grid;
    vec4 a=textureLod(tTreeColour,uv0,lod)*vWeights.x
          +textureLod(tTreeColour,uv1,lod)*vWeights.y
          +textureLod(tTreeColour,uv2,lod)*vWeights.z;
    if(a.a < .34+.27*fract(jitter*5.73)) discard;
    vec4 shape=textureLod(tTreeShape,uv0,lod)*vWeights.x
              +textureLod(tTreeShape,uv1,lod)*vWeights.y
              +textureLod(tTreeShape,uv2,lod)*vWeights.z;
    shape=shape*(2./a.a)-1.;
    data=a.rgb/a.a;
    n=shape.xyz;
    local=vPlane+vRay*shape.w;
    vec3 delta=vRay*treeScale()*shape.w;
    delta.xz=treeRotation(vForm.yz)*delta.xz;
    p+=delta;
    #ifndef DISTANT
      vec2 r=p.xz-uCam.xz;
      vec3 curved=p;
      curved.y-=dot(r,r)/1.47e7;
      vec4 clip=projectionMatrix*viewMatrix*vec4(curved,1.);
      gl_FragDepth=.5+.5*clip.z/clip.w;
    #endif
  #endif
  n=normalize(n/treeScale());
  n.xz=treeRotation(vForm.yz)*n.xz;
  vec3 V=p-uCam;
  float dist=length(V);
  V/=max(dist,.0001);
  vec3 tr=hazeT(uCam.y,p.y,dist);
  vec3 c=treeLight(V,local,n,data);
  gl_FragColor=vec4(c*tr+airlight(V)*(1.-tr),min(dist,60000.));
}`;

function makeBatch(T,geometry,material,limit,group) {
  const stream=new T.InstancedInterleavedBuffer(new Float32Array(limit*STRIDE),STRIDE);
  stream.setUsage(T.DynamicDrawUsage);
  for(const [name,offset] of [['aBase',0],['aForm',4],['aTint',8]])
    geometry.setAttribute(name,new T.InterleavedBufferAttribute(stream,4,offset));
  const mesh=new T.Mesh(geometry,material);
  mesh.frustumCulled=false;
  mesh.visible=false;
  geometry.instanceCount=0;
  group.add(mesh);
  return {mesh,stream,count:0};
}

function append(batch,src,i,fade) {
  const a=batch.stream.array, j=batch.count++*STRIDE;
  a[j]=src[i]; a[j+1]=src[i+1]; a[j+2]=src[i+2]; a[j+3]=src[i+3];
  a[j+4]=src[i+4]; a[j+5]=src[i+5]; a[j+6]=src[i+6]; a[j+7]=src[i+7];
  a[j+8]=src[i+8]; a[j+9]=src[i+9]; a[j+10]=src[i+10]; a[j+11]=fade;
}

const linear=Float32Array.from({length:256},(_,i)=>{
  const s=i/255;
  return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;
});

// Counting sort into 8 x 8 cells, stable so tallest-first order survives.
// Keep finished chunks for revisits. A million decoded records take ~48 MB.
function beginChunk(slot,buffer) {
  const count=Math.floor(buffer.byteLength/12);
  return {slot,bytes:new Uint8Array(buffer),words:new Uint16Array(buffer,0,count*6),
    data:new Float32Array(count*STRIDE),cell:new Uint8Array(count),counts:new Uint32Array(64),
    cells:[],count,cursor:0,rand:random(slot.id*6389+37)};
}

function decode(T,job,budget) {
  const {slot,bytes,words,data,cell,counts,cells,count,rand}=job;
  const stop=Math.min(2*count,job.cursor+budget);
  const x0=slot.x-250,z0=slot.z-250;
  for(;job.cursor<stop;job.cursor++) {
    if(job.cursor<count) {
      const i=job.cursor;
      const key=Math.min(7,words[i*6]/6250|0)+8*Math.min(7,words[i*6+1]/6250|0);
      cell[i]=key;
      counts[key]++;
      continue;
    }
    if(job.cursor===count) {
      let start=0;
      for(let k=0;k<64;k++) {
        const end=start+counts[k]*STRIDE;
        cells.push(end===start?null:{start,end,cursor:start,data,box:new T.Box3(),next:null});
        start=end;
      }
    }
    const i=job.cursor-count, w=i*6, b=i*12;
    const c=cells[cell[i]], j=c.cursor;
    c.cursor+=STRIDE;
    const x=x0+words[w]*.01,z=z0+words[w+1]*.01,y=words[w+2]*.02;
    const h=bytes[b+6]*.25,r=bytes[b+7]*.1,kind=bytes[b+11]&3;
    const angle=rand()*TAU;
    data[j]=x;data[j+1]=y;data[j+2]=z;data[j+3]=h;
    data[j+4]=2*r;data[j+5]=Math.cos(angle);data[j+6]=Math.sin(angle);
    data[j+7]=kind===0?rand()*4|0:kind===1?4+(rand()*2|0):kind===2?6+(rand()*2|0):8;
    // crowns photographed in shade come out brown or blue: keep green the strongest channel
    const G=linear[bytes[b+9]], R=Math.min(linear[bytes[b+8]],G*(kind===3||kind===1?.72:.95)), B=Math.min(linear[bytes[b+10]],G*.62);
    const lum=.2126*R+.7152*G+.0722*B;
    const gain=.9*Math.max(.035,Math.min(.11,lum))*(.94+.12*rand())/Math.max(.00001,lum);
    const hue=.94+.12*rand();
    data[j+8]=lum?R*gain*hue:.026;
    data[j+9]=lum?G*gain:.036;
    data[j+10]=lum?B*gain/hue:.011;
    // Effective range penalty for short understorey in crowded views.
    data[j+11]=1+.64*clamp(1-h/18);
    const {min,max}=c.box;
    min.x=Math.min(min.x,x-r-.5); min.y=Math.min(min.y,y-3); min.z=Math.min(min.z,z-r-.5);
    max.x=Math.max(max.x,x+r+.5); max.y=Math.max(max.y,y+h+.5); max.z=Math.max(max.z,z+r+.5);
  }
  if(job.cursor===count*2) slot.cells=cells.filter(Boolean);
}

function ramp(x) {
  const t=clamp(x);
  return t*t*(3-2*t);
}
const fadeGLSL=`float treeFade(float dist){return smoothstep(${(Q.range*.8).toFixed(1)},${Q.range.toFixed(1)},dist);}`;

export class Trees {
  static fadeGLSL=fadeGLSL;
  get fadeGLSL() { return fadeGLSL; }
  get object() { return this.group; }

  constructor({T,uniforms,common,renderer,shadowGLSL,loadChunk}) {
    this.T=T;
    this.loadChunk=loadChunk;
    this.group=new T.Group();
    this.group.name='Survey trees';
    this.sprays=surfaces(T);
    const models=forms.map((_,i)=>grow(T,i));
    this.atlas=bake(T,renderer,models,this.sprays);
    const shared={uFrameT:{value:0},...uniforms,tSprays:{value:this.sprays},
      tTreeColour:{value:this.atlas.textures[0]},tTreeShape:{value:this.atlas.textures[1]}};
    const light=common+'\n'+shadowGLSL+'\n';
    const material=(mesh,distant=false)=>new T.ShaderMaterial({
      uniforms:shared,defines:mesh?{MESH_TREE:1}:distant?{DISTANT:1}:{},
      side:mesh?T.DoubleSide:T.FrontSide,vertexShader:(mesh?'':light)+vertex,
      fragmentShader:(mesh?light:common+'\n')+fragment
    });
    this.nearMaterial=material(true);
    this.farMaterial=material(false);
    this.batches=models.map(g=>makeBatch(T,g,this.nearMaterial,CLOSE,this.group));
    const quad=new T.InstancedBufferGeometry();
    quad.setAttribute('position',new T.Float32BufferAttribute([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0],3));
    quad.setIndex([0,1,2,0,2,3]);
    this.far=makeBatch(T,quad,this.farMaterial,LIMIT,this.group);
    // Low-angle distant crowns overlap heavily. Keep hardware early depth
    // rejection there. Distance in HDR alpha still uses the sampled surface.
    this.distantMaterial=material(false,true);
    const distantQuad=new T.InstancedBufferGeometry();
    distantQuad.setAttribute('position',quad.attributes.position.clone());
    distantQuad.setIndex(quad.index.clone());
    this.distant=makeBatch(T,distantQuad,this.distantMaterial,LIMIT,this.group);
    this.batches.push(this.far,this.distant);

    this.slots=Array.from({length:400},(_,id)=>({
      id,x:id%20*500-4750,z:Math.floor(id/20)*500-4750,state:0,cells:null,retry:0
    }));
    this.inFlight=0;
    this.pending=[];
    this.frustum=new T.Frustum();
    this.bound=new T.Sphere();
    this.matrix=new T.Matrix4();
    this.heads=new Array(128);
    this.hist=new Uint32Array(3400);
    this.nearHist=new Uint32Array(221);
    this.dead=false;
  }

  _stream(x,z,range) {
    // Look ahead in all directions, so a change of heading hits the cache.
    for(let n=0;n<4 && this.inFlight<10;n++) {
      let slot=null, best=(range+900)**2;
      for(let i=0;i<400;i++) {
        const s=this.slots[i];
        if(s.state || (s.retry && s.retry>performance.now())) continue;
        const d=(s.x-x)**2+(s.z-z)**2;
        if(d<best) {slot=s; best=d;}
      }
      if(!slot) break;
      slot.state=1;
      this.inFlight++;
      Promise.resolve().then(()=>this.loadChunk(slot.id%20,slot.id/20|0)).then(buffer=>{
        this.inFlight--;
        if(!this.dead && buffer && buffer.byteLength) this.pending.push({slot,buffer});
      },()=>{
        this.inFlight--;
        slot.state=0;
        slot.retry=performance.now()+5000;
      });
    }
    let budget=5600;
    while(budget>0 && this.pending.length) {
      let pick=0,best=Infinity;
      for(let i=0;i<this.pending.length;i++) {
        const s=this.pending[i].slot,d=(s.x-x)**2+(s.z-z)**2;
        if(d<best) {best=d;pick=i;}
      }
      const next=this.pending[pick];
      const job=next.job || (next.job=beginChunk(next.slot,next.buffer));
      const start=job.cursor;
      decode(this.T,job,budget);
      budget-=job.cursor-start;
      if(job.slot.cells) this.pending.splice(pick,1);
    }
  }

  update(cam,drawDistance=2000) {
    if(this.dead) return;
    cam.updateWorldMatrix(true,false);
    const e=cam.matrixWorld.elements, x=e[12],y=e[13],z=e[14];
    const range=Math.max(0,Math.min(Q.range,drawDistance));
    this._stream(x,z,range);
    const {frustum,bound,heads,hist,nearHist,batches,far,distant}=this;
    frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));
    heads.fill(null);
    hist.fill(0); nearHist.fill(0);
    for(const batch of batches) batch.count=0;
    let total=0;
    for(let i=0;i<400;i++) {
      const s=this.slots[i];
      if(!s.cells || (s.x-x)**2+(s.z-z)**2>(range+355)**2) continue;
      for(let k=0;k<s.cells.length;k++) {
        const c=s.cells[k];
        if(!frustum.intersectsBox(c.box)) continue;
        const {min,max}=c.box;
        const dx=Math.max(0,min.x-x,x-max.x),dy=Math.max(0,min.y-y,y-max.y),dz=Math.max(0,min.z-z,z-max.z);
        const dist=Math.sqrt(dx*dx+dy*dy+dz*dz);
        if(dist>=range) continue;
        const bin=dist/16|0;
        c.next=heads[bin];
        heads[bin]=c;
        total+=(c.end-c.start)/STRIDE;
      }
    }
    // Histograms rather than sorting individual trees. A second, weighted
    // distance is only needed when the visible cells could overflow the pool.
    const crowded=total>LIMIT-CLOSE;
    for(let bin=0;bin<(crowded?heads.length:7);bin++) {
      for(let c=heads[bin];c;c=c.next) {
        const a=c.data;
        for(let i=c.start;i<c.end;i+=STRIDE) {
          const d=Math.sqrt((a[i]-x)**2+(a[i+1]+a[i+3]*.5-y)**2+(a[i+2]-z)**2);
          if(d<110) {
            bound.center.set(a[i],a[i+1]+a[i+3]*.5,a[i+2]);
            bound.radius=.54*Math.sqrt(a[i+3]*a[i+3]+a[i+4]*a[i+4])+.15;
            if(!frustum.intersectsSphere(bound)) continue;
            nearHist[d*2|0]++;
          }
          if(crowded && d<range) hist[d*a[i+11]|0]++;
        }
      }
    }
    let close=Q.closeR,cut=Infinity, left=CLOSE;
    for(let i=0;i<Q.closeR*2;i++) if((left-=nearHist[i])<0) {close=i*.5;break;}
    if(crowded) {
      left=LIMIT-CLOSE;
      for(let i=0;i<hist.length;i++) if((left-=hist[i])<0) {cut=i;break;}
    }
    let drawn=0,nearCount=0;
    const range2=range*range,fade2=.64*range2,invRange=5/Math.max(.001,range),invCut=10/Math.max(.001,cut);
    const closeFactor=close>0?4/close:0;
    for(let bin=0;bin<heads.length;bin++) {
      for(let c=heads[bin];c;c=c.next) {
        const a=c.data;
        for(let i=c.start;i<c.end && drawn<LIMIT;i+=STRIDE) {
          if(!a[i+3] || !a[i+4]) continue;
          const dx=a[i]-x,dz=a[i+2]-z,dy=a[i+1]+a[i+3]*.5-y;
          const d2=dx*dx+dy*dy+dz*dz;
          if(d2>=range2) continue;
          // Most records are impostors outside either fade. Avoid square
          // roots, smoothsteps and priority arithmetic on that hot path.
          if(d2>=44100 && d2<fade2 && (!crowded || d2*a[i+11]*a[i+11]<.81*cut*cut)) {
            const ground=y-a[i+1];
            append(ground*ground<d2*.0529?distant:far,a,i,0);
            drawn++;
            continue;
          }
          if(d2<19600) {
            bound.center.set(a[i],a[i+1]+a[i+3]*.5,a[i+2]);
            bound.radius=.54*Math.sqrt(a[i+3]*a[i+3]+a[i+4]*a[i+4])+.15;
            if(!frustum.intersectsSphere(bound)) continue;
          }
          const d=Math.sqrt(d2);
          const priority=d*a[i+11];
          if(priority>=cut) continue;
          const fade=ramp(Math.max(invRange*d-4,invCut*priority-9));
          const mesh=d<close && nearCount<CLOSE ? 1-ramp(closeFactor*d-3) : 0;
          if(mesh>0) {
            append(batches[a[i+7]],a,i,mesh*(1-fade));
            drawn++;nearCount++;
          }
          if(mesh<1 && drawn<LIMIT) {
            const low=d>210 && Math.abs(y-a[i+1])<d*.23;
            append(low?distant:far,a,i,mesh+(1-mesh)*fade);
            drawn++;
          }
        }
      }
    }
    for(const {mesh,stream,count} of batches) {
      mesh.visible=count>0;
      mesh.geometry.instanceCount=count;
      if(count) {
        stream.clearUpdateRanges();
        stream.addUpdateRange(0,count*STRIDE);
        stream.needsUpdate=true;
      }
    }
  }

  dispose() {
    if(this.dead) return;
    this.dead=true;
    this.group.removeFromParent();
    for(const {mesh} of this.batches) mesh.geometry.dispose();
    this.group.clear();
    this.nearMaterial.dispose(); this.farMaterial.dispose(); this.distantMaterial.dispose();
    this.atlas.dispose(); this.sprays.dispose();
    this.pending.length=this.slots.length=this.batches.length=this.heads.length=0;
  }
}
