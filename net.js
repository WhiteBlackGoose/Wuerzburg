// download meter: bytes so far, and the speed over the last few seconds
export const net={got:0,log:[],
  add(b){this.got+=b;},
  rate(){const t=performance.now(),L=this.log;if(!L.length||t-L[L.length-1][0]>200)L.push([t,this.got]);while(L.length>2&&t-L[0][0]>8000)L.shift();const a=L[0],s=(t-a[0])/1000;return s>1?(this.got-a[1])/s:0;},
  eta(left){const r=this.rate();if(r<2000)return'';const s=left/r;return s<4?'a few seconds left':s<55?`about ${Math.ceil(s/5)*5} s left`:`about ${Math.ceil(s/60)} min left`;}};
export const mb=b=>b<9.95e6?(b/1e6).toFixed(1):Math.round(b/1e6)+'';
