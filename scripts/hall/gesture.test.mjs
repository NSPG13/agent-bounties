import test from "node:test";
import assert from "node:assert/strict";
import {buildActors} from "../../site/forest-cast.js";
import {castPoint as P,toShot} from "../../site/forest-model.js";
const transform=(m,b,p)=>[0,1,2].map(i=>{
  const k=b*12+4*i;
  return m[k]*p[0]+m[k+1]*p[1]+m[k+2]*p[2]+m[k+3];
});
for(const compact of [false,true]){
  test((compact?"compact":"desktop")+" speaker presents, retracts to knee and gestures again without clipping",t=>{
    const actors=buildActors(compact),man=actors.cast[0],arm=man.arms[1];
    const finger=arm.fingers[2][1],point=P([935,285,2495]);
    const v=actors.model.vertices,knee=P(man.legs[1].knee);
    const ids=new Set([arm.hand,...arm.fingers.flat()]),points=[];
    for(let j=0;j<v.length;j+=15){
      if(ids.has(v[j+11])||ids.has(v[j+12]))points.push(j);
    }
    let clearance=Infinity,last,peak=0;
    const steps=[];
    for(let f=0;f<=14*60;f++){
      const m=actors.animate(f/60,1/60,[0,0],0,{inside:false});
      const tip=toShot(transform(m,finger,point));
      if(last)peak=Math.max(peak,Math.hypot(tip[0]-last[0],tip[1]-last[1]));
      last=tip;steps.push(tip);
      // Check both skin influences and the actual knee ellipsoid. Sample
      // every fourth vertex around each finger at the display cadence.
      for(let i=f%4;i<points.length;i+=4){
        const j=points[i],w=v[j+13];
        let q=0;
        for(let r=0;r<3;r++){
          const a=12*v[j+11]+4*r,b=12*v[j+12]+4*r;
          let x=m[a+3]*(1-w)+m[b+3]*w-knee[r];
          for(let k=0;k<3;k++)x+=(m[a+k]*(1-w)+m[b+k]*w)*v[j+k];
          q+=x*x;
        }
        clearance=Math.min(clearance,Math.sqrt(q));
      }
    }
    t.diagnostic(JSON.stringify({clearance,peak}));
    for(const f of [0,166,252,410,600,674,831])assert.ok(steps[f][1]>781&&steps[f][0]<898,JSON.stringify(steps[f]));
    for(const f of [70,335,490,755])assert.ok(steps[f][1]<761&&steps[f][0]>916,JSON.stringify(steps[f]));
    assert.ok(peak<6,"finger jumped across frames");
    assert.ok(clearance>17.94,"the hand entered the knee surface");
  });
}
