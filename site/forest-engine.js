import * as shaders from "./forest-shaders.js";
import {buildWorld,contactField,glasshouseFace,stripRadiance} from "./forest-world.js";
import {buildActors,bindActors} from "./forest-cast.js";
export {contactField,glasshouseFace,stripRadiance};
const W = 1920, H = 1080;
const { sin, cos, PI, exp, hypot, min, max } = Math;
const clamp = (x, lo, hi) => min(hi, max(lo, x));
function generator(seed) {
  return () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296);
}
// Exact transition of a damped oscillator for the elapsed time. The
// acceleration due to the pointer stays constant within a single frame.
// Compute the coefficients once for the camera and once for all insects.
export class Spring {
  constructor(stiffness,drag){
    this.k=stiffness;this.damping=drag*.5;
    this.frequency=Math.sqrt(stiffness-this.damping*this.damping);
  }
  step(dt){
    const damp=this.damping,w=this.frequency;
    const decay=exp(-damp*dt),x=decay*cos(w*dt),y=decay*sin(w*dt)/w;
    this.pp=x+damp*y;this.pv=y;
    this.vp=-this.k*y;this.vv=x-damp*y;
    this.pf=(1-this.pp)/this.k;
    return this;
  }
}

// Steam pockets rupture at different points of the ember bed. The last
// two packets belong to the fracture and impact of the same oak billet.
const breakAt=8.4;
function crackle(t,event,out){
  const period=event===0?2.84:3.97;
  const cycle=Math.floor(t/period);
  const key=cycle*9.183+event*37.31;
  const split=event>=2;
  const when=split?breakAt+(event===3?.32:0):
    period*cycle+.32+event*.91+.32*sin(key);
  out[0]=split?(event===2?0:9):64*sin(key+2.7);
  out[1]=split?(event===2?169:187):183+7*cos(key*4.63);
  out[2]=split?(event===2?2245:2230):2260+48*cos(key*.41);
  out[3]=t-when;
  return out;
}

// The spring displacements are relative to free-flight trajectories. This keeps
// wandering paths continuous as insects drift in, scatter and return to flight.
export class Swarm {
  constructor() {
    const rng=generator(4978);
    this.spring=new Spring(4.9,3.28);
    this.flies=Array.from({length:216},(_,i)=>{
      // Jittered strata prevent empty bands and keep the tighter portrait
      // crop populated. Defocus varies continuously with inverse depth.
      const cell=(i+190)%204;
      const x=(cell%17+.11+.78*rng())*W/17;
      const y=(Math.floor(cell/17)+.11+.78*rng())*H/12;
      const cast=x>510&&x<1450&&y>604&&y<947;
      return {x,y,depth:cast?.69+.51*rng():.79+2.59*rng(),phase:rng()*6.28,
        speed:.49+rng()*.73, size:.82+rng()*.49, gold:rng()>.67,
        period:1.79+2.14*rng(),double:rng()<.39,flash:0,
        dx:0,dy:0,vx:0,vy:0,px:x,py:y};
    });
    // Replace the brightest stationary points from the original art.
    [[1757,55],[45,170],[1831,202],[1832,457],[1816,581],[147,710],[450,730],
      [83,765],[144,768],[1841,788],[1794,921],[109,926],[1610,929],[1478,1047]]
      .forEach(([x,y],i)=>Object.assign(this.flies[i],{x,y,depth:y>695?4.36:2.45,
        size:1.32,gold:i%3===1,primary:true}));
    this.sparks=Array.from({length:80},()=>({
      seed:[rng(),rng(),rng(),rng()],px:960,py:870,dx:0,dy:0,vx:0,vy:0,age:0,turn:0
    }));
    this.rupture=new Float32Array(4);
    this.data=new Float32Array((this.flies.length+this.sparks.length)*8);
  }
  scatter(x,y) {
    for(const f of [...this.flies,...this.sparks]) {
      const dx=f.px-x, dy=f.py-y, r=max(3,hypot(dx,dy));
      const thrust=(f.seed?192:330)*max(0,1-r/268)**2;
      f.vx=clamp(f.vx+thrust*dx/r,-370,370);
      f.vy=clamp(f.vy+thrust*dy/r,-370,370);
    }
  }
  step(t,dt,pointer) {
    let count=0;
    const points=this.data;
    const spring=this.spring.step(dt);
    const drag=exp(-dt*3.9),travel=(1-drag)/3.9;
    function emit(x,y,z,d,r,g,b,blur) {
      let i=count++*8;
      points[i++]=x;points[i++]=y;points[i++]=z;points[i++]=d;
      points[i++]=r;points[i++]=g;points[i++]=b;points[i]=blur;
    }
    for(const f of this.flies) {
      const p=f.phase,b=t*f.speed;
      const a=b+.39*sin(b*.71+p)+.077*sin(b*2.91-p);
      const z=f.depth+.19*sin(.82*a+p),turn=.7*sin(.36*a+2*p);
      const x=f.x+(25+z*5)*(sin(.71*a+p)+.31*sin(1.59*a-p+turn))+.85*sin(5.7*a);
      const y=f.y+(18+z*4)*(cos(.83*a+p*2)+.29*sin(2.13*a+p+turn))+.62*cos(6.21*a+p);
      const dx=x+f.dx-pointer.x,dy=y+f.dy-pointer.y;
      const d=max(hypot(dx,dy),.1), force=pointer.inside?max(0,1-d/146)**2*385:0;
      const fx=dx/d*force,fy=dy/d*force;
      const oldX=f.dx,oldY=f.dy;
      f.dx=spring.pp*oldX+spring.pv*f.vx+spring.pf*fx;
      f.dy=spring.pp*oldY+spring.pv*f.vy+spring.pf*fy;
      f.vx=spring.vp*oldX+spring.vv*f.vx+spring.pv*fx;
      f.vy=spring.vp*oldY+spring.vv*f.vy+spring.pv*fy;
      f.px=x+f.dx; f.py=y+f.dy;
      // A sharp chemical onset, slower decay, a second short signal
      // for some insects, then genuine darkness. All retain a flight path.
      const beat=t/f.period+p+.061*sin(.87*t+p);
      const phase=beat-Math.floor(beat);
      const flash=(x,rise,fall)=>{
        if(x<=0||x>=rise+fall)return 0;
        const u=x<rise?x/rise:1-(x-rise)/fall;
        return u*u*(3-2*u);
      };
      const wave=flash(phase,.093,.37)+(f.double?.76*flash(phase-.483,.057,.19):0);
      const response=.58*min(1,hypot(f.vx,f.vy)/86);
      f.flash=wave;
      const brightness=(wave*1.28+min(.35,force*.002)+response)*(f.primary?1.14:.73+.35*f.size);
      if(brightness<.002)continue;
      const diameter=(15+7.75*z)*f.size;
      const glow=brightness/(1+.27*max(0,z-2.91));
      emit(f.px,f.py,z,diameter,glow*(f.gold?1:.65),glow*(f.gold?.81:1),glow*.19,z>3.45?93:119);
    }
    // Hot fragments share a source with the light pulse. Launch each
    // one ballistically, cool it down and extinguish it before it lands.
    this.burstCount=0;
    for(let j=0;j<4;j++){
      const [ox,oy,oz,elapsed]=crackle(t,j,this.rupture);
      if(elapsed<0||elapsed>1.23)continue;
      for(let k=0;k<(j<2?7:17)&&count<this.flies.length;k++){
        const [a,b,c,d]=this.sparks[18*j+k].seed;
        const age=elapsed-.073*c,life=.28+.62*d;
        if(age<=0||age>=life)continue;
        const vx=(a-.5)*209,vz=(b-.57)*157,vy=-(81+139*d);
        const x=ox+vx*age,y=oy+age*(vy+158*age),z=oz+vz*age;
        const scale=2280/z,fade=(1-age/life)**1.4*min(1,age*57);
        emit(950+x*scale,660+y*scale,z,9+6*b,fade*2.17,.26+.5*fade,
          (vx-x*vz/z)*scale,(vy+316*age-y*vz/z)*scale);
        this.burstCount++;
      }
    }
    let index=0;
    for(const spark of this.sparks) {
      const [a,b,c,d]=spark.seed;
      const rate=.247+.57*b,phase=a+t*rate,turn=Math.floor(phase);
      const age=phase-turn;
      if(turn!==spark.turn) spark.dx=spark.dy=spark.vx=spark.vy=0;
      spark.turn=turn;spark.age=age;
      spark.dx+=spark.vx*travel;
      spark.dy+=spark.vy*travel;
      spark.vx*=drag;
      spark.vy*=drag;
      // A piece of char leaves a different point on the circular bed on
      // each flight. Rising gas carries it into a contracting, curling
      // column. Integrate the decaying jet in closed form so the same pose
      // is obtained on a seek, at a missed frame or at high refresh rates.
      const azimuth=2*PI*c+2.39996323*turn;
      const root=14+77*Math.sqrt(a);
      const angle=azimuth+(b-.5)*1.7*age,omega=(b-.5)*1.7*rate;
      const ca=cos(angle),sa=sin(angle);
      const cone=root*(1.-.42*age),narrow=-.42*root*rate;
      const heat=exp(-1.33*age),launch=(142+227*d)*(1.36+.092*sin(azimuth*3));
      const rise=launch*(1-heat)-34*age*age;
      const lift=(1.33*launch*heat-68*age)*rate;
      const roll=age*7.21+azimuth*3.3+t*.77,spin=7.21*rate+.77;
      const drift=.046*rise,eddy=age*(11+14*b);
      const x=cone*sa+drift+eddy*sin(roll);
      const y=179+.24*root-rise;
      const z=2280+cone*ca+eddy*cos(roll);
      const vx=narrow*sa+cone*ca*omega+.046*lift+rate*(11+14*b)*sin(roll)+eddy*cos(roll)*spin;
      const vz=narrow*ca-cone*sa*omega+rate*(11+14*b)*cos(roll)-eddy*sin(roll)*spin;
      // Carry view-space velocity for the shutter streak, including
      // perspective contraction and the decaying response to a click.
      const scale=2280/z;
      spark.px=950+x*scale+spark.dx;spark.py=660+y*scale+spark.dy;
      const speedX=(vx-x*vz/z)*scale+spark.vx,speedY=(-lift-y*vz/z)*scale+spark.vy;
      // Keep a hot core above the luminous plume. A cooler fleck sheds
      // radiance before it crosses the cycle boundary, including on seeks.
      const fine=index++%4,ageIn=min(1,age*17);
      const fadeIn=ageIn*ageIn*(3-2*ageIn);
      const flutter=.84+.16*sin(t*(6.7+3.2*b)+azimuth*7+age*9);
      const behind=1-.65*clamp((z-2228)/122,0,1)*clamp((y-38)/102,0,1);
      const glow=1.42*fadeIn*(1-age)**1.24*flutter*behind;
      emit(spark.px,spark.py,z,(fine?7.4:12.4)+b*4.3,glow,.185+.328*heat,speedX,speedY);
    }
    return count;
  }
}

// Keep the browser responsive when the GPU is slower than the refresh rate.
// At capacity, poll the oldest frame without waiting on the main thread.
// If a driver cannot supply a fence, return to ordinary animation frames.
export class FrameQueue {
  constructor(gl,capacity=4){
    if(!Number.isInteger(capacity)||capacity<1||capacity>4)throw RangeError("Invalid GPU queue capacity");
    this.gl=gl;
    this.fences=Array(capacity).fill(null);
    this.head=0;this.failed=false;this.lastSubmit=0;
  }
  ready(now){
    const gl=this.gl,fence=this.fences[this.head];
    if(!fence)return true;
    const state=gl.clientWaitSync(fence,0,0);
    if(state===gl.TIMEOUT_EXPIRED&&now-this.lastSubmit<250)return false;
    if(state===gl.WAIT_FAILED||state===gl.TIMEOUT_EXPIRED){
      this.reset();this.failed=true;
    }else{
      gl.deleteSync(fence);this.fences[this.head]=null;
    }
    return true;
  }
  submitted(now){
    if(this.failed)return;
    const gl=this.gl,fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    if(!fence){this.reset();this.failed=true;return}
    this.fences[this.head]=fence;
    this.head=(this.head+1)%this.fences.length;
    this.lastSubmit=now;
  }
  reset(){
    for(const fence of this.fences)if(fence)this.gl.deleteSync(fence);
    this.fences.fill(null);this.head=this.lastSubmit=0;
  }
}

// Queue every shader before querying link status. Synchronous queries made
// here would serialize compilation with texture decoding and mesh creation.
function queueProgram(gl,vertex,fragment) {
  const program=gl.createProgram();
  for (const [stage,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader=gl.createShader(stage);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return program;
}
function bindProgram(gl,program,name){
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){
    const logs=(gl.getAttachedShaders(program)||[]).map(s=>gl.getShaderInfoLog(s)).filter(Boolean);
    throw Error(name+" shader failed to link. "+[gl.getProgramInfoLog(program),...logs].join(" "));
  }
  const uniforms={};
  gl.useProgram(program);
  const count=gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);
  for(let i=0;i<count;i++){
    const name=gl.getActiveUniform(program,i).name;
    uniforms[name]=gl.getUniformLocation(program,name);
    const unit=["arcade","tailor","grain","atmosphere","mirrorMap","shadowMap","stoneMap","frondMap","valley","sceneColour","softLight","turbulence","fuelDepth","canopyMap","footprint","stripField"].indexOf(name);
    if (unit>=0) gl.uniform1i(uniforms[name],unit);
    else if(name==="roofLight")gl.uniform1i(uniforms[name],11);
  }
  return {program,uniforms};
}

// One compressed byte per vertex stores two 4-bit visibility measures.
// A mismatched layout or unsupported decoder keeps the real-time lights.
export function visibilityStreams(buffer,meshes){
  if(!buffer||buffer.byteLength<16)return [];
  const header=new DataView(buffer),streams=[];
  let offset=16;
  for(const [i,mesh] of meshes.entries()){
    const n=header.getUint32(4*i,true);
    if(n!==mesh.vertices.length/15||offset+n>buffer.byteLength)return [];
    streams.push(new Uint8Array(buffer,offset,n));offset+=n;
  }
  // Older visibility files end after the four light streams. The optional
  // OCC1 trailer contains one bit per triangle in the original mesh order.
  if(offset===buffer.byteLength)return streams;
  if(offset+20>buffer.byteLength||header.getUint32(offset,true)!==0x3143434f)return [];
  const stamp=header.getUint32(offset+4,true);
  const counts=[8,12,16].map(i=>header.getUint32(offset+i,true));
  if(counts[1]*3!==meshes[2].indices.length||counts[2]*3!==meshes[3].indices.length)return [];
  offset+=20;
  const masks=[];
  for(const count of counts){
    const n=Math.ceil(count/8);
    if(offset+n>buffer.byteLength)return [];
    masks.push(new Uint8Array(buffer,offset,n));offset+=n;
  }
  if(offset!==buffer.byteLength)return [];
  streams.occlusion={stamp,counts,masks};
  return streams;
}

// Invalidating all three masks together matters. A changed wall can
// uncover a plant even when the plant's own geometry hasn't changed.
export function occlusionStamp(meshes){
  let tag=1357529;
  for(const {vertices:v,indices} of meshes){
    const bits=new Uint32Array(v.buffer,v.byteOffset,v.length);
    for(let i=0;i<bits.length;i+=15){
      tag=Math.imul(tag^bits[i],16777619);
      tag=Math.imul(tag^bits[i+1],16777619);
      tag=Math.imul(tag^bits[i+2],16777619);
      tag=Math.imul(tag^bits[i+12],16777619);
    }
    for(let i=0;i<indices.length;i++)tag=Math.imul(tag^indices[i],16777619);
  }
  return tag>>>0;
}
export function homepageMasks(streams,world){
  const o=streams.occlusion;
  if(!o)return [];
  const meshes=[world.vault,world.court,world.growth];
  return meshes.every((m,i)=>m.indices.length===3*o.counts[i])&&occlusionStamp(meshes)===o.stamp?o.masks:[];
}
async function loadVisibility(asset,at){
  if(!globalThis.DecompressionStream)return null;
  try{
    const source=asset("hall-occlusion"+at+".bin");
    const stream=source instanceof Uint8Array?new Blob([source]).stream():(await fetch(source)).body;
    const bytes=stream.pipeThrough(new DecompressionStream("gzip"));
    return await new Response(bytes).arrayBuffer();
  }catch{return null}
}
async function loadImage(url) {
  const img=new Image();
  img.src=url;
  await img.decode();
  return img;
}

// One 32-byte vertex per stream. Positions, skin-atlas UVs and leaf wind
// phase stay full precision. Plant UVs are in [0,1], so sixteen bits keep
// texture coordinates within 0.016 texels even on the 2K normal atlas.
export function packVertices(vertices,growth=false,ambient,source){
  const stride=8;
  const packed=new Float32Array((source?.length??vertices.length/15)*stride);
  const normals=new Uint32Array(packed.buffer),bytes=new Uint8Array(packed.buffer);
  const short=new Uint16Array(packed.buffer);
  const leafChannel=x=>Math.round(clamp(x*.5,0,1)*1023);
  const snorm=x=>Math.round(clamp(x,-1,1)*511)&1023;
  for(let k=0;k<packed.length;k+=stride){
    const id=source?source[k/stride]:k/stride,i=id*15;
    packed[k]=vertices[i];packed[k+1]=vertices[i+1];packed[k+2]=vertices[i+2];
    normals[k+3]=snorm(vertices[i+3])|(snorm(vertices[i+4])<<10)|(snorm(vertices[i+5])<<20);
    const light=ambient?ambient[id]:255;
    if(growth){
      short[k*2+8]=Math.round(vertices[i+6]*65535);
      short[k*2+9]=Math.round(vertices[i+7]*65535);
      // Fold diffuse enclosure into the leaf tint, keeping the wind data.
      const openness=(light&15)/15,shade=.46+.54*openness*openness;
      normals[k+5]=leafChannel(vertices[i+8]*shade)|(leafChannel(vertices[i+9]*shade)<<10)|(leafChannel(vertices[i+10]*shade)<<20);
      packed[k+6]=vertices[i+11];
      // Four units per species. Actual deflection is below 2.6, leaving
      // space around each boundary even with the largest wind amplitude.
      packed[k+7]=(vertices[i+14]-40)*4+vertices[i+12];
    }else{
      packed[k+4]=vertices[i+6];packed[k+5]=vertices[i+7];
      const b=k*4+24;
      for(let j=0;j<3;j++)bytes[b+j]=Math.round(clamp(vertices[i+8+j],0,1)*255);
      bytes[b+3]=light;
      bytes[b+4]=vertices[i+11];bytes[b+5]=vertices[i+12];
      bytes[b+6]=Math.round(vertices[i+13]*255);bytes[b+7]=vertices[i+14];
    }
  }
  return packed;
}
// A homepage resize only changes the crop about the fixed point
// (960, .72 * 1080). Bound each small contiguous run of triangles under
// the complete pointer orbit and leaf displacement. The two resulting
// minimum crop extents are sufficient even when the camera moves. The
// review orbit, animated skeletons and offscreen passes keep all indices.
function triangleLimits(vertices,indices,growth,mask,first){
  const batch=3,limits=new Uint16Array(Math.ceil(indices.length/batch)*2);
  const bounds=new Float32Array(vertices.length/15*4);
  for(let k=0,i=0;k<vertices.length;k+=15,i+=4){
    const x=vertices[k],y=vertices[k+1],z=vertices[k+2];
    const material=vertices[k+14];
    const sway=growth?Math.abs(vertices[k+12]):
      material===27?4:material===28?58:material===40||material===41?72:0;
    // The spring approaches +/- .0078 and .0045 radians. Reserve .011
    // and .007 including overshoot and the two successive rotations.
    const dx=1.43*sway,dy=.57*sway,dz=.81*sway;
    const ax=Math.abs(x)+dx,ay=Math.abs(y-40)+dy,az=Math.abs(z-2380)+dz;
    const ex=dx+.011*az+.000061*ax;
    const ey=dy+.007*(az+.011*ax)+.000025*ay;
    const ez=dz+.011*ax+.007*ay+.000086*az;
    const near=max(1,z-ez),zoom=2280/z;
    const u=950+x*zoom,v=660+y*zoom;
    const mx=1+(ex*2280+Math.abs(u-950)*ez)/near;
    const my=1+(ey*2280+Math.abs(v-660)*ez)/near;
    bounds[i]=u-mx;bounds[i+1]=u+mx;bounds[i+2]=v-my;bounds[i+3]=v+my;
  }
  for(let i=0,j=0;i<indices.length;i+=batch,j+=2){
    const id=first+i/3;
    if(mask&&(mask[id>>>3]&(1<<(id&7)))){
      limits[j]=65535;
      continue;
    }
    let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
    for(let k=i,end=min(indices.length,i+batch);k<end;k++){
      const v=indices[k]*4;
      l=min(l,bounds[v]);r=max(r,bounds[v+1]);t=min(t,bounds[v+2]);b=max(b,bounds[v+3]);
    }
    limits[j]=min(65535,max(0,(l-960)*2,(960-r)*2));
    limits[j+1]=min(65535,max(0,(t-777.6)/.28,(777.6-b)/.72));
  }
  return limits;
}

export function visibilityRuns(vertices,indices,growth=false,mask=null,first=0){
  const limits=triangleLimits(vertices,indices,growth,mask,first);
  return (width,height,out)=>copyVisible(indices,limits,width,height,out);
}

function copyVisible(indices,limits,width,height,out){
  // Copy runs in their original order. This preserves early depth testing,
  // alpha coverage and ordering at shared edges. No allocations per frame.
  let count=0;
  for(let i=0,j=0;i<indices.length;i+=3,j+=2){
    if(width<limits[j]||height<limits[j+1])continue;
    out[count++]=indices[i];out[count++]=indices[i+1];out[count++]=indices[i+2];
  }
  return count;
}

// Keep geometric leaves in front-to-back order and draw the scanned leaf
// silhouettes last, back to front. Sort by small depth bands in the rest pose
// so the submitted order never flips as the wind moves. Leave the original
// index array intact for the roof light and for the offline visibility bake.
export function foliageOrder(vertices,indices,hidden){
  const bands=512,counts=new Uint32Array(2*bands),key=new Uint16Array(indices.length/3);
  let split=0;
  for(let i=0;i<indices.length;i+=3){
    const a=15*indices[i],b=15*indices[i+1],c=15*indices[i+2];
    const z=clamp(Math.floor((vertices[a+2]+vertices[b+2]+vertices[c+2])/24),0,bands-1);
    const solid=vertices[a+14]>=42,band=solid?z:2*bands-1-z;
    counts[band]+=3;key[i/3]=band;
    if(solid)split+=3;
  }
  let sum=0;
  for(let i=0;i<counts.length;i++){const n=counts[i];counts[i]=sum;sum+=n}
  const out=new indices.constructor(indices.length);
  const mask=hidden?new Uint8Array(hidden.length):null;
  for(let i=0;i<indices.length;i+=3){
    const band=key[i/3],j=counts[band];
    out[j]=indices[i];out[j+1]=indices[i+1];out[j+2]=indices[i+2];
    counts[band]=j+3;
    const src=i/3,dst=j/3;
    if(mask&&(hidden[src>>>3]&(1<<(src&7))))mask[dst>>>3]|=1<<(dst&7);
  }
  return {out,split,mask};
}

// The moon projection has a fixed footprint in world space. Cast into it
// independently of the display crop, including offscreen foliage and stone.
// Bounds include the full wind excursion and the outer penumbra.
export function canopyIndices(vertices,indices,garden=false){
  const out=new indices.constructor(indices.length);
  let n=0;
  for(let k=0;k<indices.length;k+=3){
    const material=vertices[indices[k]*15+14];
    if(!garden&&(material===31||material===33||material===34||material===39))continue;
    let common=63;
    for(let j=k;j<k+3;j++){
      const i=indices[j]*15,y=vertices[i+1];
      const x=vertices[i]-.44*(y-140),z=vertices[i+2]-2310+.49*(y-140);
      common&=(x < -886?1:x>886?2:0)|(z < -696?4:z>696?8:0)|(y < -676?16:y>356?32:0);
    }
    if(common)continue;
    out[n++]=indices[k];out[n++]=indices[k+1];out[n++]=indices[k+2];
  }
  return out.subarray(0,n);
}

export function fuelIndices(vertices,indices){
  const out=new indices.constructor(indices.length);
  let n=0;
  for(let k=0;k<indices.length;k+=3){
    const material=vertices[indices[k]*15+14];
    if((material<35||material>37)&&material!==40&&material!==41)continue;
    out[n++]=indices[k];out[n++]=indices[k+1];out[n++]=indices[k+2];
  }
  return out.subarray(0,n);
}

// Bucket sizes match layout(). A static triangle that cannot enter even
// this largest crop is never needed by a homepage camera. Shadow, fuel
// and mirrored views are collected independently before packing.
function cameraRange(vertices,indices,growth,mask,first){
  const limits=triangleLimits(vertices,indices,growth,mask,first);
  const kept=new indices.constructor(indices.length);
  let count=0,end=0;
  for(let i=0,j=0;i<indices.length;i+=3,j+=2){
    if(limits[j]>1920||limits[j+1]>1088)continue;
    limits[end++]=limits[j];limits[end++]=limits[j+1];
    kept[count++]=indices[i];kept[count++]=indices[i+1];kept[count++]=indices[i+2];
  }
  return {indices:kept.subarray(0,count),limits:limits.subarray(0,end)};
}

// Order vertices by membership: first view, overlap, second view. Either
// view can start at a different byte in the same interleaved vertex buffer.
// No welding, quantization or triangle reordering. 0xffff is the reserved
// primitive-restart value in WebGL 2, so it must never be a vertex index.
export function indexViews(vertexCount,ranges){
  const flags=new Uint8Array(vertexCount);
  for(const {indices,group} of ranges){
    for(let i=0;i<indices.length;i++)flags[indices[i]]|=group;
  }
  const counts=new Uint32Array(4);
  for(let i=0;i<flags.length;i++)counts[flags[i]]++;
  const cursor=new Uint32Array([0,0,counts[1]+counts[3],counts[1]]);
  const source=new Uint32Array(vertexCount-counts[0]),map=new Uint32Array(vertexCount);
  for(let i=0;i<flags.length;i++){
    if(!flags[i])continue;
    const dst=cursor[flags[i]]++;
    source[dst]=i;map[i]=dst;
  }
  let bytes=0;
  for(const range of ranges){
    const {indices,group}=range;
    const narrow=counts[group]+counts[3]<=65535;
    const base=narrow&&group===2&&source.length>65535?counts[1]:0;
    const ids=narrow?new Uint16Array(indices.length):new Uint32Array(indices.length);
    for(let i=0;i<ids.length;i++)ids[i]=map[indices[i]]-base;
    bytes=Math.ceil(bytes/ids.BYTES_PER_ELEMENT)*ids.BYTES_PER_ELEMENT;
    range.offset=bytes;range.base=base;range.indices=ids;
    bytes+=ids.byteLength;
  }
  return {source,bytes};
}

export function geometryLayout(mesh,growth,court,homepage,hidden){
  const {indices,vertices,secondary}=mesh;
  const order=growth?foliageOrder(vertices,indices,hidden):null;
  const full=order?order.out:indices,split=order?order.split:indices.length;
  const camera=(start,end,group)=>{
    const ids=full.subarray(start,end);
    const range=homepage&&!secondary?
      cameraRange(vertices,ids,growth,order?order.mask:hidden,start/3):{indices:ids};
    range.group=group;
    return range;
  };
  // Put the smaller pass first on large meshes. The two leaf camera
  // passes already have disjoint vertices and opposite sorting directions.
  const main=camera(0,split,growth||secondary?2:1);
  const edges=growth?camera(split,indices.length,1):null;
  const aux=secondary?{indices:secondary,group:1}:null;
  const fuel=court?{indices:fuelIndices(vertices,indices),group:2}:null;
  const caster=court||growth?{indices:canopyIndices(vertices,indices,growth),group:2}:null;
  const ranges=[main,edges,aux,fuel,caster].filter(Boolean);
  const original=indices.byteLength+(secondary?.byteLength||0)+(fuel?.indices.byteLength||0)+(caster?.indices.byteLength||0);
  const {source,bytes}=indexViews(vertices.length/15,ranges);
  return {source,bytes,original,main,edges,aux,fuel,caster,ranges};
}

// Use several windows before abandoning fine texture detail. Camera or
// compositor stalls can lower frame rate even with very little GPU work.
// Keep a separate recovery threshold for each emergency step.
export class ResolutionControl {
  constructor(){this.reset()}
  suspend(){
    // Ignore the gap and require fresh samples while preserving any
    // in-progress comparison and the last successful quality decision.
    this.slow=this.critical=this.recover=this.headroom=0;
    this.rates=[];
  }
  reset(){
    this.suspend();
    this.baseline=0;this.holdNative=false;this.trial=0;
    this.retryDetail=true;
  }
  sample(scale,hz,dense){
    // Scaling a large WebGL layer can cost more in the compositor than
    // it saves on the GPU. Compare matched three-window medians and keep
    // native pixels when downsampling brings no meaningful speedup.
    // A short burst just after reallocating the canvas can be misleading.
    // Validate the gain once more after several seconds of regular motion.
    const threshold=dense?(this.holdNative?29:scale>.804?46:scale>.670?30:23):54;
    const rates=this.rates;
    if(dense){
      rates.push(hz);
      if(rates.length>3)rates.shift();
      if(this.baseline&&rates.length===3){
        const after=rates.slice().sort((a,b)=>a-b)[1];
        if(after>=30&&after<55&&after<this.baseline*1.12){
          this.reset();this.holdNative=true;
          return 1;
        }
        if(++this.trial>=5)this.baseline=0;
      }
    }else if(this.holdNative||this.baseline)this.reset();
    this.slow=hz<threshold?this.slow+1:0;
    this.critical=hz<23?this.critical+1:0;
    this.headroom=hz>58.5?this.headroom+1:0;
    // Give a cold-start emergency reduction one chance to recover to
    // 80% on a steady mid-30s device. A failed attempt needs more margin.
    const recovering=dense&&scale<.796&&hz>(scale<.663?31:this.retryDetail?33:38);
    this.recover=recovering?this.recover+1:0;
    let next=scale;
    if(this.recover>=4){
      next=scale<.663?.667:.8;
    }else if(this.slow>=(dense?3:2)||(!dense&&hz<38)){
      const floor=dense?(this.critical>=3?.5:scale>.804?.8:.667):.444;
      if(scale>floor+.004)next=dense&&floor===.8?.8:max(floor,scale*clamp(Math.sqrt(hz/59),.72,.91));
    }else if(this.headroom>=10){
      next=min(1,scale*1.074);
    }
    if(next!==scale){
      const compare=dense&&!this.holdNative&&scale===1&&next>=.8&&rates.length===3;
      const retryDetail=this.retryDetail&&!(scale>=.796&&scale<.804&&next<.796);
      this.reset();
      if(dense&&next<1)this.retryDetail=retryDetail;
      if(compare)this.baseline=rates.sort((a,b)=>a-b)[1];
    }
    return next;
  }
}

const workerURL=new URL("./forest-worker.js",import.meta.url);
const yieldTask=()=>globalThis.scheduler?.yield?.()||new Promise(resolve=>setTimeout(resolve,0));

// The page owns the GPU context. A short-lived same-origin worker can
// construct the scene while the browser decodes textures and links programs.
function prepareGeometry(small,gl){
  let worker,settle,deadline,stopped=false;
  const release=()=>{
    clearTimeout(deadline);
    worker?.terminate();worker=null;
  };
  const prepared=new Promise(resolve=>{
    settle=resolve;
    if(!workerURL||!globalThis.Worker)return resolve(null);
    try{
      worker=new Worker(workerURL,{type:"module",name:"Forest Hall geometry"});
      worker.onmessage=event=>resolve(event.data);
      worker.onerror=event=>{event.preventDefault();resolve(null)};
      worker.onmessageerror=()=>resolve(null);
      deadline=setTimeout(()=>resolve(null),12000);
      worker.postMessage(small);
    }catch{resolve(null)}
  }).then(async value=>{
    release();
    if(value)return {world:value.world,actors:bindActors(value.actors),lighting:value.lighting,thread:"worker"};
    // The self-contained HTML and browsers blocking module workers use
    // exactly the same procedural meshes. Yield between expensive stages.
    await yieldTask();
    if(stopped||gl.isContextLost())return null;
    const world=buildWorld(small);
    await yieldTask();
    if(stopped||gl.isContextLost())return null;
    const actors=buildActors(small,world.court);
    await yieldTask();
    return {world,actors,thread:"page"};
  });
  return {prepared,cancel(){stopped=true;release();settle(null)}};
}

export async function createHall(canvas,gl,stage,asset,onError,options={}){
  const small=options.small??(innerWidth<701||matchMedia("(pointer:coarse)").matches);
  const at=small?"-small":"";
  const objects=[],programs={},queue=[],rng=generator(137);
  const parallel=gl.getExtension("KHR_parallel_shader_compile");
  // Upload each image as its decoder completes. Holding every HTML image
  // until the meshes are ready can evict the first decoded bitmaps before
  // texImage2D reads them, forcing a second decode on the main thread.
  let cancelled=false;
  const slots=[0,1,6,7,8];
  const textures=Promise.all([...["arcade","tailor","stone","fronds","valley"].map(async (name,i)=>{
    const img=await loadImage(asset("hall-"+name+at+".webp"));
    if(cancelled||gl.isContextLost())return;
    texture(slots[i],true);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    gl.generateMipmap(gl.TEXTURE_2D);
  }),loadVisibility(asset,at)]);
  const track=(name,glObject)=>{objects.push([name,glObject]);return glObject};
  function program(name,vertex,fragment){
    const handle=queueProgram(gl,shaders[vertex+"Vertex"],shaders[fragment+"Fragment"]);
    queue.push([name,track("Program",handle)]);
  }
  program("vault","world","vault");
  program("court","world","court");
  program("actors","actor","actor");
  program("air","quad","air");
  program("fuel","fuel","fuel");
  program("flame","flame","flame");
  program("motes","mote","mote");
  program("growth","leaf","leaf");
  program("solid","leaf","solid");
  program("shadow","shadow","shadow");
  const homepage=stage.classList.contains("ab-forest-backdrop")&&!stage.hasAttribute("data-review");
  if(homepage&&!small){
    program("castDepth","actor","shadow");
    program("staticDepth","world","shadow");
    program("bladeBody","leaf","bladeBody");
    program("bladeEdge","leaf","bladeEdge");
  }
  program("top","top","shadow");
  program("stoneDepth","stoneDepth","shadow");
  program("gardenDepth","gardenDepth","gardenDepth");
  program("glow","quad","glow");
  program("finish","quad","finish");
  gl.flush();
  let images,scene;
  const preparation=prepareGeometry(small,gl);
  const cancel=()=>preparation.cancel();
  canvas.addEventListener("webglcontextlost",cancel,{once:true});
  try{
    [images,scene]=await Promise.all([textures,preparation.prepared]);
    if(!scene||gl.isContextLost())throw Error("Context lost before scene upload");
    if(parallel){
      const deadline=performance.now()+9000;
      while(!gl.isContextLost()&&performance.now()<deadline&&
        queue.some(([,handle])=>!gl.getProgramParameter(handle,parallel.COMPLETION_STATUS_KHR))){
        await new Promise(resolve=>setTimeout(resolve,8));
      }
    }
    if(gl.isContextLost())throw Error("Context lost during scene upload");
    for(const [name,handle] of queue){
      programs[name]=bindProgram(gl,handle,name);
      const id=gl.getUniformBlockIndex(handle,"Rig");
      if(id!==gl.INVALID_INDEX)gl.uniformBlockBinding(handle,id,0);
    }
  }catch(error){
    cancelled=true;
    for(const [type,ref] of objects)gl["delete"+type](ref);
    throw error;
  }finally{
    canvas.removeEventListener("webglcontextlost",cancel);
    preparation.cancel();
  }
  const {actors,world}=scene;
  const swarm=new Swarm(),fracture=new Float32Array(4),source=new Float32Array(4);
  let fuelAge=-1;
  const visibility=visibilityStreams(images[5],[actors.model,actors.orb.model,world.court,world.growth]);
  const stats={builder:scene.thread,joints:actors.rig.bones.length,people:2,seatedRobots:4,frames:0,triangles:0,parts:0,draws:0,vertexBytes:0,sourceVertexBytes:0,indexBytes:0};
  function texture(unit,mips=false,repeat=false) {
    const texture=track("Texture",gl.createTexture());
    gl.activeTexture(gl.TEXTURE0+unit);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    const edge=repeat?gl.REPEAT:gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,edge);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,edge);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mips?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    return texture;
  }
  const foot=scene.lighting?.foot??contactField(actors);
  texture(14);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,foot.w,foot.h,0,gl.RG,gl.UNSIGNED_BYTE,foot.paired);
  texture(2,false,true);
  const grain=Uint8Array.from({length:65536},()=>rng()*256);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,256,256,0,gl.RED,gl.UNSIGNED_BYTE,grain);
  // One trilinear lookup per octave through a periodic scalar field.
  // Generated once, 256 KiB at either LOD. No flipbook or frame uploads.
  gl.activeTexture(gl.TEXTURE11);
  gl.bindTexture(gl.TEXTURE_3D,track("Texture",gl.createTexture()));
  const wind=generator(728),volume=new Uint8Array(64*64*64);
  for(let i=0;i<volume.length;i++)volume[i]=wind()*256;
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,64,64,64,0,gl.RED,gl.UNSIGNED_BYTE,volume);
  // Foliage and armour sample the sky, never the volume on unit 11. Cube
  // and 3D texture bindings are independent on the same texture unit.
  const side=small?64:128;
  gl.bindTexture(gl.TEXTURE_CUBE_MAP,track("Texture",gl.createTexture()));
  gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  for(let face=0;face<6;face++){
    gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+face,0,gl.RGBA8,side,side,0,gl.RGBA,gl.UNSIGNED_BYTE,scene.lighting?.faces[face]??glasshouseFace(face,side));
  }
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  stats.roofBytes=8*(4*side*side-1);
  const lights=scene.lighting?.strips??stripRadiance(world.strips,small);
  stats.stripBytes=lights.data.byteLength;
  gl.activeTexture(gl.TEXTURE15);
  gl.bindTexture(gl.TEXTURE_3D,track("Texture",gl.createTexture()));
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  for(const coord of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D,coord,gl.CLAMP_TO_EDGE);
  gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,lights.w,lights.h,lights.w,0,gl.RGBA,gl.UNSIGNED_BYTE,lights.data);
  world.strips=null;scene.lighting=null;
  await yieldTask();
  if(gl.isContextLost())throw Error("Context lost during light upload");
  function target(unit,w,h,depth=false) {
    const tex=texture(unit),fb=track("Framebuffer",gl.createFramebuffer());
    let depthBuffer;
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    if(unit===5||unit===13){
      // A depth-only target keeps comparisons ahead of linear filtering.
      // Interpolating the depth first left square holes in the penumbra.
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT16,w,h);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,tex,0);
      gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
    }else{
      if(unit===9)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      else gl.texStorage2D(gl.TEXTURE_2D,1,unit===12?gl.R8:gl.RGBA8,w,h);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
    }
    if(depth){
      const z=depthBuffer=track("Renderbuffer",gl.createRenderbuffer());
      gl.bindRenderbuffer(gl.RENDERBUFFER,z);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,z);
    }
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error("Incomplete scene buffer");
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    return {fb,w,h,tex,depthBuffer};
  }
  const main=target(9,8,8,true),glow=target(10,small?176:320,small?99:180);
  const air=target(3,small?256:384,small?144:216);
  const reflections=target(4,small?416:768,small?104:192,true);
  const shade=target(5,small?320:640,small?160:320);
  const canopy=target(13,small?608:1344,small?480:1024);
  const fuelWidth=small?320:stage.hasAttribute("data-review")||!stage.hasAttribute("data-forest-scene")?1280:704;
  const fuelSurface=target(12,fuelWidth,fuelWidth/2,true);
  const flameEye=new Float32Array(3),fuelPose=new Float32Array([0,0,-1e5]);
  const mirrorCrop=new Float32Array([0,755,1920,478]);
  let reflecting=false, direct=false;
  function bind(target){
    gl.bindFramebuffer(gl.FRAMEBUFFER,target?.fb||null);
    gl.viewport(0,0,target?.w||canvas.width,target?.h||canvas.height);
  }
  const palette=track("Buffer",gl.createBuffer());
  gl.bindBuffer(gl.UNIFORM_BUFFER,palette);
  gl.bufferData(gl.UNIFORM_BUFFER,actors.rig.data.byteLength,gl.DYNAMIC_DRAW);
  gl.bindBufferBase(gl.UNIFORM_BUFFER,0,palette);
  function array(data,layout,dynamic=false){
    const vao=track("VertexArray",gl.createVertexArray());
    gl.bindVertexArray(vao);
    const buffer=track("Buffer",gl.createBuffer());
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,data,dynamic?gl.DYNAMIC_DRAW:gl.STATIC_DRAW);
    const stride=layout.reduce((a,b)=>a+b,0)*4;
    let offset=0;
    layout.forEach((n,i)=>{
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,n,gl.FLOAT,false,stride,offset);
      if(dynamic)gl.vertexAttribDivisor(i,1);
      offset+=n*4;
    });
    return {vao,buffer};
  }
  const scratch=new Map();
  const masks=homepage?homepageMasks(visibility,world):[];
  stats.hiddenTriangles=0;
  function geometry(data,growth=false,ambient,hidden){
    const {vertices,indices,parts}=data;
    const plan=geometryLayout(data,growth,vertices===world.court.vertices,homepage,hidden);
    const packed=packVertices(vertices,growth,ambient,plan.source),stride=32;
    stats.vertexBytes+=packed.byteLength;
    stats.sourceVertexBytes+=vertices.byteLength;
    stats.indexBytes+=plan.bytes;
    stats.sourceIndexBytes=(stats.sourceIndexBytes||0)+plan.original;
    stats.parts+=parts;stats.triangles+=indices.length/3;
    if(hidden)for(const bits of hidden)for(let v=bits;v;v&=v-1)stats.hiddenTriangles++;
    const vbo=track("Buffer",gl.createBuffer()),ibo=track("Buffer",gl.createBuffer());
    gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
    gl.bufferData(gl.ARRAY_BUFFER,packed,gl.STATIC_DRAW);
    const views=new Map(),allocation=plan.bytes;
    function vertexView(base){
      if(views.has(base))return views.get(base);
      const vao=track("VertexArray",gl.createVertexArray());
      const start=base*stride;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ibo);
      if(!views.size)gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,allocation,gl.STATIC_DRAW);
      for(let i=0;i<5;i++)gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(0,3,gl.FLOAT,false,stride,start);
      gl.vertexAttribPointer(1,4,gl.INT_2_10_10_10_REV,true,stride,start+12);
      if(growth){
        gl.vertexAttribPointer(2,2,gl.UNSIGNED_SHORT,true,stride,start+16);
        gl.vertexAttribPointer(3,4,gl.UNSIGNED_INT_2_10_10_10_REV,true,stride,start+20);
        gl.vertexAttribPointer(4,2,gl.FLOAT,false,stride,start+24);
      }else{
        gl.vertexAttribPointer(2,2,gl.FLOAT,false,stride,start+16);
        gl.vertexAttribPointer(3,4,gl.UNSIGNED_BYTE,true,stride,start+24);
        gl.vertexAttribPointer(4,4,gl.UNSIGNED_BYTE,false,stride,start+28);
      }
      views.set(base,vao);
      return vao;
    }
    const clips=[];
    for(const range of plan.ranges){
      const {base,indices:ids,offset,limits}=range;
      const vao=vertexView(base);
      const type=ids.BYTES_PER_ELEMENT===2?gl.UNSIGNED_SHORT:gl.UNSIGNED_INT;
      const draw=range.draw={vao,count:ids.length,type,offset};
      if(!limits){
        if(ids.length)gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER,offset,ids);
        continue;
      }
      const ArrayType=ids.constructor;
      if((scratch.get(ArrayType)?.length||0)<ids.length)scratch.set(ArrayType,new ArrayType(ids.length));
      clips.push((width,height)=>{
        if(!ids.length)return 0;
        const out=scratch.get(ArrayType);
        draw.count=copyVisible(ids,limits,width,height,out);
        if(draw.count)gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER,offset,out,0,draw.count);
        return draw.count;
      });
    }
    gl.bindVertexArray(null);
    const mesh=plan.edges?{solid:plan.main.draw,edges:plan.edges.draw,count:indices.length}:plan.main.draw;
    if(plan.aux)mesh.aux=plan.aux.draw;
    if(plan.caster)mesh.caster=plan.caster.draw;
    if(plan.fuel){
      mesh.fuel=plan.fuel.draw;
      stats.fuelTriangles=mesh.fuel.count/3;
    }
    if(clips.length){
      const first=plan.main.draw.vao;
      mesh.frameCrop=(width,height)=>{
        gl.bindVertexArray(first);
        let total=0;
        for(const clip of clips)total+=clip(width,height);
        mesh.count=total;
        gl.bindVertexArray(null);
      };
    }
    return mesh;
  }
  await yieldTask();
  if(gl.isContextLost())throw Error("Context lost before geometry upload");
  const vault=geometry(world.vault,false,null,masks[0]),court=geometry(world.court,false,visibility[2],masks[1]);
  const company=geometry(actors.model,false,visibility[0]),scout=geometry(actors.orb.model,false,visibility[1]);
  await yieldTask();
  if(gl.isContextLost())throw Error("Context lost during geometry upload");
  const growth=geometry(world.growth,true,visibility[3],masks[2]);
  stats.visibilityVertices=visibility.reduce((sum,v)=>sum+v.length,0);
  images[5]=null;visibility.length=0;
  stats.shadowTriangles=(company.aux.count+scout.aux.count)/3;
  stats.canopyTriangles=stats.shadowTriangles+(court.caster.count+growth.caster.count)/3;
  stats.reflectionTriangles=(company.aux.count+scout.aux.count)/3;
  const particles=array(swarm.data,[4,4],true);
  gl.bindVertexArray(null);
  // Allow the temporary CPU geometry to be collected as soon as upload ends.
  actors.orb.model=actors.model=world.vault=world.court=world.growth=null;
  let running=false,disposed=false,frame=0,clock=0,fire=0,last=0,samples=0,started=0;
  const resolution=new ResolutionControl(),orbit=new Spring(51,13.1);
  // Sample the latest pointer before drawing. On a busy display, allowing
  // two more completed poses to wait behind earlier work can add an entire
  // pair of frame intervals to the fireflies, gaze and moving blue light.
  // Keep one frame drawing and one queued on the dense interactive homepage.
  const backlog=small?null:new FrameQueue(gl,homepage?2:4);
  let rect,needsLayout=true,scale=1,pulse=0,kick=0,mode=0,pageGrade=0;
  let extentX=0,extentY=0;
  const visitorLight=new Float32Array([0,0,2170,0]);
  const cursor={x:960,y:540,inside:false};
  const focus={x:960,y:540,inside:false};
  const crop=new Float32Array(4),lens=new Float32Array(4),camera=new Float32Array(3);
  // An inspection page may narrow the camera frustum around a subject.
  // Keep an unmodified frame for the lens to start from on each draw.
  const reviewCrop=stage.hasAttribute("data-review")?new Float32Array(4):null;
  const gaze=[0,0],aim=[0,0,0],vel=[0,0,0],manual=[0,0,0];
  const activity=new AbortController();
  const listen=(el,event,handler)=>el.addEventListener(event,handler,{passive:true,signal:activity.signal});
  const resize=new ResizeObserver(()=>{needsLayout=true});
  resize.observe(stage);
  resize.observe(canvas);
  function layout(){
    rect=canvas.getBoundingClientRect();
    const width=max(1,rect.width),height=max(1,rect.height);
    // Keep thin leaves and highlights legible in narrow desktop review
    // panes. Leave measured native mode and the actual homepage untouched.
    const reviewRatio=options.fineReview&&!small&&!options.native?clamp(1344/width,1,2.5):1;
    const dpr=min(options.ratio||max(reviewRatio,devicePixelRatio),Math.sqrt((small?1036800:8294400)/(width*height)),4096/width,4096/height);
    const level=max(scale,min(1,(small?690:1280)/(width*dpr)));
    const w=Math.round(width*dpr*level),h=Math.round(height*dpr*level);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    // At dense output resolutions integrate the highlight shoulder and grade
    // into opaque shading, skipping a full-size render, readback and FXAA.
    // Derive the path from the display, so an adaptive scale change cannot
    // introduce two new passes on an already busy GPU.
    direct=!small&&width*height*dpr*dpr>=3350000;
    if(!direct)backlog?.reset();
    if(homepage)stage.toggleAttribute("data-fused-grade",direct&&width>700);
    if(!direct&&(main.w!==w||main.h!==h)){
      main.w=w;main.h=h;
      gl.activeTexture(gl.TEXTURE9);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.bindRenderbuffer(gl.RENDERBUFFER,main.depthBuffer);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,w,h);
      bind(main);
      if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error("Scene surface allocation failed");
    }
    const fit=max(width/W,height/H);
    crop[2]=width/fit;crop[3]=height/fit;crop[0]=(W-crop[2])*.5;crop[1]=(H-crop[3])*.72;
    if(reviewCrop)reviewCrop.set(crop);
    if(homepage){
      // Bucket upward so small changes of browser chrome or adaptive
      // resolution never thrash the element buffers during scrolling.
      const x=Math.ceil(min(W,crop[2])/32)*32,y=Math.ceil(min(H,crop[3])/16)*16;
      if(x!==extentX||y!==extentY){
        extentX=x;extentY=y;
        for(const mesh of [vault,court,growth])mesh.frameCrop(x,y);
        stats.visibleTriangles=(company.count+scout.count+vault.count+court.count+growth.count)/3;
      }
    }
    needsLayout=false;
  }
  function move(e){
    if(!running||e.pointerType==="touch")return;
    if(needsLayout)layout();
    pageGrade=homepage&&direct&&rect.width>700?(document.documentElement.dataset.theme==="light"?2:1):0;
    const x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
    cursor.inside=x>=0&&x<=1&&y>=0&&y<=1;
    cursor.x=crop[0]+x*crop[2];cursor.y=crop[1]+y*crop[3];
  }
  // Unproject onto the seating arc for pointer interaction while the review
  // camera moves closer. Keep the raw pointer as the parallax target.
  function locate(){
    const z=2380-aim[2];
    const x=(cursor.x-950)*z/2280;
    const y=(cursor.y-660)*z/2280-40+aim[2]*.128;
    focus.x=950+(x*cos(aim[0])-y*sin(aim[1])*sin(aim[0]))*2280/2380;
    focus.y=660+(y*cos(aim[1])+40)*2280/2380;
    focus.inside=cursor.inside;
    return focus;
  }
  function click(x,y){
    actors.attend(x,y);swarm.scatter(x,y);
    kick=min(1.23,kick+.46+.96*exp(-hypot(x-995,y-706)/310));
  }
  listen(window,"pointermove",move);
  listen(window,"pointerdown",e=>{
    if(!running||e.button!==0||e.pointerType==="touch"||e.target.closest("a,button,input,select,textarea,summary,dialog,[role=button],[contenteditable]"))return;
    move(e);if(cursor.inside){locate();click(focus.x,focus.y)}
  });
  listen(window,"resize",()=>{needsLayout=true});
  listen(window,"scroll",()=>{needsLayout=true;cursor.inside=false});
  listen(window,"blur",()=>{cursor.inside=false});
  listen(document.documentElement,"pointerleave",()=>{cursor.inside=false});
  function use(name,vao=null) {
    const {program,uniforms:u}=programs[name];
    gl.useProgram(program);gl.bindVertexArray(vao);
    if(u.t)gl.uniform1f(u.t,clock);
    if(u.fire)gl.uniform1f(u.fire,fire);
    if(u.fracture)gl.uniform4fv(u.fracture,fracture);
    if(u.breakAge)gl.uniform1f(u.breakAge,clock-breakAt);
    if(u.pulse)gl.uniform1f(u.pulse,pulse);
    if(u.crop)gl.uniform4fv(u.crop,reflecting?mirrorCrop:crop);
    if(u.reflected)gl.uniform1f(u.reflected,reflecting?1:0);
    if(u.lens)gl.uniform4fv(u.lens,lens);
    if(u.camera)gl.uniform3fv(u.camera,camera);
    if(u.scoutLamp)gl.uniform3fv(u.scoutLamp,actors.scoutLamp);
    if(u.visitorLight)gl.uniform4fv(u.visitorLight,visitorLight);
    if(u.jawCentre)gl.uniform3fv(u.jawCentre,actors.jawCentre);
    if(u.closure)gl.uniform2fv(u.closure,actors.closure);
    if(u.flameEye)gl.uniform3fv(u.flameEye,flameEye);
    if(u.mode)gl.uniform1f(u.mode,mode);
    if(u.pageGrade)gl.uniform1f(u.pageGrade,reflecting?0:pageGrade);
    if(u.outputScale)gl.uniform2f(u.outputScale,direct&&!reflecting?1/canvas.width:0,1/canvas.height);
    return u;
  }
  function drawMesh(name,g,coreOnly=false){
    use(name,g.vao);
    if(name==="bladeBody")gl.uniform1i(programs[name].uniforms.coreOnly,coreOnly?1:0);
    gl.drawElements(gl.TRIANGLES,g.count,g.type,g.offset||0);
    stats.draws++;
  }
  function draw(now,dt,force=false){
    if(needsLayout)layout();
    pageGrade=homepage&&direct&&rect.width>700?(document.documentElement.dataset.theme==="light"?2:1):0;
    const time=clock;
    const x=cursor.inside?(cursor.x-960)/960:0,y=cursor.inside?(cursor.y-540)/540:0;
    const spring=orbit.step(dt);
    for(let i=0;i<3;i++){
      const dest=manual[i]+(i===0?.0078*x:i===1?.0045*y:0);
      const error=aim[i]-dest;
      aim[i]=force?dest:dest+spring.pp*error+spring.pv*vel[i];
      vel[i]=force?0:spring.vp*error+spring.vv*vel[i];
    }
    // At close range the orbit descends as it pitches up. Reserve 31
    // world units above the paving for the lower edge of the near plane.
    // Bound the sprung camera as well as the requested pose so a scroll
    // or a rapid reversal cannot carry the eye through the ground.
    const pitchFloor=(.128*aim[2]-210)/(2380-aim[2]);
    if(aim[1]<pitchFloor){aim[1]=pitchFloor;vel[1]=max(0,vel[1])}
    gaze[0]=clamp(aim[0]*117,-1,1);gaze[1]=clamp(aim[1]*214,-1,1);
    lens[0]=cos(aim[0]);lens[1]=sin(aim[0]);lens[2]=cos(aim[1]);lens[3]=sin(aim[1]);
    camera[0]=-lens[1]*(2380-aim[2]);camera[1]=-lens[3]*(2380-aim[2]);camera[2]=aim[2];
    if(reviewCrop&&stage.frameReview)stage.frameReview(crop,reviewCrop,aim[2],dt,force);
    const rise=exp(-dt*16),fade=exp(-dt*1.85);
    pulse=pulse*rise+kick*(16/(16-1.85))*(fade-rise);
    kick*=fade;
    fire=.062*sin(time*8.47)+.034*sin(time*14.39+.5)+.032*sin(time*23.9+1.8)+.032*cos(time*3.62);
    fracture[3]=0;
    for(let j=0;j<4;j++){
      const age=crackle(time,j,source)[3];
      if(age<0||age>.38)continue;
      const heat=min(1,age*49)*exp(-age*14)*(j<2?.73:1);
      if(heat>fracture[3]){fracture.set(source);fracture[3]=heat}
    }
    fire+=fracture[3]*.085;
    const pose=actors.animate(time,dt,gaze,pulse,locate());
    // Spring the light towards the depth of the seating arc. Its source
    // stays slightly above and in front of the listener being addressed.
    const fx=focus.x-950,fy=focus.y-660;
    const radius=Math.min(1,Math.abs(fx)/438);
    const seat=2580-375*radius*radius;
    const depth=fy>193?min(seat,241*2280/fy):seat;
    const response=visitorLight[3]<.002?1:1-exp(-dt*8.7);
    visitorLight[0]+=(fx*depth/2280-visitorLight[0])*response;
    visitorLight[1]+=(fy*depth/2280-32-visitorLight[1])*response;
    visitorLight[2]+=(depth-104-visitorLight[2])*response;
    visitorLight[3]+=((focus.inside?1:0)-visitorLight[3])*(1-exp(-dt*5.3));
    gl.bindBuffer(gl.UNIFORM_BUFFER,palette);
    gl.bufferSubData(gl.UNIFORM_BUFFER,0,pose);
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
    bind(air);use("air");gl.drawArrays(gl.TRIANGLES,0,3);
    stats.draws=1;
    gl.enable(gl.DEPTH_TEST);
    // Invert the actual orbit, including its off-centre dolly. Cache the
    // small fuel depth surface between camera moves and until the log
    // starts splitting. Freeze it again once both pieces have settled.
    const age=clamp(clock-breakAt,0,.8);
    const dy=aim[2]*.128-40,dz=aim[2]-2380,rz=lens[2]*dz-lens[3]*dy;
    flameEye[0]=lens[1]*rz;
    flameEye[1]=40+lens[2]*dy+lens[3]*dz;
    flameEye[2]=2380+lens[0]*rz;
    if(force||age!==fuelAge||hypot(flameEye[0]-fuelPose[0],flameEye[1]-fuelPose[1],flameEye[2]-fuelPose[2])>.034){
      bind(fuelSurface);
      gl.clearColor(1,0,0,1);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      drawMesh("fuel",court.fuel);
      gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
      fuelPose.set(flameEye);fuelAge=age;
    }
    bind(shade);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    drawMesh("shadow",company.aux);drawMesh("shadow",scout.aux);
    bind(canopy);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    drawMesh("top",company.aux);drawMesh("top",scout.aux);
    drawMesh("stoneDepth",court.caster);drawMesh("gardenDepth",growth.caster);
    reflecting=true;
    bind(reflections);
    gl.clearColor(0,0,0,0);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    drawMesh("actors",company.aux);drawMesh("actors",scout.aux);
    use("flame");gl.drawArrays(gl.TRIANGLE_STRIP,0,4);stats.draws++;
    reflecting=false;
    bind(direct?null:main);
    gl.clearColor(.019,.031,.044,1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    // A soft edge can otherwise write depth over an unshaded leaf behind
    // it when two wind-bent fronds cross within one sorting interval.
    const splitBlades=homepage&&direct;
    // The vault is already ordered near to far, behind the solid leaves.
    // Drawing it here would rasterize the distant sky and ridges twice.
    // Reuse the very same vertex programs, skin palette and index ranges.
    const earlyDepth=homepage&&direct;
    if(earlyDepth){
      // Leave a narrow quantisation margin. The normal LESS draw retains
      // the first visible fragment when two surfaces share a depth value.
      gl.colorMask(false,false,false,false);
      gl.polygonOffset(0,2);gl.enable(gl.POLYGON_OFFSET_FILL);
      drawMesh("castDepth",company);drawMesh("castDepth",scout);
      drawMesh("staticDepth",court);
      if(splitBlades){
        gl.polygonOffset(0,16);
        // Keep the same linked vertex/fragment pair. A separate mask
        // program can interpolate UVs differently on nearly edge-on tips.
        drawMesh("bladeBody",growth.edges,true);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true,true,true,true);
    }
    // Resolve solid pinnae before the more expensive ridge behind them.
    // They write their own exact depth, without an alpha-mask prepass.
    drawMesh("actors",company);drawMesh("actors",scout);
    if(splitBlades)drawMesh("bladeBody",growth.edges);
    // On a dense homepage, opaque leaves can reject the paving behind
    // them before its reflection, shadow and wet-stone shaders run. The
    // court depth pass still hides plants behind the coping and steps.
    if(earlyDepth)drawMesh("solid",growth.solid);
    drawMesh("court",court);
    if(!earlyDepth)drawMesh("solid",growth.solid);
    drawMesh("vault",vault);
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    drawMesh(splitBlades?"bladeEdge":"growth",growth.edges);
    gl.depthMask(false);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    use("flame");gl.drawArrays(gl.TRIANGLE_STRIP,0,4);stats.draws++;
    const count=swarm.step(clock,dt,focus);
    use("motes",particles.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,particles.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,swarm.data,0,count*8);
    gl.blendFunc(gl.ONE,gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLES,0,3,count);
    gl.depthMask(true);gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    if(!direct){
      bind(glow);use("glow");gl.drawArrays(gl.TRIANGLES,0,3);
      bind(null);use("finish");gl.drawArrays(gl.TRIANGLES,0,3);
      stats.draws+=2;
    }else gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH]);
    stats.draws++;stats.frames++;
    if(!started)started=now;
    if(!force&&!options.native&&(++samples>=65||now-started>1500)){
      const hz=1000*(samples-1)/(now-started);
      const next=resolution.sample(scale,hz,direct&&homepage);
      if(next!==scale){scale=next;needsLayout=true}
      started=now;samples=1;
    }
  }
  let timer=0;
  function retry(){timer=0;render(performance.now(),true)}
  function render(timestamp,rechecking=false){
    if(!running)return;
    try{
      // A mid-refresh retry can land after the next frame was timestamped.
      const now=timestamp>last?timestamp:performance.now();
      if(backlog&&!backlog.ready(now)){
        // A fence can signal between two display refreshes. Yield to input
        // and take one more look before waiting a whole extra refresh.
        // A successful submission always returns to requestAnimationFrame.
        if(rechecking)frame=requestAnimationFrame(render);
        else timer=setTimeout(retry,8);
        return;
      }
      // Follow the same clock through a missed refresh. Bound the first
      // live step after a long main-thread stall. stop() resets last.
      const dt=last?clamp((now-last)*.001,0,.125):0;
      clock+=dt;last=now;
      draw(now,dt);
      if(direct)backlog.submitted(now);
      options.onFrame?.(dt);
      frame=requestAnimationFrame(render);
    }catch(e){stop();onError(e)}
  }
  function stop(){
    running=false;cancelAnimationFrame(frame);clearTimeout(timer);timer=0;backlog?.reset();
    cursor.inside=false;started=last=samples=0;resolution.suspend();
  }
  return {
    stats,start(){if(disposed||running)return;running=true;needsLayout=true;render(performance.now())},
    stop,view(yaw=0,pitch=0,zoom=0,study=0){
      const z=clamp(zoom,0,1480);
      const azimuth=min(.132,.008+.000116*z),tilt=min(.067,.006+.000074*z);
      manual[0]=clamp(yaw,-azimuth,azimuth);manual[1]=clamp(pitch,-tilt,tilt);manual[2]=z;mode=study;
    },
    renderAt(seconds){
      if(disposed||running)throw Error("Stop live animation before exporting a pose.");
      clock=seconds;draw(performance.now(),0,true);
    },
    dispose(){
      if(disposed)return;
      stop();disposed=true;activity.abort();resize.disconnect();
      for(const [name,ref] of objects)gl["delete"+name](ref);
    }
  };
}
