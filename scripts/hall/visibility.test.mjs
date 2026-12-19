import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {gunzipSync} from "node:zlib";
import {buildWorld} from "../../site/forest-world.js";
import {buildActors} from "../../site/forest-cast.js";
import {foliageOrder,homepageMasks,visibilityRuns,visibilityStreams} from "../../site/forest-engine.js";

const bit=(bits,i)=>!!(bits[i>>>3]&(1<<(i&7)));

for(const compact of [false,true]){
  const tier=compact?"compact":"desktop";
  const world=buildWorld(compact),actors=buildActors(compact,world.court);
  const meshes=[actors.model,actors.orb.model,world.court,world.growth];
  const bytes=gunzipSync(readFileSync(new URL(
    "../../site/assets/forest/hall-occlusion"+(compact?"-small":"")+".bin",import.meta.url)));
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  const streams=visibilityStreams(buffer,meshes);
  const masks=homepageMasks(streams,world);
  test(tier+" camera masks fail open on changed geometry and older light files",()=>{
    assert.equal(masks.length,3);
    assert.ok(masks.every(mask=>mask.some(x=>x!==0)&&mask.some(x=>x!==255)));
    // The courtyard can hide foliage. Changing only the court must also
    // invalidate the camera mask for the foliage.
    const court=world.court,v=court.vertices,i=court.indices;
    const old=v[0];
    try{v[0]+=1;assert.deepEqual(homepageMasks(streams,world),[])}finally{v[0]=old}
    const index=i[0];
    try{i[0]=i[1];assert.deepEqual(homepageMasks(streams,world),[])}finally{i[0]=index}
    assert.equal(homepageMasks(streams,world).length,3);
    const tail=16+streams.reduce((s,b)=>s+b.length,0);
    const oldStreams=visibilityStreams(buffer.slice(0,tail),meshes);
    assert.equal(oldStreams.length,4);
    assert.deepEqual(homepageMasks(oldStreams,world),[]);
    const malformed=buffer.slice(0);
    new DataView(malformed).setUint32(tail+8,0xffffffff,true);
    assert.deepEqual(visibilityStreams(malformed,meshes),[]);
  });

  test(tier+" visibility bits stay with the right leaf triangles across both draws",()=>{
    const {vertices:v,indices:i}=world.growth;
    const {out,split,mask}=foliageOrder(v,i,masks[2]);
    const ids=new Map();
    // Vertex triples are unique within a generated patch.
    for(let j=0;j<i.length;j+=3)ids.set(i[j]+","+i[j+1]+","+i[j+2],j/3);
    assert.equal(ids.size,i.length/3);
    for(let j=0;j<out.length;j+=3){
      const id=ids.get(out[j]+","+out[j+1]+","+out[j+2]);
      assert.equal(bit(mask,j/3),bit(masks[2],id));
    }
    for(const [start,end] of [[0,split],[split,out.length]]){
      const range=out.subarray(start,end);
      const keep=visibilityRuns(v,range,true,mask,start/3),scratch=new range.constructor(range.length);
      const count=keep(64000,64000,scratch);
      let n=0;
      for(let j=start;j<end;j+=3)if(!bit(mask,j/3)){
        for(let k=j;k<j+3;k++)assert.equal(scratch[n++],out[k]);
      }
      assert.equal(count,n);
      assert.ok(n>0&&n<range.length);
    }
  });
}

test("only opaque foreground coverage can hide a swept triangle",async()=>{
  const {hidden}=await import("./occluded.mjs");
  // The two triangles share a long interior diagonal. The first target
  // straddles it. The others approach a silhouette, sit in front of the
  // wall or swing past an edge given their full wind envelope.
  const vertices=(v,z,sway=0,kind=40)=>v.flatMap(([u,y])=>
    [u*z/2280,y*z/2280,z,0,0,-1,0,0,1,1,1,0,sway,0,kind]);
  const wall={vertices:vertices([[-24,-28],[24,-28],[24,28],[-24,28]],2400,0,21),
    indices:[0,1,2,0,2,3]};
  const patch=(x,z,s)=>vertices([[x-1,-2],[x+1,-2],[x,2]],z,s);
  const leaves={vertices:[...patch(0,2800,0),...patch(23,2800,0),
    ...patch(0,2350,0),...patch(20,2500,3),...patch(20,2500,0)],
    indices:Array.from({length:15},(_,i)=>i)};
  const empty={vertices:[],indices:[]};
  const masks=hidden([wall,empty,leaves]);
  assert.equal(masks[0][0],0);
  assert.equal(masks[2][0],0b10001);
  for(const material of [27,28,40,41]){
    const dynamic={...wall,vertices:wall.vertices.map((v,i)=>i%15===14?material:v)};
    assert.equal(hidden([dynamic,empty,leaves])[2][0],0,"moving object became a static occluder");
  }
  // The same wall considered as foliage cannot hide anything behind it.
  assert.equal(hidden([empty,empty,{vertices:wall.vertices.concat(patch(0,2800,0)),
    indices:wall.indices.concat(4,5,6)}])[2][0],0);
});
