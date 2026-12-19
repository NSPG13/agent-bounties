import test from "node:test";
import assert from "node:assert/strict";
import {castPoint,toShot} from "../../site/forest-model.js";
import {buildActors} from "../../site/forest-cast.js";
import {buildWorld} from "../../site/forest-world.js";

function project(matrix,bone,point){
  return toShot([0,1,2].map(axis=>{
    const i=bone*12+axis*4;
    return matrix[i+3]+point[0]*matrix[i]+point[1]*matrix[i+1]+point[2]*matrix[i+2];
  }));
}
for(const compact of [false,true]){
  const tier=compact?"compact":"desktop";
  test(tier+" Aster extends her palm, turns, holds, then returns without snapping",()=>{
    const actors=buildActors(compact),aster=actors.cast[2];
    const tip=aster.arms[1].fingers[2][1],hand=aster.arms[0].hand;
    const finger=castPoint([395,249,2168]),wrist=actors.rig.bones[hand].origin;
    const poses=[];
    for(let frame=0;frame<=720;frame++){
      const pose=actors.animate(frame/60,1/60,[0,0],0,{inside:false});
      const [x,y]=project(pose,tip,finger),[u,v]=project(pose,hand,wrist);
      const look=pose[aster.head*12+2],pitch=pose[aster.head*12+4];
      const last=poses.at(-1);
      if(last){
        assert(Math.hypot(last.x-x,last.y-y)<2.5,"hand discontinuity at "+frame);
        assert(Math.abs(last.look-look)<.025,"head discontinuity at "+frame);
      }
      poses.push({x,y,u,v,look,pitch});
    }
    for(const start of [0,360]){
      const rest=poses[start],open=poses[start+90],turn=poses[start+192];
      assert(open.x-rest.x>14 && open.y-rest.y>8,"sweep out from chin");
      assert(open.pitch<-.11 && rest.pitch>.08,"chin rises with the offer");
      assert(Math.abs(open.look)<.09 && turn.look>.42,"look around after opening");
      assert(poses[start+240].look>.42 && turn.y>724,"hold palm through turn");
      const end=poses[start+345];
      assert(Math.hypot(end.x-rest.x,end.y-rest.y)<10 && Math.abs(end.look)<.08);
      assert(Math.hypot(turn.u-rest.u,turn.v-rest.v)<12,"resting wrist stays by the knee");
    }
  });
  test(tier+" bench coping and both lower courses terminate in bare cut stone",()=>{
    const v=buildWorld(compact).court.vertices;
    for(const side of [-1,1]){
      const rows=new Set();
      for(let i=0;i<v.length;i+=15){
        const a=Math.atan2(v[i],v[i+2]-2280)*side;
        if(a<1.85||a>1.9||v[i+1]<166||v[i+1]>244)continue;
        const r=Math.hypot(v[i],v[i+2]-2280);
        if(r<333||r>521||v[i+14]!==30)continue;
        assert(v[i+8]>v[i+9]&&v[i+9]>v[i+10],"mineral pigment");
        for(const y of [169,195,218])if(Math.abs(v[i+1]-y)<2)rows.add(y);
      }
      assert.equal(rows.size,3,"coping and both courses on side "+side);
    }
  });
}
