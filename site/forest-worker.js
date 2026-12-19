// One startup job. The renderer transfers ownership of the complete
// geometry buffers and keeps animation and WebGL on the page.
import {buildWorld,contactField,glasshouseFace,stripRadiance} from "./forest-world.js";
import {buildActors} from "./forest-cast.js";

self.onmessage=({data:small})=>{
  try{
    const world=buildWorld(small);
    const {model,cast,rig,orb}=buildActors(small,world.court);
    const {w,h,paired}=contactField({model,cast});
    const faces=Array.from({length:6},(_,n)=>glasshouseFace(n,small?64:128));
    const strips=stripRadiance(world.strips,small);
    world.strips=null;
    const lighting={foot:{w,h,paired},faces,strips};
    const buffers=[rig.data.buffer,paired.buffer,strips.data.buffer,...faces.map(f=>f.buffer)];
    for(const mesh of [world.vault,world.court,world.growth,model,orb.model]){
      buffers.push(mesh.vertices.buffer,mesh.indices.buffer);
      if(mesh.secondary)buffers.push(mesh.secondary.buffer);
    }
    self.postMessage({world,lighting,actors:{model,cast,rig,orb}},buffers);
  }catch{
    // The page can still use its local builder if transfer is unavailable.
    self.postMessage(null);
  }
};
