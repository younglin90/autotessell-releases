/* Native source edge IDs remain authoritative; this is display correspondence. */
(function (global) {
  'use strict';
  const distance = (p, a, b) => {
    const v=b.map((x,k)=>x-a[k]),d=p.map((x,k)=>x-a[k]);
    const vv=v.reduce((s,x)=>s+x*x,0),t=Math.max(0,Math.min(1,d.reduce((s,x,k)=>s+x*v[k],0)/(vv||1)));
    return d.reduce((s,x,k)=>s+(x-t*v[k])**2,0);
  };
  class NativePlanarEdges {
    constructor(ledger) {
      this.ledger=ledger;
      this.rows=ledger.edges.map(e=>({...e,a:ledger.points.slice(e.firstEndpoint*3,e.firstEndpoint*3+3),b:ledger.points.slice(e.secondEndpoint*3,e.secondEndpoint*3+3)}));
      this.segments=ledger.edges.map(e=>[ledger.points.slice(e.firstEndpoint*3,e.firstEndpoint*3+3),ledger.points.slice(e.secondEndpoint*3,e.secondEndpoint*3+3)]);this.ids=ledger.edges.map(e=>e.outer?e.id:null);
      const build=rows=>{
        const lo=[0,1,2].map(k=>rows.reduce((s,e)=>Math.min(s,e.a[k],e.b[k]),Infinity)),hi=[0,1,2].map(k=>rows.reduce((s,e)=>Math.max(s,e.a[k],e.b[k]),-Infinity));
        if(rows.length<=8)return {lo,hi,rows};
        const k=[0,1,2].sort((a,b)=>(hi[b]-lo[b])-(hi[a]-lo[a]))[0];rows.sort((a,b)=>(a.a[k]+a.b[k])-(b.a[k]+b.b[k]));const mid=Math.floor(rows.length/2);
        return {lo,hi,children:[build(rows.slice(0,mid)),build(rows.slice(mid))]};
      };
      this.root=this.rows.length?build(this.rows.slice()):null;
      this.tolerance=this.root?Math.max(...this.root.hi.map((x,k)=>x-this.root.lo[k]))**2*1e-16:0;
    }
    match(segments, boundary=null) {
      return segments.map(([a,b],i)=>{
        if(boundary&&!boundary[i])return null;
        const mid=a.map((x,k)=>x/2+b[k]/2);let found=null,best=this.tolerance;
        const visit=node=>{
          if(!node||mid.reduce((s,x,k)=>s+Math.max(node.lo[k]-x,0,x-node.hi[k])**2,0)>best)return;
          if(node.rows){for(const e of node.rows){const d=Math.max(distance(a,e.a,e.b),distance(b,e.a,e.b));if(d<=best&&(found===null||d<best)){found=e;best=d;}}}
          else for(const child of node.children)visit(child);
        };
        visit(this.root);return found?.outer?found.id:null;
      });
    }
    static distanceSquared=distance;
  }
  global.NativePlanarEdges=NativePlanarEdges;
})(typeof window==='undefined'?globalThis:window);
