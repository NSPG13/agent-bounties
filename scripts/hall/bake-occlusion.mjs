// Regenerate both tiers after changing topology, bind positions or coverage.
// Requires a C++17 compiler with OpenMP, ImageMagick and Node.js.
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync,renameSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {tmpdir,endianness} from "node:os";
import {join} from "node:path";
import {gzipSync} from "node:zlib";
import {occlusionStamp} from "../../site/forest-engine.js";
import {hidden} from "./occluded.mjs";
import {buildWorld} from "../../site/forest-world.js";
import {buildActors} from "../../site/forest-cast.js";
const dir=mkdtempSync(join(tmpdir(),"hall-bake-"));
const tracer=join(dir,"trace");
const path=name=>fileURLToPath(new URL(name,import.meta.url));
if(endianness()!=="LE")throw Error("Little-endian build machine required");
function run(program,args,input){
  const {error,status,stdout}=spawnSync(program,args,{input,maxBuffer:64<<20,
    stdio:["pipe","pipe","inherit"],env:{...process.env,OMP_NUM_THREADS:process.env.OMP_NUM_THREADS||"6"}});
  if(error)throw error;
  if(status!==0)throw Error(program+" failed with status "+status);
  return stdout;
}
try{
  run(process.env.CXX||"g++",["-O3","-ffp-contract=off","-std=c++17","-fopenmp",path("occlusion.cpp"),"-o",tracer]);
  for(const compact of [false,true]){
    const suffix=compact?"-small":"";
    const asset=name=>path("../../site/assets/forest/hall-"+name+suffix);
    const mask=run("convert",[asset("fronds")+".webp","-alpha","extract","-resize","1024x1024!","-depth","8","gray:-"]);
    if(mask.length!==1024*1024)throw Error("Missing alpha coverage");
    const world=buildWorld(compact),actors=buildActors(compact,world.court);
    const meshes=[actors.model,actors.orb.model,world.court,world.growth];
    const data=[mask],counts=[];
    for(const {vertices,indices} of meshes){
      const count=vertices.length/15;
      counts.push(count);
      data.push(Buffer.from(new Uint32Array([count,indices.length]).buffer),
        Buffer.from(vertices.buffer),Buffer.from(Uint32Array.from(indices).buffer));
    }
    const raw=run(tracer,[],Buffer.concat(data));
    if(raw.length!==counts.reduce((s,n)=>s+n,0))throw Error("Truncated irradiance stream");
    const fixed=[world.vault,world.court,world.growth];
    const masks=hidden(fixed);
    const trailer=new Uint32Array([0x3143434f,occlusionStamp(fixed),...fixed.map(m=>m.indices.length/3)]);
    const bytes=gzipSync(Buffer.concat([Buffer.from(new Uint32Array(counts).buffer),raw,
      Buffer.from(trailer.buffer),...masks]),{level:9,memLevel:6});
    const file=asset("occlusion")+".bin";
    writeFileSync(file+".tmp",bytes);
    renameSync(file+".tmp",file);
    console.log(file,bytes.length);
  }
}finally{rmSync(dir,{force:true,recursive:true})}
