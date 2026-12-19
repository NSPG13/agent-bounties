import test from "node:test";
import assert from "node:assert/strict";
import {Swarm} from "../../site/forest-engine.js";

const outside={x:0,y:0,inside:false};
test("a localized click scatters insects without moving the rest of the forest",()=>{
  const cloud=new Swarm();
  cloud.step(0,0,outside);
  const fly=cloud.flies[0];
  cloud.scatter(fly.px+8,fly.py);
  const far=cloud.flies.find(f=>Math.hypot(f.px-fly.px,f.py-fly.py)>600);
  assert.equal(far.vx,0);
  assert.ok(fly.vx < -200);
  for(let i=1;i<=24;i++)cloud.step(i/60,1/60,outside);
  assert.ok(fly.dx < -32);
  for(let i=25;i<=300;i++)cloud.step(i/60,1/60,outside);
  assert.ok(Math.abs(fly.dx)<.3);
});
test("embers react to proximity and respawn without carrying impulse",()=>{
  const cloud=new Swarm();
  cloud.step(0,0,outside);
  const spark=cloud.sparks.find(s=>s.age<.6);
  cloud.scatter(spark.px+10,spark.py);
  cloud.step(.05,.05,outside);
  assert.ok(spark.dx < -3);
  for(let i=2;i<=100;i++)cloud.step(i*.05,.05,outside);
  assert.equal(spark.dx,0);
});
test("pointer repulsion, independent paths and one bounded draw buffer",()=>{
  const cloud=new Swarm(), point=cloud.flies[25], buffer=cloud.data;
  cloud.step(0,0,outside);
  cloud.step(.016,.016,{x:point.px-15,y:point.py,inside:true});
  assert.ok(point.vx>0);
  for(let i=1;i<600;i++) {
    const count=cloud.step(i/60,1/60,outside);
    assert.equal(cloud.data,buffer);
    assert.ok(count>=80 && count<=296);
  }
  assert.ok(buffer.every(Number.isFinite));
});
