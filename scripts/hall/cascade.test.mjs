import test from "node:test";
import assert from "node:assert/strict";
import {Swarm} from "../../site/forest-engine.js";
import {buildWorld} from "../../site/forest-world.js";
import {buildActors} from "../../site/forest-cast.js";

const quiet={x:0,y:0,inside:false};

test("fireflies keep flying between flashes across the full width of the hall",()=>{
  const swarm=new Swarm(),insects=swarm.flies;
  const traces=insects.map(()=>({off:0,on:0,darkMotion:0,peak:0}));
  const bins=new Uint16Array(18);
  let minimum=Infinity,maximum=0;
  for(let i=0;i<720;i++){
    swarm.step(i/60,1/60,quiet);
    let lit=0;
    insects.forEach((f,j)=>{
      const state=traces[j];
      if(i>0){
        const speed=60*Math.hypot(f.px-state.x,f.py-state.y);
        if(f.flash===0)state.darkMotion+=speed/60;
        state.peak=Math.max(speed,state.peak);
      }
      state.x=f.px;state.y=f.py;
      if(f.flash===0)state.off++;
      if(f.flash>.5){
        state.on++;lit++;
        if(f.px>=0&&f.px<1920&&f.py>=0&&f.py<1080)
          bins[Math.floor(f.px/320)+6*Math.floor(f.py/360)]++;
      }
    });
    minimum=Math.min(minimum,lit);maximum=Math.max(maximum,lit);
  }
  assert.ok(minimum>20&&maximum<99);
  for(const {off,on,peak,darkMotion} of traces){
    assert.ok(off>132&&on>52);
    assert.ok(peak<168&&darkMotion>10);
  }
  assert.ok(bins.every(n=>n>325),bins.toString());
});

test("crack, impact and cooling bursts are deterministic on a seek",()=>{
  const cloud=new Swarm();
  for(const [t,min] of [[8.49,15],[8.81,29],[10.1,0]]){
    const count=cloud.step(t,0,quiet);
    const again=new Swarm();
    assert.equal(again.step(t,0,quiet),count);
    assert.deepEqual(cloud.data.slice(0,count*8),again.data.slice(0,count*8));
    assert.ok(cloud.burstCount>=min);
    assert.ok(count<=cloud.data.length/8);
    if(t===10.1)assert.equal(cloud.burstCount,0);
  }
});

for(const compact of [false,true]){
  test((compact?"compact":"desktop")+" cascades, cut oak and gear rims have independent geometry",()=>{
    const {vault,court}=buildWorld(compact),actors=buildActors(compact,court);
    const collect=(mesh,kind)=>{
      const results=[];
      for(let k=0;k<mesh.vertices.length;k+=15)
        if(mesh.vertices[k+14]===kind)results.push(mesh.vertices.subarray(k,k+15));
      assert.ok(results.length>50);
      return results;
    };
    const streams=collect(vault,27),drops=collect(vault,28);
    assert.ok(Math.max(...streams.map(v=>v[2]))-Math.min(...streams.map(v=>v[2]))>600);
    // Five radial samples on the compact stream straddle the rear meridian.
    assert.ok(streams.some(v=>v[5]>.9)&&streams.some(v=>v[5]<(compact?-.79:-.9)));
    assert.ok(new Set(drops.map(v=>v[7])).size>=42);
    for(const kind of [40,41]){
      const branch=collect(court,kind);
      assert.ok(branch.some(v=>v[1]<164)&&branch.some(v=>v[1]>177));
      assert.ok(branch.some(v=>Math.abs(v[0])<2));
      assert.ok(branch.some(v=>Math.abs(v[0])>54));
    }
    const gears=collect(actors.model,31),axes=new Set(gears.map(v=>v[11]));
    assert.ok(axes.size>=(compact?3:17));
    for(const part of gears)assert.equal(part[11],part[12]);
    if(!compact)assert.ok(collect(actors.orb.model,31).length>900);
  });
}
