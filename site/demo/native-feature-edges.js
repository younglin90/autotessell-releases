/* Feature curves for display/picking. Native planar segment IDs are preserved
 * for submission; detected 3D curves are never presented as solver authority. */
(function (global) {
  'use strict';
  const sub = (a,b) => a.map((x,k)=>x-b[k]);
  const dot = (a,b) => a.reduce((s,x,k)=>s+x*b[k],0);
  const unit = v => { const n=Math.hypot(...v); return n>0?v.map(x=>x/n):null; };
  const angle = (a,b) => Math.acos(Math.max(-1,Math.min(1,dot(a,b))))*180/Math.PI;
  class NativeFeatureEdges {
    constructor(ledger, degrees=30) {
      this.ledger=ledger; this.degrees=degrees;
      this.matcher=new global.NativePlanarEdges(ledger);
      this.segments=this.matcher.segments;
      this.rows=ledger.edges.filter(e=>e.outer);
      const adjacent=new Map(), members=new Map();
      for(const e of this.rows) for(const v of [e.firstEndpoint,e.secondEndpoint]) {
        if(!adjacent.has(v)) adjacent.set(v,[]); adjacent.get(v).push(e);
      }
      const point=i=>ledger.points.slice(i*3,i*3+3);
      const other=(e,v)=>e.firstEndpoint===v?e.secondEndpoint:e.firstEndpoint;
      const links=new Map(this.rows.map(e=>[e.id,[]]));
      for(const [v,edges] of adjacent) {
        if(edges.length!==2) continue;
        const [a,b]=edges, da=unit(sub(point(other(a,v)),point(v))), db=unit(sub(point(other(b,v)),point(v)));
        if(da&&db&&180-angle(da,db)<degrees-1e-8) { links.get(a.id).push(b.id); links.get(b.id).push(a.id); }
      }
      const byId=new Map(this.rows.map(e=>[e.id,e])); this.groups=[]; this.groupOf=new Map();
      for(const edge of this.rows) {
        if(this.groupOf.has(edge.id)) continue;
        const pending=[edge.id], ids=[];
        while(pending.length) { const id=pending.pop(); if(members.has(id))continue; members.set(id,true);ids.push(id);for(const next of links.get(id))if(!members.has(next))pending.push(next); }
        ids.sort(); const id=ids[0];
        const length=ids.reduce((s,key)=>{const e=byId.get(key);return s+Math.hypot(...sub(point(e.firstEndpoint),point(e.secondEndpoint)));},0);
        this.groups.push({id,ids,length,boundary:ids.every(key=>byId.get(key).boundary!==false)});
        for(const key of ids)this.groupOf.set(key,id);
      }
      this.ids=ledger.edges.map(e=>e.outer?this.groupOf.get(e.id):null);
    }
    match(edges,boundary=null) { return this.matcher.match(edges,boundary).map(id=>this.groupOf.get(id)||null); }
    static detect(triangles,degrees=30) {
      const points=[],indices=new Map(),edges=new Map(); let nonmanifold=0,degenerate=0;
      const vertex=p=>{const key=p.map(x=>Object.is(x,-0)?0:x).join(',');if(!indices.has(key)){indices.set(key,points.length/3);points.push(...p);}return indices.get(key);};
      for(const tri of triangles) {
        if(tri.some(p=>p.length!==3||p.some(x=>!Number.isFinite(x))))throw new Error('유효하지 않은 STL 점입니다.');
        const ids=tri.map(vertex),u=sub(tri[1],tri[0]),v=sub(tri[2],tri[0]);
        const normal=unit([u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]);
        if(!normal){degenerate++;continue;}
        for(let k=0;k<3;k++) { const [a,b]=[ids[k],ids[(k+1)%3]].sort((x,y)=>x-y),id=`feature-${a}-${b}`;
          if(!edges.has(id))edges.set(id,{id,firstEndpoint:a,secondEndpoint:b,normals:[]});edges.get(id).normals.push(normal); }
      }
      const selected=[];
      for(const edge of edges.values()) {
        if(edge.normals.length>2){nonmanifold++;continue;}
        const boundary=edge.normals.length===1,turn=boundary?180:angle(...edge.normals);
        if(boundary||turn>=degrees-1e-8) { const {normals,...row}=edge;selected.push({...row,outer:true,boundary,angleDegrees:turn}); }
      }
      const model=new NativeFeatureEdges({points,edges:selected},degrees); model.nonmanifold=nonmanifold;model.degenerate=degenerate;return model;
    }
  }
  global.NativeFeatureEdges=NativeFeatureEdges;
})(typeof window==='undefined'?globalThis:window);
