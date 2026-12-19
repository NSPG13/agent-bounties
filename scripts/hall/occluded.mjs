// Conservative occlusion from static, opaque surfaces, for a bounded orbit.
// The winding test happens in a common plane at z = reference. A point's
// displacement on this plane for any valid eye is bounded componentwise.
const {abs,min,max,floor,ceil}=Math;
// Only the fixed vault and court can act as blockers. Windblown surfaces
// can be culled, but a masked blade can never hide another triangle here.
// The 2x grid is transient and never goes to the browser.
const f=2280,ratio=2,width=1920*ratio,height=1080*ratio;
function meshData(mesh,leaves){
  const {indices:i,vertices:v}=mesh;
  const p=[];
  for(let j=0;j<v.length;j+=15){
    const z=v[j+2],s=leaves?abs(v[j+12])+.00001:0;
    const x=v[j]/z,y=v[j+1]/z,dz=.81*s;
    if(z-dz<650||abs(x)>3.5||abs(y)>2||s>=4)throw Error("Geometry outside occlusion bounds");
    const sx=f*(1.43*s+abs(x)*dz)/(z-dz),sy=f*(.57*s+abs(y)*dz)/(z-dz);
    p.push({x:(950+x*f)*ratio,y:(660+y*f)*ratio,z,near:z-dz,far:z+dz,sx,sy});
  }
  const triangles=[];
  for(let j=0;j<i.length;j+=3){
    // Water, spray and moving fuel must neither hide nor be hidden by
    // surfaces in a single static pose.
    if(!leaves&&[27,28,40,41].includes(v[i[j]*15+14]))continue;
    const a=p[i[j]],b=p[i[j+1]],c=p[i[j+2]];
    triangles.push({a,b,c,near:min(a.near,b.near,c.near),far:max(a.far,b.far,c.far),index:j});
  }
  return {p,triangles,i,mask:new Uint8Array(ceil(i.length/24))};
}
export function hidden(meshes){
  if(meshes.length!==3)throw Error("Expected vault, court and planting meshes");
  const data=meshes.map((m,i)=>meshData(m,i===2));
  const stride=width+1,events=new Int32Array(stride*height),boundary=new Int32Array(events.length),holes=new Int32Array(stride*(height+1));
  for(const span of [.981,.965,.912,.81,.69,.55])for(let high=1360;high<(span>.98?3370:6100);high*=1+(1-span)*.43){
    // Include all triangles from a sliding interval. The same occluder may
    // contribute to several depth slabs, but each proof is independent.
    const low=high*span,reference=2/(1/low+1/high);
    let y0=height,y1=0;
    for(const {p} of data)for(const a of p){
      // Project through a moving eye E onto world Z=reference. Relative
      // to the neutral shot, X moves by
      // f (Ex - Ez X/Z) (1/reference - 1/Z) / (1 - Ez/Z).
      // With yaw and pitch bounded at .011 and .007, the orbit displaces
      // the eye by < 26.2, 16.7 and .5. The padded X/Y bounds also allow
      // for the Z term. sx and sy enclose wind. Keep a raster margin.
      const m=f*max(abs(1/a.near-1/reference),abs(1/a.far-1/reference));
      a.dx=(.18+a.sx+29*m)*ratio;
      a.dy=(.18+a.sy+20*m)*ratio;
    }
    function edge(a,b){
      // A horizontal line cuts the nominal boundary at one point.
      // Mark the entire interval it might cut for any allowed viewpoint.
      let sign=1;
      if(b.y<a.y){const tmp=a;a=b;b=tmp;sign=-1}
      const dy=max(a.dy,b.dy)+.5,dx=max(a.dx,b.dx)+.5;
      const first=max(0,ceil(a.y-dy-.5)),end=min(height,floor(b.y+dy-.5)+1);
      const v=b.y===a.y?0:(b.x-a.x)/(b.y-a.y);
      y0=min(y0,first);y1=max(y1,end);
      for(let y=first;y<end;y++){
        const row=y*stride,m=y+.5;
        if(m>=a.y&&m<b.y)events[row+min(width,max(0,ceil(a.x+v*(m-a.y)-.5)))]+=sign;
        const x0=a.x+v*max(0,m-dy-a.y),x1=m+dy>=b.y?b.x:a.x+v*(m+dy-a.y);
        const l=max(0,ceil(min(x0,x1)-dx-.5)),r=min(width,floor(max(x0,x1)+dx-.5)+1);
        if(l<r){boundary[row+l]++;boundary[row+r]--}
      }
    }
    for(const {triangles,i,p} of data.slice(0,2)){
      // Orient the projected triangles consistently. Shared edges with
      // opposite directions cancel exactly, even as the eye moves. A
      // nonzero winding number cannot change without crossing a surviving
      // boundary. Keep both copies of a fold if they have the same sign.
      const n=p.length,edges=new Map();
      const push=(u,v)=>{
        if(u===v)return;
        const key=min(u,v)*n+max(u,v),count=(edges.get(key)||0)+(u<v?1:-1);
        if(!count)edges.delete(key);else edges.set(key,count);
      };
      for(const {a,b,c,near,far,index:j} of triangles)if(near>=low&&far<=high){
        const flip=(b.x-a.x)*(c.y-a.y)<(c.x-a.x)*(b.y-a.y);
        const l=i[j],m=i[j+(flip?2:1)],r=i[j+(flip?1:2)];
        push(l,m);push(m,r);push(r,l);
      }
      for(const [key,num] of edges){
        const a=p[floor(key/n)],b=p[key%n];
        for(let j=0;j<abs(num);j++)num>0?edge(a,b):edge(b,a);
      }
    }
    if(y0>=y1)continue;
    // Summed-area table of uncertain cells, including all possible
    // positions of every boundary. A query must have no uncertain cells.
    holes.fill(0,y0*stride,(y0+1)*stride);
    for(let y=y0;y<y1;y++){
      let winding=0,risk=0,count=0;
      for(let j=y*stride,end=j+width;j<end;j++){
        winding+=events[j];risk+=boundary[j];
        if(!winding||risk)count++;
        holes[j+stride+1]=holes[j+1]+count;
      }
    }
    events.fill(0,y0*stride,y1*stride);boundary.fill(0,y0*stride,y1*stride);
    for(const {triangles,mask} of data)for(const {a,b,c,near,index:k} of triangles){
      const j=k/3;
      // The entire swept triangle must lie behind the far plane, with
      // clearance for depth quantization and the homepage depth bias.
      if(near<=high+3||(mask[j>>3]&(1<<(j&7))))continue;
      const top=floor(min(a.y-a.dy,b.y-b.dy,c.y-c.dy)),bottom=ceil(max(a.y+a.dy,b.y+b.dy,c.y+c.dy));
      if(top<y0||bottom>y1)continue;
      const l=floor(min(a.x-a.dx,b.x-b.dx,c.x-c.dx)),r=ceil(max(a.x+a.dx,b.x+b.dx,c.x+c.dx));
      if(l<0||r>width)continue;
      const t=top*stride,h=bottom*stride;
      if(holes[h+r]-holes[h+l]===holes[t+r]-holes[t+l])mask[j>>3]|=1<<(j&7);
    }
  }
  return data.map(({mask})=>mask);
}
