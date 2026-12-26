/* World-coordinate reference guides; never part of the mesh or picking data. */
(function (global) {
  'use strict';
  const colors=['#b72d28','#258147','#2476aa'];
  function step(span) {
    const raw=(Number.isFinite(span)&&span>0?span:1)/14,magnitude=10**Math.floor(Math.log10(raw)),n=raw/magnitude;
    return (n<=1?1:n<=2?2:n<=5?5:10)*magnitude;
  }
  function build(triangles) {
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(const tri of triangles)for(const p of tri)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k]);}
    if(!triangles.length)return null;
    const span=Math.max(...hi.map((x,k)=>x-lo[k]))||1,spacing=step(span*1.8),half=Math.ceil(span*.9/spacing)*spacing;
    const cx=Math.round((lo[0]/2+hi[0]/2)/spacing)*spacing,cz=Math.round((lo[2]/2+hi[2]/2)/spacing)*spacing;
    const y=lo[1],x0=cx-half,x1=cx+half,z0=cz-half,z1=cz+half;
    const grid={positions:[],colors:[]},axes={positions:[],colors:[]};
    const line=(group,a,b,c)=>{group.positions.push(...a,...b);group.colors.push(...c,...c);};
    const count=Math.round(half*2/spacing);
    for(let i=0;i<=count;i++) {
      const x=x0+i*spacing,z=z0+i*spacing;
      const c=i%5===0?[.43,.54,.64]:[.69,.76,.82];
      line(grid,[x,y,z0],[x,y,z1],c);line(grid,[x0,y,z],[x1,y,z],c);
    }
    const length=span*.75;
    for(let k=0;k<3;k++) {
      const c=colors[k].slice(1).match(/../g).map(s=>parseInt(s,16)/255),tip=[0,0,0],back=[0,0,0];tip[k]=length;back[k]=-length;
      line(axes,[0,0,0],tip,c);line(axes,[0,0,0],back,c.map(x=>.65+.35*x));
    }
    return {lo,hi,floorY:y,spacing,grid,axes,floor:{positions:[x0,y,z0,x1,y,z0,x1,y,z1,x0,y,z0,x1,y,z1,x0,y,z1],colors:Array.from({length:6},()=>[.78,.84,.89]).flat()}};
  }
  function framing(triangles,includeOrigin) {
    return global.NativeMeshViewer.bounds(includeOrigin&&triangles.length?[...triangles,[[0,0,0],[0,0,0],[0,0,0]]]:triangles);
  }
  function format(value) {return value===0?'0':Number(value.toPrecision(5)).toString();}
  global.NativeGuides={build,step,framing,format,colors};
})(typeof window==='undefined'?globalThis:window);
