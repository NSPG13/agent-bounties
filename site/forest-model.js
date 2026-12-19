// Geometry and skinning in the shot's calibrated perspective. The optical
// axis is +Z and Y points down. A unit at the hearth spans one design pixel.
// Vertices are in world space, with fixed UVs and a two-influence skin.
export const focal=2280, axisX=950, axisY=660, ground=241;
const {sin,cos,PI,sqrt,hypot,abs,max,min,pow}=Math, TAU=2*PI;
export const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const mul=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];
export const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
export const unit=v=>mul(v,1/(hypot(...v)||1));
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const clamp=(x,lo=0,hi=1)=>min(hi,max(lo,x));
export function random(seed) {return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);}
export const fromShot=(x,y,z)=>[(x-axisX)*z/focal,(y-axisY)*z/focal,z];
export const toShot=([x,y,z])=>[x*focal/z+axisX,y*focal/z+axisY];
export const shotUV=p=>{const [x,y]=toShot(p);return [x/1920,y/1080]};
export const castUV=p=>{const [x,y]=toShot(p);return [(x-470)/980,(y-600)/350]};
export const castPoint=([x,y,z])=>fromShot(470+x*.5,600+y*.5,z);
export const rgb=n=>[(n>>16)/255,(n>>8&255)/255,(n&255)/255];
export const weight=(a,b,w)=>[a,b,clamp(w)];
const black=[0,0,0], up=[0,-1,0], blank=[0,0];
export class Mesh {
  constructor(compact=false,sortOpaque=false,auxiliary=false) {
    this.secondary=auxiliary?[]:null;
    this.v=[];this.i=[];this.parts=0;this.compact=compact;
    this.batches=sortOpaque?[]:null;
  }
  vertex(p,n,uv,colour,kind,bone=0) {
    const i=this.v.length/15;
    this.v.push(p[0],p[1],p[2],n[0],n[1],n[2],uv[0],uv[1],colour[0],colour[1],colour[2]);
    if(typeof bone==="number")this.v.push(bone,bone,0,kind);
    else this.v.push(bone[0],bone[1],bone[2],kind);
    return i;
  }
  // Parametric patch. Samples carry positions, shading normals, uv and optional
  // weights. A seam duplicates only the normal/UV discontinuity at an edge.
  patch(nx,ny,kind,colour,skin,sample,uvFn=shotUV) {
    if(this.compact&&kind<20&&nx>=10)nx=Math.max(8,Math.floor(nx*.67));
    const first=this.v.length/15;
    colour=typeof colour==="number"?rgb(colour):colour;
    ++this.parts;
    for(let j=0;j<=ny;++j)for(let i=0;i<=nx;++i){
      const a=sample(i/nx,j/ny,i,j), p=a[0];
      const k=this.vertex(p,a[1]||up,a[2]||uvFn(p,i/nx,j/ny),a[4]||colour,kind,a[3]??skin);
      if(i&&j)this.i.push(k-nx-2,k-nx-1,k,k,k-1,k-nx-2);
    }
    // The shadow and water buffers are at most 768px across. Reuse the
    // skinned vertex stream but step over internal samples of each patch.
    // Preserve the seam, end caps and the outer edge of every visible limb.
    if(this.secondary&&kind!==15&&kind!==21){
      const stride=nx+1;
      const coarseX=Math.min(nx,Math.max(5,Math.ceil(nx*.36)));
      const coarseY=Math.min(ny,Math.max(3,Math.ceil(ny*.49)));
      for(let j=1;j<=coarseY;j++){
        const lower=first+Math.round(ny*(j-1)/coarseY)*stride;
        const upper=first+Math.round(ny*j/coarseY)*stride;
        for(let i=1;i<=coarseX;i++){
          const x0=Math.round(nx*(i-1)/coarseX),x1=Math.round(nx*i/coarseX);
          this.secondary.push(lower+x0,lower+x1,upper+x1,upper+x1,upper+x0,lower+x0);
        }
      }
    }
    if(this.batches){
      const end=this.i.length,start=end-6*nx*ny;
      let z=0;
      for(let i=15*first+2;i<this.v.length;i+=15)z+=this.v[i];
      this.batches.push([start,end,kind===39?1e6:z/((nx+1)*(ny+1))]);
    }
    return first;
  }
  freeze(){
    const vertices=new Float32Array(this.v);
    const type=vertices.length/15>65535?Uint32Array:Uint16Array;
    const indices=new type(this.i);
    // Static opaque patches share the same orientation to the camera in
    // the entire orbit. Front-to-back submission enables early depth rejection.
    if(this.batches){
      let k=0;
      for(const [start,end] of this.batches.sort((a,b)=>a[2]-b[2]))
        for(let i=start;i<end;i++)indices[k++]=this.i[i];
      this.batches=null;
    }
    const secondary=this.secondary?new type(this.secondary):null;
    this.v=this.i=this.secondary=null;
    return {vertices,indices,secondary,parts:this.parts};
  }
}
// Frames are rows of a 3 x 4 affine transform. Every joint stores its pivot
// in the neutral pose. Rotating at that pivot is equivalent to applying the
// inverse bind matrix, local pose and parent's world matrix, in that order.
export class Skeleton {
  constructor(){
    this.bones=[];this.data=new Float32Array(256*12);
    this.joint("world",0,[0,0,0]);
  }
  joint(name,parent,origin){
    const id=this.bones.length;
    if(id>=256)throw Error("Forest skeleton exceeds its uniform block");
    this.bones.push({name,parent,origin,r:[0,0,0],d:[0,0,0]});
    return id;
  }
  turn(i,x=0,y=0,z=0){const r=this.bones[i].r;r[0]=x;r[1]=y;r[2]=z;}
  move(i,x,y,z){const d=this.bones[i].d;d[0]=x;d[1]=y;d[2]=z;}
  solve(){
    const m=this.data;
    m[0]=m[5]=m[10]=1;
    for(let i=1;i<this.bones.length;i++){
      const {parent,r,d,origin:o}=this.bones[i];
      const X=sin(r[0]),Y=sin(r[1]),Z=sin(r[2]),a=cos(r[0]),b=cos(r[1]),c=cos(r[2]);
      const xx=c*b, xy=c*Y*X-Z*a, xz=c*Y*a+Z*X;
      const yx=Z*b, yy=Z*Y*X+c*a, yz=Z*Y*a-c*X;
      const zx=-Y, zy=b*X, zz=b*a;
      const x=o[0]+d[0]-(xx*o[0]+xy*o[1]+xz*o[2]);
      const y=o[1]+d[1]-(yx*o[0]+yy*o[1]+yz*o[2]);
      const z=o[2]+d[2]-(zx*o[0]+zy*o[1]+zz*o[2]);
      for(let h=0;h<12;h+=4){
        const j=12*parent+h,k=12*i+h,l=m[j],s=m[j+1],t=m[j+2];
        m[k]=l*xx+s*yx+t*zx;
        m[k+1]=l*xy+s*yy+t*zy;
        m[k+2]=l*xz+s*yz+t*zz;
        m[k+3]=l*x+s*y+t*z+m[j+3];
      }
    }
    return m;
  }
}

export function basis(dir) {
  const n=unit(dir);
  const u=unit(cross(n,abs(n[2])>.94?[0,1,0]:[0,0,1]));
  return [u,unit(cross(n,u)),n];
}
export const around=(u,v,a)=>add(mul(u,cos(a)),mul(v,sin(a)));
export function tube(mesh,ps,rs,kind,colour,skin,n=12,uv=shotUV,oval=1,flute=0) {
  // Rotation-minimising frame along a swept section, including the end caps.
  let prev;
  const frames=ps.map((p,j)=>{
    const a=ps[max(0,j-1)],b=ps[min(j+1,ps.length-1)],axis=unit(sub(b,a));
    const u=prev?unit(cross(prev,axis)):basis(axis)[0],v=unit(cross(axis,u));
    prev=v;
    const dr=(rs[min(j+1,ps.length-1)]-rs[max(j-1,0)])/(hypot(...sub(b,a))||1);
    return [u,v,axis,dr];
  });
  mesh.patch(n,ps.length-1,kind,colour,0,(s,t,i,j)=>{
    const [u,v,axis,dr]=frames[j],a=s*TAU;
    const r=rs[j]*(1+flute*(sin(a*5+t*3)+.6*cos(a*8-t*4)));
    const p=add(ps[j],add(mul(u,cos(a)*r),mul(v,sin(a)*r*oval)));
    const normal=unit(sub(around(u,mul(v,1/oval),a),mul(axis,dr)));
    return [p,normal,uv(p,s,t),typeof skin==="function"?skin(t,j):skin];
  });
}
export function sphere(mesh,centre,r,kind,colour,skin,n=14,m=9,uv=shotUV,rot=0) {
  const a=cos(rot),b=sin(rot);
  const turn=([x,y,z])=>[x*a+z*b,y,z*a-x*b];
  mesh.patch(n,m,kind,colour,skin,(s,t)=>{
    const h=sin(t*PI),v=[sin(TAU*s)*h,-cos(t*PI),-cos(s*TAU)*h];
    return [add(centre,turn(v.map((x,i)=>x*r[i]))),unit(turn(v.map((x,i)=>x/r[i])))];
  },uv);
}
export function band(mesh,a,b,r0,r1,kind,col,bone,n=12,uv=shotUV,bev=.12) {
  const f=[0,.002,bev,1-bev,.998,1];
  tube(mesh,f.map(t=>mix(a,b,t)),[.001,r0*.9,r0,r1,r1*.9,.001],kind,col,bone,n,uv);
}
export function torus(mesh,center,axis,r,thick,kind,col,bone,n=24,m=6,uv=shotUV){
  const [u,v,w]=basis(axis);
  mesh.patch(n,m,kind,col,bone,(s,t)=>{
    const radial=around(u,v,s*TAU),N=around(radial,w,t*TAU);
    return [add(center,add(mul(radial,r),mul(N,thick))),N];
  },uv);
}
