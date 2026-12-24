// phones and tablets get smaller texture windows and shorter draw distances; ?mobile=1 or ?mobile=0 overrides
const q=new URLSearchParams(location.search).get('mobile');
export const LOW=q!==null?q==='1':matchMedia('(pointer:coarse)').matches&&!matchMedia('(any-pointer:fine)').matches;
export const Q=LOW?{vert:4,phot:4,split:2,trees:14000,close:36,closeR:60,range:900,atlas:96,grass:14000,grassR:14,mat:512,cloud:22,march:16,cars:900,city:2600,cityNear:320}
 :{vert:8,phot:6,split:3,trees:90000,close:420,closeR:110,range:2000,atlas:192,grass:240000,grassR:34,mat:1024,cloud:0,march:44,cars:5000,city:14000,cityNear:1100};
