import test from "node:test";
import assert from "node:assert/strict";
import {buildActors} from "../../site/forest-cast.js";
import {cross,sub} from "../../site/forest-model.js";

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

// A nail has a different material ID, so it cannot share indices with skin.
// Only weld those seams where all position and skinning data match exactly.
function surfaces({model:{vertices:v,indices},cast,rig}){
  const owner=new Map();
  const arms=cast.filter(p=>!p.robot).flatMap(p=>p.arms);
  const groups=arms.map(arm=>{
    const g={points:new Map(),triangles:[],nailBones:new Set(),arm};
    for(const id of [arm.fore,arm.hand,...arm.fingers.flat()])owner.set(id,g);
    return g;
  });
  for(let k=0;k<indices.length;k+=3){
    const material=v[indices[k]*15+14];
    if(material!==20&&material!==21)continue;
    const g=owner.get(v[indices[k]*15+11]);
    assert.ok(g);
    const triangle=[];
    for(let i=k;i<k+3;i++){
      const j=15*indices[i];
      assert.equal(v[j+14],material);
      assert.ok(g===owner.get(v[j+11])&&g===owner.get(v[j+12]));
      const key=[v[j],v[j+1],v[j+2],v[j+11],v[j+12],v[j+13]].join(",");
      if(!g.points.has(key))g.points.set(key,j);
      triangle.push(g.points.get(key));
      if(material===21)g.nailBones.add(v[j+12]);
    }
    g.triangles.push(triangle);
  }
  for(const group of groups)group.name=rig.bones[group.arm.hand].name;
  return groups;
}

function connected(group,v){
  const {points,triangles,arm,name,nailBones}=group;
  const seam=new Map(),edges=new Map(),links=new Map();
  for(const p of points.values())links.set(p,new Set());
  for(const t of triangles){
    assert.equal(new Set(t).size,3,name);
    for(let k=0;k<3;k++){
      const a=t[k],b=t[(k+1)%3];
      links.get(a).add(b);links.get(b).add(a);
      const key=Math.min(a,b)+":"+Math.max(a,b);
      if(!edges.has(key))edges.set(key,[]);
      edges.get(key).push([a,b]);
    }
  }
  for(const edge of edges.values()){
    const [[a,b]]=edge;
    if(edge.length===1){
      // Only the open ring inside the rolled sleeve may be a boundary.
      assert.equal(v[a+11],arm.fore,name);assert.equal(v[a+13],0,name);
      assert.ok(!seam.has(a));seam.set(a,b);
    }else{
      assert.equal(edge.length,2,name);
      assert.ok(edge[1][0]===b&&edge[1][1]===a,name+" winding");
    }
  }
  const first=seam.keys().next().value;
  assert.ok(seam.size>=24,name);
  let id=first;
  do{
    const next=seam.get(id);
    assert.ok(seam.delete(id),name);id=next;
  }while(id!==first);
  assert.equal(seam.size,0,name+" extra boundary");
  const reached=new Set([first]);
  for(const i of reached)for(const k of links.get(i))reached.add(k);
  assert.equal(reached.size,points.size,name+" disconnected patch");
  assert.equal(points.size-edges.size+triangles.length,1,name+" topology");
  const expected=name==="Elias.hand.1"?[]:arm.fingers.slice(1).map(pair=>pair[1]);
  assert.deepEqual(nailBones,new Set(expected));
}

// Look for a triangle edge crossing the interior of a non-neighbouring
// triangle. An axis sweep limits narrow-phase checks to overlapping boxes.
function pierced([a,b,c],other){
  const u=sub(b,a),v=sub(c,a),n=cross(u,v),d=dot(n,a);
  const side=other.map(p=>dot(n,p)-d);
  for(let i=0;i<3;i++){
    const j=(i+1)%3,s=side[i],t=side[j];
    if(Math.min(s,t)>=-1e-9||Math.max(s,t)<=1e-9)continue;
    const f=s/(s-t),x=other[i],y=other[j];
    const r=sub([x[0]+(y[0]-x[0])*f,x[1]+(y[1]-x[1])*f,x[2]+(y[2]-x[2])*f],a);
    const w=dot(cross(u,r),n),z=dot(cross(r,v),n);
    if(w>1e-9&&z>1e-9&&w+z<dot(n,n)-1e-9)return true;
  }
  return false;
}
function intersections(group,v,m,time){
  const points=new Map();
  for(const i of group.points.values()){
    const a=v[i+11]*12,b=v[i+12]*12,w=v[i+13];
    const coord=k=>m[k]*v[i]+m[k+1]*v[i+1]+m[k+2]*v[i+2]+m[k+3];
    points.set(i,[0,4,8].map(k=>coord(a+k)*(1-w)+coord(b+k)*w));
  }
  const faces=group.triangles.map(ids=>{
    const p=ids.map(i=>points.get(i)),[a,b,c]=p;
    const l=[0,1,2].map(k=>Math.min(a[k],b[k],c[k]));
    const r=[0,1,2].map(k=>Math.max(a[k],b[k],c[k]));
    return {p,ids,l,r};
  }).sort((a,b)=>a.l[0]-b.l[0]);
  for(let i=0;i<faces.length;i++){
    const a=faces[i];
    for(let j=i+1;j<faces.length;j++){
      const b=faces[j];
      if(b.l[0]>a.r[0])break;
      if(a.l[1]>b.r[1]||b.l[1]>a.r[1]||a.l[2]>b.r[2]||b.l[2]>a.r[2])continue;
      if(a.ids.some(id=>b.ids.includes(id)))continue;
      if(pierced(a.p,b.p)||pierced(b.p,a.p))assert.fail(group.name+" surface crossing at "+time+" seconds");
    }
  }
}
for(const compact of [false,true]){
  const tier=compact?"compact":"desktop";
  const scene=buildActors(compact),groups=surfaces(scene),v=scene.model.vertices;
  test(tier+" wrist, thumb, webs, nails and fingertips form one skin per arm",()=>{
    assert.equal(groups.length,4);
    for(const g of groups)connected(g,v);
  });
  test(tier+" hand surfaces do not pierce one another in 33 animated poses",()=>{
    let frame=0;
    for(let i=0;i<=32;i++){
      const t=i*.375;
      while(frame/60<=t){
        scene.animate(frame/60,1/60,[0,0],0,{inside:false,x:0,y:0});frame++;
      }
      for(const g of groups)intersections(g,v,scene.rig.data,t);
    }
  });
}
