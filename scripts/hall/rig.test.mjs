import test from "node:test";
import assert from "node:assert/strict";
import {buildActors} from "../../site/forest-cast.js";
import {buildWorld} from "../../site/forest-world.js";

const still={x:0,y:0,inside:false};
const matrix=(p,i)=>p.slice(i*12,i*12+12);
const snapshot=(a,t)=>a.animate(t,1/60,[0,0],0,still).slice();
const actors=buildActors();
test("each actor has a volumetric mesh and a parent-ordered rig",()=>{
  const {model,orb,rig,cast}=actors;
  assert.equal(cast.filter(a=>a.robot).length,4);
  assert.equal(cast.filter(a=>!a.robot).length,2);
  assert.equal(rig.bones.length,252);
  const depth=new Map();
  const owners=[0];
  for(let i=1;i<rig.bones.length;i++){
    const b=rig.bones[i];
    assert(b.parent<i);
    owners[i]=b.parent===0?i:owners[b.parent];
    if(i===owners[i])depth.set(i,[Infinity,-Infinity]);
  }
  assert.equal(depth.size,7);
  for(const {vertices:v,indices} of [model,orb.model]){
    assert(v.every(Number.isFinite));
    assert(indices.every(i=>i<v.length/15));
    for(let i=0;i<v.length;i+=15){
      const id=owners[v[i+11]];
      assert(id>0&&id===owners[v[i+12]]);
      assert(v[i+13]>=0&&v[i+13]<=1);
      const bounds=depth.get(id);
      bounds[0]=Math.min(bounds[0],v[i+2]);bounds[1]=Math.max(bounds[1],v[i+2]);
    }
  }
  for(const [id,[lo,hi]] of depth)assert(hi-lo>40,rig.bones[id].name);
});
test("six and twelve seconds do not restart the performance or drift the seated roots",()=>{
  const a=snapshot(actors,0),b=snapshot(actors,6),c=snapshot(actors,12);
  for(const actor of [...actors.cast,actors.orb]){
    assert.notDeepEqual(matrix(a,actor.head),matrix(b,actor.head));
    assert.notDeepEqual(matrix(b,actor.head),matrix(c,actor.head));
    if(actor!==actors.orb)assert.deepEqual(matrix(a,actor.root),matrix(c,actor.root));
  }
  const moving=actors.cast[0].arms[1].hand;
  assert.notDeepEqual(matrix(a,moving),matrix(b,moving));
  for(const time of [1,18.9,258.32,3600,86400]){
    const pose=snapshot(actors,time);
    assert(pose.every(Number.isFinite));
    assert.equal(pose.length,256*12);
  }
});
test("the closest robot responds more strongly and settles",()=>{
  const a=buildActors();
  const bot=a.cast[2],far=a.cast[5],p=bot.position;
  a.attend(470+p[0]*.5,585+p[1]*.5);
  for(let i=0;i<9;i++)snapshot(a,i/60);
  assert(bot.look>far.look*3);
  for(let i=9;i<330;i++)snapshot(a,i/60);
  assert(bot.look<.001);
});
test("compact LOD retains seven skeletons and reduces the mesh load",()=>{
  function count(a,small){
    const {strips,...meshes}=buildWorld(small);
    assert.equal(strips.length,10);
    for(const {points} of strips)assert(points.length>1&&points.every(p=>p.length===3&&p.every(Number.isFinite)));
    return [a.model,a.orb.model,...Object.values(meshes)].reduce((sum,m)=>{
      assert(m.vertices.every(Number.isFinite));
      assert(m.indices.every(i=>i<m.vertices.length/15));
      return sum+m.indices.length/3;
    },0);
  }
  const low=buildActors(true);
  assert.equal(low.rig.bones.length,actors.rig.bones.length);
  const desktop=count(actors,false),compact=count(low,true);
  console.log({desktop,compact});assert(compact<desktop*.9);
});

// An index across a seam would sample a neighboring actor, especially on
// smaller mips. Check both tessellations against the actual atlas layout.
test("cast materials stay within the correct 4K UV island at both LODs",()=>{
  for(const a of [actors,buildActors(true)]){
    const v=a.model.vertices;
    for(let k=0;k<v.length;k+=15){
      if(v[k+14]===24||(v[k+14]>=26&&v[k+14]<=31)){
        assert(v[k+6]>=0&&v[k+6]<=1&&v[k+7]>=0&&v[k+7]<=1);
        continue;
      }
      if((v[k+14]>=17&&v[k+14]<=19)||v[k+14]===23){
        assert(Math.hypot(v[k+6],v[k+7])<=1.00001);
        continue;
      }
      const id=v[k+11],u=v[k+6]*4044,y=v[k+7]*1254;
      const people=id<a.cast[2].root;
      const x=people?1254:id<a.cast[4].root?0:2790;
      assert(u>x&&u<x+(people?1536:1254));
      assert(y>0&&y<(people?1024:1254));
    }
    const scout=a.orb.model.vertices;
    for(let k=0;k<scout.length;k+=15)if(scout[k+14]===9){
      assert(scout[k+6]*4044>1254&&scout[k+6]*4044<2790);
      assert(scout[k+7]*1254>0&&scout[k+7]*1254<1024);
    }
  }
});

// The printed spirals in the donor material cannot serve as pupils. Require
// one centred, radially mapped dome per opening, even on the compact rig.
test("optics stay concentric and seated throughout a moving shot",()=>{
  const point=(pose,bone,p)=>[0,1,2].map(row=>{
    const k=bone*12+row*4;
    return pose[k]*p[0]+pose[k+1]*p[1]+pose[k+2]*p[2]+pose[k+3];
  });
  const dist=(p,q)=>Math.hypot(...p.map((x,i)=>x-q[i]));
  for(const scene of [actors,buildActors(true)]){
    const lenses=[];
    for(const {vertices:v} of [scene.model,scene.orb.model]){
      let lens;
      for(let k=0;k<v.length;k+=15){
        const kind=v[k+14];
        if(kind<17||kind>19)continue;
        const p=Array.from(v.slice(k,k+3)),r=Math.hypot(v[k+6],v[k+7]);
        const bone=v[k+11];
        assert.equal(v[k+12],bone);
        assert(r<=1.00001);
        if(r<1e-6&&(!lens||dist(lens.center,p)>.001)){
          lens={center:p,bone,kind,rings:new Map(),name:scene.rig.bones[bone].name};
          lenses.push(lens);
        }
        assert.equal(lens.bone,bone);
        const key=Math.round(r*1000);
        const radius=dist(p,lens.center);
        if(lens.rings.has(key))assert(Math.abs(lens.rings.get(key)-radius)<.001);
        else lens.rings.set(key,radius);
      }
    }
    assert.deepEqual(lenses.map(l=>[l.name,l.kind]),[
      ["Pip.optics",17],["Pip.optics",17],["Lux.optics",18],["Lux.optics",18],
      ["Rook.optics",19],["Scout.optics",17],["Scout.optics",17]
    ]);
    for(const l of lenses)assert(l.rings.size>=8&&l.rings.has(0)&&l.rings.has(1000));
    for(let i=0;i<120;i++){
      const t=i/6;
      if(i%10===0)scene.attend(715,699);
      const pose=scene.animate(t,1/60,[Math.sin(2*t),Math.cos(t)],i%2,still);
      for(const l of lenses){
        const head=scene.rig.bones[l.bone].parent;
        const travel=dist(point(pose,l.bone,l.center),point(pose,head,l.center));
        assert(travel<.21,l.name+" left its seat at "+t);
      }
    }
  }
});

test("secondary draws reuse in-bounds actor vertices without crossing materials",()=>{
  for(const a of [actors,buildActors(true)]){
    for(const mesh of [a.model,a.orb.model]){
      const {indices,secondary,vertices}=mesh;
      assert.equal(secondary.constructor,indices.constructor);
      assert(secondary.length>0&&secondary.length<indices.length*.55);
      assert.equal(secondary.length%3,0);
      for(let i=0;i<secondary.length;i+=3){
        const k=vertices[secondary[i]*15+14];
        assert(k!==15&&k!==21);
        for(let j=i;j<i+3;j++){
          assert(secondary[j]<vertices.length/15);
          assert.equal(vertices[secondary[j]*15+14],k);
        }
      }
    }
    const rest=snapshot(a,0);
    const first=a.jawCentre.slice();
    snapshot(a,2.4);
    assert(first.every(Number.isFinite)&&a.jawCentre.every(Number.isFinite));
    assert.notDeepEqual(first,a.jawCentre);
    assert(rest.length>=a.rig.bones.length*12);
  }
});
test("32-byte vertices preserve skinning, leaf UV precision, phase and sway",async()=>{
  const {packVertices}=await import("../../site/forest-engine.js");
  const {growth,court,vault}=buildWorld(false);
  for(const mesh of [actors.model,actors.orb.model,vault,court,growth]){
    const floatWind=mesh===growth;
    const data=packVertices(mesh.vertices,floatWind),v=mesh.vertices;
    const b=new Uint8Array(data.buffer),normals=new Uint32Array(data.buffer);
    const short=new Uint16Array(data.buffer),stride=8;
    assert.equal(data.byteLength,v.length/15*32);
    assert.equal(data.length,v.length/15*stride);
    for(let i=0,k=0;i<v.length;i+=15,k+=stride){
      for(let j=0;j<3;j++){
        assert.equal(v[i+j],data[k+j]);
        const x=(normals[k+3]>>>(10*j))&1023;
        assert(Math.abs((x>=512?x-1024:x)/511-v[i+3+j])<=.001);
      }
      if(floatWind){
        for(let j=0;j<2;j++)assert(Math.abs(short[k*2+8+j]/65535-v[i+6+j])<.5/65535+1e-9);
        for(let j=0;j<3;j++){
          const colour=((normals[k+5]>>>(j*10))&1023)*2/1023;
          assert(Math.abs(colour-v[i+8+j])<=1/1023);
        }
        assert.equal(data[k+6],v[i+11]);
        const category=Math.floor(data[k+7]/4);
        assert.equal(category+40,v[i+14]);
        assert(v[i+12]>=0&&v[i+12]<4);
        assert(Math.abs(data[k+7]-category*4-v[i+12])<.000001);
      }else{
        assert.equal(v[i+6],data[k+4]);assert.equal(v[i+7],data[k+5]);
        const offset=k*4+24;
        for(let j=0;j<3;j++)assert(Math.abs(b[offset+j]/255-v[i+8+j])<.002);
        for(const j of [0,1,3])assert.equal(b[offset+4+j],v[i+11+j]);
        assert(Math.abs(b[offset+6]/255-v[i+13])<=.002);
      }
    }
  }
});

test("the hearth occluders reuse every wood, coal and lip triangle exactly once",async()=>{
  const {fuelIndices}=await import("../../site/forest-engine.js");
  for(const compact of [false,true]){
    const {vertices,indices}=buildWorld(compact).court;
    // The split bevels put the courtyard above the 16-bit index limit.
    const high=indices.reduce((a,b)=>Math.max(a,b),0);
    assert.equal(indices.BYTES_PER_ELEMENT,vertices.length/15>65535?4:2);
    assert.equal(high,vertices.length/15-1);
    const cut=fuelIndices(vertices,indices);
    assert.equal(cut.constructor,indices.constructor);
    assert(cut.length>0&&cut.length<indices.length*.31);
    let j=0;
    const kinds=new Set();
    for(let k=0;k<indices.length;k+=3){
      const material=vertices[indices[k]*15+14];
      if(![35,36,37,40,41].includes(material))continue;
      kinds.add(material);
      for(let i=0;i<3;i++){
        assert.equal(cut[j++],indices[k+i]);
        assert.equal(vertices[indices[k+i]*15+14],material);
      }
    }
    assert.equal(j,cut.length);assert.equal(kinds.size,5);
  }
});

test("all mechanical spindles sit on one rigid axle at the front of the limb",()=>{
  for(const a of [actors,buildActors(true)]){
    const v=a.model.vertices,byBone=new Map();
    for(let k=0;k<v.length;k+=15){
      if(v[k+14]!==23)continue;
      const b=v[k+11],bone=a.rig.bones[b];
      assert.equal(v[k+12],b);
      const radius=Math.hypot(v[k+6],v[k+7]);
      assert(radius<=1.00001);
      if(!byBone.has(b))byBone.set(b,new Map());
      const sizes=byBone.get(b),key=Math.round(radius*1000);
      if(!sizes.has(key))sizes.set(key,[]);
      sizes.get(key).push(v[k+2]);
      assert(v[k+2]<bone.origin[2]);
    }
    const mechanical=a.cast.slice(2);
    if(a!==actors){assert.equal(byBone.size,0);continue}
    assert.equal(byBone.size,32);
    for(const robot of mechanical){
      for(const b of [...robot.arms.flatMap(r=>[r.upper,r.fore]),...robot.legs.flatMap(r=>[r.lower,r.foot])]){
        const rings=byBone.get(b),name=a.rig.bones[b].name;
        assert(rings&&rings.has(0)&&rings.has(1000),name);
        const caps=rings.get(0);
        assert.equal(Math.min(...caps),Math.max(...caps));
        const depth=a.rig.bones[b].origin[2]-caps[0];
        assert(depth>=(name.includes(".shin.")?12:7),name);
      }
    }
  }
});
test("hands, guard plates and the waist use separate material regions",()=>{
  for(const a of [actors,buildActors(true)]){
    const {vertices:v}=a.model;
    const [pip,lux,rook]=a.cast.slice(3);
    const plates=new Set([pip.legs[1].upper,lux.legs[0].upper,rook.legs[0].upper]);
    const hands=new Set(),seen=new Set();
    for(let k=0;k<v.length;k+=15){
      const id=v[k+11],kind=v[k+14];
      const x=v[k+6]*4044,y=v[k+7]*1254;
      if(kind===24)hands.add(id);
      if(kind===3){
        assert(!plates.has(id));
        if(id===pip.spine)assert(y<660);
        if(id===lux.legs[0].lower)assert(y>777);
        if(id===rook.legs[0].lower)assert(y>862);
      }
      if(kind!==25)continue;
      assert(plates.has(id));
      seen.add(id);
      if(id===pip.legs[1].upper)assert(x>329&&x<559&&y>662&&y<805);
      else assert(x>3595&&x<3750&&y>748&&y<864);
    }
    assert.deepEqual(seen,plates);
    for(const bot of a.cast.slice(2))for(const arm of bot.arms){
      assert(hands.has(arm.hand));
      assert.equal(arm.fingers.length,5);
      for(const [a,b] of arm.fingers)assert(hands.has(a)&&hands.has(b));
    }
  }
});

test("both LODs keep the moon's offscreen casters and twelve sole contacts",async()=>{
  const {canopyIndices,contactField}=await import("../../site/forest-engine.js");
  for(const compact of [false,true]){
    const a=compact?buildActors(true):actors;
    const {court,growth}=buildWorld(compact);
    for(const mesh of [growth,court]){
      const {indices,vertices:v}=mesh;
      const selected=canopyIndices(v,indices,mesh===growth);
      assert.equal(selected.constructor,indices.constructor);
      assert(selected.length>1000&&selected.length<indices.length);
      assert.equal(selected.length%3,0);
      const present=new Set();
      for(let i=0;i<selected.length;i+=3){
        const m=v[15*selected[i]+14];
        present.add(m);
        for(let k=i;k<i+3;k++){
          assert(selected[k]<v.length/15);
          assert.equal(v[15*selected[k]+14],m);
        }
      }
      if(mesh===growth)assert(present.has(40)&&present.has(41)&&present.has(42));
      else assert(present.has(30)&&!present.has(32)&&present.has(35)&&!present.has(39));
    }
    const {grid,w,h}=contactField(a),v=a.model.vertices;
    assert.equal(grid.length,w*h);
    assert.equal(grid[0],0);
    for(const artist of a.cast)for(const leg of artist.legs){
      let minimum=255,points=0;
      for(let i=0;i<v.length;i+=15){
        if(v[i+11]!==leg.foot||v[i+1]<leg.landing-.9)continue;
        const x=Math.floor((v[i]+w)/2),y=Math.floor((v[i+2]-2280+h)/2);
        minimum=Math.min(minimum,grid[x+y*w]);points++;
      }
      assert(points>0&&minimum>199,a.rig.bones[leg.foot].name);
    }
  }
});
test("the near ferns use folded geometry, with lower-cost fronds on compact screens",()=>{
  for(const compact of [false,true]){
    const {growth:{vertices:v}}=buildWorld(compact);
    let leaflets=0,cards=0;
    for(let i=0;i<v.length;i+=15){
      if(v[i+2]>=1780)continue;
      if(v[i+14]===45)leaflets++;
      if(v[i+14]===40)cards++;
    }
    if(compact)assert(cards>0&&leaflets===0);
    else assert(leaflets>30000&&leaflets>cards*5);
  }
});
