import test from "node:test";
import assert from "node:assert/strict";
import {Swarm} from "../../site/forest-engine.js";

const away={x:0,y:0,inside:false};
function flight(cloud,t,dt=0){
  const count=cloud.step(t,dt,away);
  return cloud.data.slice((count-cloud.sparks.length)*8,count*8);
}
test("char rises from the actual fuel bed at independently changing depths",()=>{
  const cloud=new Swarm();
  let near=Infinity,far=0;
  for(let i=0;i<cloud.sparks.length;i++){
    const [a,b]=cloud.sparks[i].seed,rate=.247+.57*b,start=(1-a)/rate;
    const point=t=>flight(cloud,t).slice(i*8,i*8+8);
    const [x,y,z,,energy]=point(start+.0001);
    assert.ok(Math.hypot((x-950)*z/2280,z-2280)<92);
    assert.ok((y-660)*z/2280>178&&(y-660)*z/2280<202);
    assert.ok(energy<.00001);
    near=Math.min(near,z);far=Math.max(far,z);
    const high=point(start+.66/rate);
    assert.ok(high[1]<y-72&&high[4]>0&&high[5]<.4);
    assert.ok(Math.abs(high[2]-z)>.001);
    const next=point(start+1.0001/rate);
    assert.ok(Math.hypot(x-next[0],z-next[2])>20);
    assert.ok(point(start+.99999/rate)[4]<.00001);
  }
  assert.ok(near<2220&&far>2340);
});
test("velocity matches the projected trajectory, including a scatter impulse",()=>{
  const cloud=new Swarm(),h=.002,t=3.71;
  const before=flight(cloud,t-h);
  cloud.scatter(975,777);
  const initial=cloud.sparks.map(p=>p.age);
  const middle=flight(cloud,t,h),after=flight(cloud,t+h,h);
  let valid=0,impulses=0;
  for(let i=0;i<cloud.sparks.length;i++){
    const spark=cloud.sparks[i],k=i*8;
    if(spark.age<initial[i])continue;
    if(Math.abs(spark.vx)>2)impulses++;
    for(let j=0;j<2;j++){
      const measured=(after[k+j]-before[k+j])/(2*h);
      assert.ok(Math.abs(measured-middle[k+6+j])<.08);
    }
    valid++;
  }
  assert.ok(valid>=77&&impulses>20);
});
test("seeks reproduce all ember coordinates and light after an interrupted flight",()=>{
  const a=new Swarm(),b=new Swarm();
  flight(a,.15);
  a.scatter(941,824);
  flight(a,.20,.05);
  const end=flight(a,13.69,.125);
  assert.deepEqual(end,flight(b,13.69));
  assert.equal(end.length,640);
  assert.ok(end.every(Number.isFinite));
});
