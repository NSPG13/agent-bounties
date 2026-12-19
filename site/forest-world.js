// The architecture is built in metres scaled to the original lens. The vault,
// courtyard, trees and fire share a depth buffer with all seven skeletons.
import {Mesh,random,clamp,fromShot,toShot,shotUV,unit,cross,mix,add,mul,sub,torus,tube,sphere,band,ground,axisX,axisY,focal,rgb} from "./forest-model.js";
const {sin,cos,PI,abs,min,max,pow,sqrt,exp,hypot}=Math,TAU=2*PI;
const sky=20,rib=21,bark=22,glass=23,vein=24,forest=25,leaves=26,
  stone=30,slate=31,moss=32,inlay=33,iron=34,log=35,ember=36,edge=37,step=38,black=39;
const up=[0,-1,0],dark=0x302921,cream=0xa39272,amber=0xd58e40;
const surface=(r,y,theta)=>[sin(theta)*r,y,2280+cos(theta)*r];
const at=(x,y,z)=>fromShot(x,y,z);
const noise=(x,y)=>sin(x*49.35+y*23.23)*.43+sin(x*99.1-y*9.23)*.27+sin(x*3.78+y*7.5)*.30;
function masonry(mesh,r0,r1,y,deep,angle,end,mat,col,bevel=1.5,segments=3,seed=0){
  // Radial voussoirs with a bevel on both rims and a separate end face.
  const span=end-angle,b=min(bevel,(r1-r0)*.33,deep*.35);
  const profile=[[r0,y+deep,-1,0],[r0,y+b,-1,-.23],[r0+b,y,-.21,-1],
    [r1-b,y,.13,-1],[r1,y+b,1,-.24],[r1,y+deep,1,0]];
  // Unroll the inner face, both chamfers, the crown and the outside face.
  // Adjacent rows never reverse direction or collapse onto the same texel.
  const run=[0];
  for(let i=1;i<profile.length;i++)run.push(run[i-1]+hypot(profile[i][0]-profile[i-1][0],profile[i][1]-profile[i-1][1]));
  // End distances and a per-block finish occupy three otherwise unused
  // rig bytes on static masonry. Bevels continue around both cut ends.
  const paving=mat===slate,cut=paving||mat===stone;
  const length=span*(r0+r1)*.5,lip=min(length*.09,b*(paving?.76:.75));
  const edges=cut?segments+2:segments;
  const joint=t=>[min(255,Math.round(t*length)),min(255,Math.round((1-t)*length)),seed%1];
  function point(t,j){
    const [r,v,n,h]=profile[j],a=angle+span*t;
    const chip=(j>0&&j<5)?.34*noise(seed+7*t,j+seed):0;
    const edge=cut?(t===0?-1:t===1?1:0):0;
    const loss=abs(edge)*lip*(.66+.22*noise(seed+j,j-.5*seed));
    const course=paving?.51*(.54*t+.46*(r-r0)/(r1-r0)-.5)*sin(seed*27.):0;
    const vtx=surface(r+chip-loss*n,v+chip*.67-loss*h+course,a);
    const uv=paving?[r-r0,r1-r]:[a*max(100,(r0+r1)*.5)*.017+seed,run[j]*.017+seed*.321];
    return [vtx,unit([sin(a)*n+1.25*edge*cos(a),h,cos(a)*n-1.25*edge*sin(a)]),uv,joint(t)];
  }
  mesh.patch(edges,5,mat,col,0,(s,t,i,j)=>{
    const u=cut&&i&&i<edges?(lip+(i-1)*(length-2*lip)/segments)/length:s;
    return point(u,j);
  });
  for(const k of [0,1]){
    const a=angle+span*k,normal=mul([cos(a),0,-sin(a)],k?1:-1);
    mesh.patch(1,2,mat,col,0,(s,t,i,j)=>{
      const [p]=point(k,i?5-j:j);
      return [p,normal,paving?[0,0]:[hypot(p[0],p[2]-2280)*.017+seed,p[1]*.017],mat===stone?[255,255,seed%1]:joint(k)];
    });
  }
}
function arc(mesh,r,y,w,start,end,material,col,steps=112) {
  const emitter=material===inlay?[]:null;
  mesh.patch(steps,4,material,col,0,(s,t)=>{
    const a=start+(end-start)*s,theta=(t-.5)*PI*1.68;
    const p=surface(r+sin(theta)*w,y-cos(theta)*w,a);
    if(r>500)p[2]=2280+(p[2]-2280)*(r<700?.679:.88);
    if(emitter&&t===.5)emitter.push(p);
    return [p,[sin(a)*sin(theta),-cos(theta),cos(a)*sin(theta)],[s*(end-start)*r*.017,theta*w*.017]];
  });
  if(emitter)mesh.strips.push({points:emitter,power:.76*w,reach:230});
}
function courses(mesh,r0,r1,y,h,n,mat,col,rng,options={}){
  const {start=0,end=TAU,gap=1,b=1.3,irregular=.4,seg=2}=options;
  for(let j=0;j<n;j++){
    const a=start+(end-start)*j/n,d=(end-start)/n;
    const value=rng(),tone=mat===slate?.63+.62*value:.76+.40*value;
    const colour=mul(rgb(col),tone);
    masonry(mesh,r0,r1,y+(rng()-.5)*irregular,h,a+gap*.5/r1,a+d-gap*.5/r1,mat,colour,b,seg,rng()*62);
  }
}
function pavedCourt(mesh,rng) {
  // Flagstones meet in alternating fan courses. Two solid inner rings and
  // finer interrupted outer inlays follow the perspective of the ground.
  mesh.patch(1,1,black,0x130f0e,0,(u,v)=>[[(u-.5)*4900,244,720+v*4800],up,[u,v]]);
  for(const [r,R,n] of [[240,295,52],[295,379,43],[379,482,48],[482,565,47],[565,637,56],[637,761,65],[761,914,65],[914,1109,64],[1109,1330,63],[1330,1600,64]]){
    // Leave a narrow radial bed of dark mortar between neighbouring courses.
    const start=PI+(r%2?.5:0)*TAU/n+.0037*sin(r);
    courses(mesh,r+.66,R-.66,ground,9,n,slate,0x877665,rng,{start,end:start+TAU,b:1.76,gap:1.72,irregular:1.06,seg:r>900?2:3});
  }
  for(const [r,w] of [[270,3.4],[283,2],[300,3.2],[538,5],[548,2.8],[560,2.7],[632,3.1],[641,2.4],[879,4.2],[893,2.4],[1011,2.3]]){
    arc(mesh,r,ground-1,w,0,TAU,iron,0x69533e,114);
  }
  for(const [r,w] of [[265,1.11],[558,1.37],[640,.81],[878,1.09],[890,.77],[1010,1.04]]){
    arc(mesh,r,ground-3.4,w,0,TAU,inlay,0x4ae4ee,168);
  }
  // A rear riser supports the four pairs of feet furthest from the camera.
  courses(mesh,143,286,225,19,22,stone,0x69553e,rng,{start:-1.43,end:1.32,b:2,seg:4});
  courses(mesh,286,444,225,19,17,stone,0x69553e,rng,{start:-1.13,end:1.13,b:2,seg:4});
  // Return the upper step behind Aster's heel along the curved bench.
  courses(mesh,286,323,225,19,2,stone,0x69553e,random(744),{start:-1.49,end:-1.13,b:1.27,seg:6});
  for(const s of [-1,1]){
    const a=s>0?1.11:-2.14;
    courses(mesh,250,460,236,9,8,stone,0x554835,rng,{start:a,end:a+1.03,seg:4});
  }
  // Moulded steps visible between the figures and through the side doors.
  for(let j=0;j<4;j++) {
    const z=2740+110*j,y=183-19*j;
    for(let k=-6;k<=6;k++){
      const x=(k+(j%2)*.5)*146;
      block(mesh,[x,y+12,z],[145,25,125],step,mul(rgb(0x826e56),.7+rng()*.4),2.1);
    }
  }
  // Two courses of rough-hewn blocks behind and beneath the actors.
  const benchStart=mesh.v.length;
  for(let j=0;j<2;j++)courses(mesh,355,506,195+j*23,26,17,stone,0x9d8159,rng,
    {start:-1.83+.066*j,end:1.83+.066*j,b:2.1,gap:2.4,irregular:2,seg:5});
  courses(mesh,341,514,169,29,18,stone,0xa58357,rng,{start:-1.88,end:1.88,b:3.4,gap:2.6,irregular:2.1,seg:5});
  for(const [r,y] of [[338.9,187.5],[339.1,192.4],[352.9,212],[352.9,216],[352.9,234]]){
    arc(mesh,r,y,1.6,-1.86,1.86,iron,0x896244,96);
  }
  // An inward section supports the smaller chassis. Machine a recess for
  // the larger chassis at the right end so both lower legs clear the lip.
  // The lower courses and the brass trim follow the same plan as the cap.
  const smooth=t=>{t=clamp(t);return t*t*(3-2*t)};
  function offset(a){
    const narrow=smooth((a+1.37)/.22)*smooth((-.63-a)/.25);
    return -61*narrow+19*smooth((a-1.28)/.20)+49*smooth((a-1.64)/.19);
  }
  for(let k=benchStart;k<mesh.v.length;k+=15){
    const v=mesh.v,x=v[k],z=v[k+2]-2280,r=hypot(x,z),a=Math.atan2(x,z);
    const d=offset(a)*clamp((487-r)/110),scale=1+d/r;
    v[k]=x*scale;v[k+2]=2280+z*scale;
    if(abs(v[k+4])<.55&&r<410){
      const angle=a-Math.atan((offset(a+.002)-offset(a-.002))/(.004*(r+d)));
      const side=x*v[k+3]+z*v[k+5]<0?-1:1;
      v[k+3]=side*sin(angle);v[k+5]=side*cos(angle);
    }
  }
  for(const side of [-1,1]){
    const a=side===1?1.29:-1.89;
    courses(mesh,453,538,161,78,4,moss,0x887353,rng,{start:a,end:a+.60,b:8,gap:2.1,seg:7});
    for(let k=0;k<4;k++){
      const cx=side*(391+33*k),cz=2113+7*k;
      const centre=[cx,201+(k%2)*3,cz];
      const rad=[29,37+5*sin(k),37];
      const rounded=x=>Math.sign(x)*pow(abs(x),.42);
      mesh.patch(15,11,moss,0xa48f60,0,(s,t)=>{
        const a=s*TAU,v=[sin(a)*sin(t*PI),-cos(t*PI),-cos(a)*sin(t*PI)];
        const rnd=1+.048*noise(s*7,t*8);
        const p=add(centre,v.map((x,i)=>rounded(x)*rad[i]*rnd));
        return [p,unit(v),[s,t]];
      });
    }
    for(let j=0;j<38;j++){
      const v=a+.57*rng(),r=460+85*rng();
      const p=surface(r,164-rng()*2,v);
      sphere(mesh,p,[3+rng()*14,1+rng()*3.6,5+rng()*9],moss,0x59602a,0,6,3);
    }
  }
}
function block(mesh,centre,dims,k,col,b){
  const [x,y,z]=centre,[w,h,d]=mul(dims,.5);
  const section=[[-w+b,-d],[w-b,-d],[w,-d+b],[w,d-b],[w-b,d],[-w+b,d],[-w,d-b],[-w,-d+b],[-w+b,-d]];
  const rings=[[-h,0],[-h,b],[-h+b,0],[h-b,0],[h,b]];
  mesh.patch(8,4,k,col,0,(s,t,i,j)=>{
    const [a,c]=section[i],dy=rings[j][0],edge=rings[j][1];
    const px=j===0?0:a-Math.sign(a)*edge,pz=j===0?0:c-Math.sign(c)*edge;
    return [[x+px,y+dy,z+pz],unit([a/w,j<2?-3:j>3?2:0,c/d]),[(x+px)*.011,(z+pz+dy)*.011]];
  });
}
// Matching splinter faces share the same cut line until the core fails.
// The two halves rotate about their supported ends in every render pass.
function breakawayOak(mesh){
  for(const side of [-1,1]){
    const kind=side<0?40:41;
    const sample=(a,t,j)=>{
      const splinter=1.92*sin(5*a)+.95*cos(8*a+1)+.62*sin(3*a);
      const h=j<2?.015:j>15?.99:(j-1)/15;
      const x=side*(55*(1-h)+.06)+splinter*h**5;
      const r=(j===0||j===17?.001:1)*(9.66-.89*h+.54*sin(a*7+h*2)+.51*cos(a*3-h));
      return [x,172-side*10*(1-h)-3*h+sin(a)*r,2245+side*22*(1-h)+cos(a)*r];
    };
    mesh.patch(mesh.compact?12:24,17,kind,0x462616,0,(s,t,i,j)=>{
      const a=s*TAU,p=sample(a,t,j);
      let n=unit([(.178-.055*side)*sin(a)-.4*cos(a),sin(a),cos(a)]);
      if(j<1||j>16)n=unit([side*(j===0?1:-1),.44,.01]);
      return [p,n,[s,t]];
    });
    for(let j=0;j<7;j++){
      const a=TAU*j/7,base=sample(a,1,16),toward=sample(a,.88,14);
      const end=add(base,[-side*(1+.9*sin(a*3)),.31*sin(7*a),-.34]);
      tube(mesh,[toward,base,end],[.39,.72,.024],kind,0xb54c0d,0,5,(_,u,t)=>[u,t]);
    }
  }
}
function brazier(mesh,rng) {
  breakawayOak(mesh);
  // A transverse half-round supports the high end of the burning billet.
  // Its sloping crown lets that end roll down as the middle gives way.
  tube(mesh,[[42,195,2235],[42,195,2236],[50,188,2250],[57,180,2269],
    [62,185,2284],[66,193,2301],[67,194,2303]],
    [.05,8.6,9.4,10.7,10.3,9.1,.05],log,0x4c301b,0,14,(_,s,t)=>[s+.52,t+.21],.94,.095);
  // Bevelled sandstone coping, iron ash pan, open lattice of split oak.
  courses(mesh,204,254,218,23,42,stone,0xbfa27a,rng,{gap:1.5,b:1.68,irregular:1.15,seg:3});
  arc(mesh,254.3,236,2.2,0,TAU,iron,0x3a2c23,192);
  arc(mesh,256.64,235.41,.86,0,TAU,inlay,0x59f5fa,192);
  courses(mesh,138,204,231,10,32,iron,0x594330,rng);
  courses(mesh,116,134,205,33,23,iron,0x90633b,rng,{gap:1.1,seg:3});
  arc(mesh,132,206,2.3,0,TAU,edge,0xd89c56);
  // A collapsed charcoal bed carries the stacked logs all the way to the
  // inside lip. Keep its random stream independent of the other scenery.
  const ash=random(3868);
  sphere(mesh,[0,213,2280],[118,24,118],log,0x341509,0,36,16);
  for(let i=0;i<(mesh.compact?88:195);i++){
    const a=i*2.39996+.09*ash(),r=108*sqrt(ash());
    const s=3.5+ash()*8.2, y=204-ash()*6-16*(1-r/108);
    const center=surface(r,y,a),sizes=[s*(.57+ash()),s*(.39+.39*ash()),s];
    mesh.patch(7,3,ember,0x72260d,0,(u,t)=>{
      const theta=t*2.32,h=sin(theta),v=[sin(u*TAU)*h,-cos(theta),cos(u*TAU)*h];
      const d=1+.179*noise(v[0]+a,v[1]+v[2]*3);
      return [add(center,v.map((val,k)=>val*sizes[k]*d)),v];
    });
  }
  // Fill the spaces between the large coals with broken clinker. The
  // slivers lie on the ash mound and share the fire's depth buffer.
  const cinder=random(9405);
  for(let i=0;i<(mesh.compact?53:204);i++){
    const angle=2.399963*i,r=73+42*cinder(),y=211.6-24*sqrt(1-(r/118)**2);
    const mid=surface(r,y,angle),size=1.23+3.4*cinder();
    const seed=cinder()*TAU,darkness=cinder();
    mesh.patch(3,1,ember,[.16+.49*darkness,.12,.066],0,(u,t)=>{
      const a=seed+u*TAU;
      const p=[sin(a),-.24,cos(a)];
      const v=t?add(mid,mul(p,size*(.93+.29*sin(a*3.4)))):add(mid,[0,-size,0]);
      return [v,t?unit(p):up,[u,t]];
    });
  }
  for(let i=0;i<29;i++){
    const a=i*2.42+1.13,r=24+rng()*79,c=surface(r,209-rng()*6,a);
    sphere(mesh,c,[8+7*rng(),4+5*rng(),10],ember,0xa5330d,0,7,5);
  }
  for(let i=0;i<15;i++){
    const angle=i*2.397+.17,side=(rng()-.5)*.72;
    const a=surface(83+rng()*36,207-rng()*8,angle),b=surface(8+rng()*39,194-rng()*18,angle+PI+side),r=5+rng()*6;
    const section=[],radii=[],seed=3.73*i;
    // Preserve a split, blunt end grain. The former taper took a full
    // fourteenth of a log and read as pointed sticks in the close camera.
    for(let j=0;j<=13;j++){
      const u=j===0?0:j===13?1:.013+(j-1)*.0885,d=sin(u*PI);
      section.push(add(mix(a,b,u),[1.65*d*sin(seed+3*u),.9*d*cos(seed+5*u),2.3*d*sin(u*4+seed)]));
      radii.push((j===0||j===13?.012:1)*r*(1.-u*.26+.07*sin(u*20+seed)));
    }
    tube(mesh,section,radii,log,0x4e301d,0,12,(p,s,t)=>[s*.88+seed,t+seed*.27],.865,.092);
    // The split edges catch the light and preserve irregular silhouettes.
    const ray=unit(sub(b,a)),left=unit(cross(ray,up));
    for(const side of [-1,1]){
      const line=section.slice(1,12).map((p,j)=>add(add(p,mul(left,radii[j+1]*side*.7)),[0,-radii[j+1]*(.62+.125*sin(j+seed)),0]));
      tube(mesh,line,line.map((p,j)=>.11+.41*abs(sin(j*.74+seed))),ember,0xe67b36,0,4);
    }
    // Broken slivers follow the warped bark instead of crossing the air
    // between the two end faces. Only their recessed edges conduct heat.
    const split=section.slice(2,11).map((p,j)=>add(add(p,mul(left,r*.16*sin(j*.73+seed))),[0,-radii[j+2]*.74,0]));
    tube(mesh,split,split.map((_,j)=>.08+abs(sin(j*.57+seed))*.62),ember,0xff8320,0,5);
  }
}


// Catmull-Rom interpolants retain the silhouettes of the lancets and canopy.
function spline(path,t){
  const i=min(path.length-2,Math.floor(t*(path.length-1))),a=path[max(0,i-1)],b=path[i],c=path[i+1],d=path[min(path.length-1,i+2)];
  const f=t*(path.length-1)-i;
  return b.map((v,j)=>v+.5*f*((c[j]-a[j])+f*((2*a[j]-5*v+4*c[j]-d[j])+f*(3*(v-c[j])+d[j]-a[j]))));
}
function sweepPath(mesh,path,mat,col,n=12,steps=40,flat=1,flute=0){
  const pp=[],rr=[];
  for(let i=0;i<=steps;i++){
    const [x,y,z,r]=spline(path,i/steps);
    pp.push(at(x,y,z));rr.push(r*z/focal);
  }
  if(mat===vein)mesh.strips.push({points:pp,power:1.8,reach:360});
  tube(mesh,pp,rr,mat,col,0,n,shotUV,flat,flute);
}
function ridge(mesh,kind,x0,x1,top,bottom,depth,uv,nx,ny,col=0xffffff) {
  function sample(s,t) {
    const x=x0+(x1-x0)*s,y=top(x)+(bottom(x)-top(x))*t;
    return at(x,y,depth(x,y,s,t));
  }
  mesh.patch(nx,ny,kind,col,0,(s,t)=>{
    const p=sample(s,t),n=unit(cross(sub(sample(s,t+.0005),p),sub(sample(s+.0005,t),p)));
    return [p,n,uv(p,s,t)];
  });
}
// Surveyed spill lips in the calibrated lens. Each braid has a complete
// cross section. Its vertical coordinate is elapsed free-fall time, so the
// distance between foam crests increases on the way down.
function cascades(mesh,compact){
  const rng=random(66109);
  const chutes=[
    [962.7,505.2,962,577,5095,4770,3.65,1.4],
    [970,505.5,962.8,531,5096,4970,1.3,-2.4],
    [1093,548.7,1087.3,582,5110,4920,1.65,-1.8],
    [1101.4,547.2,1094,583.6,5120,4910,1.84,-1.3],
    [1091.2,582,1080.2,673,4910,4360,4.35,-1.6],
    [1096,583,1082.4,646,4912,4512,1.27,-1.6]
  ];
  for(const [x,y,X,Y,z,Z,width,arc] of chutes){
    const duration=Math.sqrt((Y-y)/97);
    for(let k=0;k<(compact?3:5);k++){
      const seed=rng()*31,off=k===0?0:(k%2?1:-1)*(.37+.27*k);
      const span=width*(k===0?.81:.16+.19*rng());
      mesh.patch(compact?5:8,compact?14:25,27,0xffffff,0,(s,h)=>{
        const fall=h*(.13+.87*h),a=s*TAU;
        const center=x+(X-x)*h+arc*sin(PI*h)+off*width*(.87+.35*h);
        const r=span*(1-.33*sin(PI*h)+.24*fall+.087*sin(14*h+seed));
        const w=sin(a),d=cos(a),px=center+r*w+.19*sin(seed+h*13);
        const p=at(px,y+(Y-y)*fall,z+(Z-z)*fall+1.73*d*r-k*1.3);
        return [p,unit([w,-.11,d]),[seed+2.7*s,h*duration],[0,0,h]];
      });
    }
    // Individual irregular drops grow away from the rock, travel a
    // ballistic arc and shrink into the plunge pool before recycling.
    for(let j=0;j<(compact?7:19);j++){
      const r=.42+1.07*rng(),seed=rng(),phase=rng();
      const origin=at(X+width*(rng()-.5),Y-1,Z-5);
      mesh.patch(4,2,28,0xffffff,0,(s,h)=>{
        const a=s*TAU,b=h*PI,n=[sin(a)*sin(b),cos(b),cos(a)*sin(b)];
        return [add(origin,mul(n,r)),n,[seed,phase],Math.round(r*100)];
      });
    }
  }
}
function distantValley(mesh) {
  // Spherical crown, then separate receding ridges. Never sample the
  // cleared middle of the building atlas behind a moving character.
  ridge(mesh,sky,-95,2015,()=>-100,()=>660,(x,y)=>14360/sqrt(1+((x-960)/1950)**2+((y-605)/2080)**2),
    p=>{const [u,v]=shotUV(p);return [u,min(v,.591)];},35,12);
  const horizon=x=>354+98*sin(x*.0086)+14*cos(x*.052)+5*sin(x*.16);
  ridge(mesh,forest,476,1499,horizon,()=>668,
    (x,y)=>9980+610*sin(x*.015)+390*noise(x*.017,y*.012)-4.8*(y-502),
    shotUV,86,26);
  // A vegetated ridge behind the staircase. Its upper edge follows the
  // tree crowns. Deeper foliage is textured from the two flanking banks.
  ridge(mesh,forest,364,1578,x=>538+34*sin(x*.027)+27*cos(x*.019)+8*sin(x*.164),()=>823,
    (x,y)=>max(3700,5970-7.18*(y-550)+282*cos(.018*x)+85*noise(x*.01,y*.013)),
    shotUV,105,34,0xffffff);
  // The banks on either side sit considerably nearer than the waterfalls.
  for(const x of [0,1440])ridge(mesh,bark,x-45,x+538,()=>-58,()=>854,
    (x,y)=>max(2915,5010-1.6*y+370*sin(x*.026)+130*noise(x*.015,y*.008)),
    p=>{const [x,y]=toShot(p);return [x/1920,y/1080];},44,45);
}
function architecture(mesh,rng){
  // Separate jambs, toroidal archivolts, deeply recessed ribs and glazing.
  for(const [x,z,r] of [[179,3180,68],[687,3460,56],[1360,3400,53],[1805,3054,82]]) {
    const turn=x<960?1:-1;
    sweepPath(mesh,[[x-12*turn,771,z,1.27*r],[x,683,z,1.05*r],[x+8*turn,441,z+120,r],[x+10*turn,298,z+230,.95*r],[x+98*turn,218,z+290,.83*r],[x+188*turn,203,z+390,.42*r]],rib,cream,18,34,1.32,.028);
    for(let j=0;j<4;j++) {
      const d=(j-1.5)*r*.43;
      sweepPath(mesh,[[x+d,729,z-r,7],[x+d,513,z-r,5],[x+d+13*turn,332,z+22,5],[x+d+84*turn,212,z+81,5]],rib,cream,7,15);
    }
  }
  const jambs=[
    [[343,752,2490,38],[371,441,2580,35],[334,321,2680,33],[253,237,2790,37],[169,222,2840,40]],
    [[1591,746,2450,48],[1565,432,2480,39],[1592,275,2590,34],[1658,174,2680,34],[1767,109,2770,36]],
    [[416,747,2200,52],[445,508,2290,44],[405,328,2420,49],[362,150,2480,38],[444,-105,2600,50]],
    [[1492,789,2380,40],[1482,553,2490,39],[1421,390,2640,33],[1348,288,2800,30],[1244,219,2930,36]],
    [[469,710,2440,41],[488,486,2525,38],[550,363,2630,34],[620,263,2710,30],[732,189,2910,38]],
    [[704,604,3301,25],[721,370,3330,26],[780,266,3370,26],[897,223,3430,26]]
  ];
  jambs.forEach(path=>sweepPath(mesh,path,rib,cream,15,37,1.6,.02));
  const clerestory=[[386,-80,2411,43],[445,49,2748,43],[651,164,3044,45],[944,213,3197,43],[1230,176,3095,40],[1442,76,2794,39],[1521,-59,2509,43]];
  sweepPath(mesh,clerestory,rib,cream,20,67,1.46);
  for(const off of [-30,-19,24,38])sweepPath(mesh,clerestory.map(([x,y,z])=>[x,y+off,z-89,5.3]),rib,cream,8,60);
  // Leaded glass panels in the deep lateral bays.
  for(let side=0;side<2;side++){
    const a=side?[[1390,157,3133],[1410,266,3060],[1470,359,2990],[1500,473,2960],[1578,560,2810]]:
      [[417,52,3068],[424,216,3040],[477,353,2973],[507,501,2855],[486,611,2761]];
    const b=side?[[1535,94,2966],[1554,202,2871],[1690,200,2959],[1720,294,2880],[1686,429,2746]]:
      [[574,105,3345],[681,200,3260],[633,339,3110],[554,482,3071],[516,606,2950]];
    const pane=(u,v)=>{const [x,y,z]=mix(spline(a,v),spline(b,v),u);return at(x,y,z+64*sin(u*PI));};
    mesh.patch(18,32,glass,0x87b6bd,0,(s,t)=>{
      const p=pane(s,t);
      return [p,unit(cross(sub(pane(s,t+.001),p),sub(pane(s+.001,t),p)))];
    });
    for(let j=1;j<11;j++){
      const rail=Array.from({length:15},(_,i)=>pane(i/14,j/11));
      tube(mesh,rail,rail.map(()=>1.13),rib,dark,0,5);
    }
    for(let j=1;j<7;j++){
      const rail=Array.from({length:16},(_,i)=>pane(j/7,i/15));
      tube(mesh,rail,rail.map(()=>1.35),rib,dark,0,5);
    }
  }
  // Blue ceramic channels are physical lengths set into the inner edges.
  const channels=[
    [[62,703,2060,4],[76,471,2132,4.2],[91,297,2214,4],[130,177,2300,4],[204,69,2358,3.8],[313,-51,2470,3.7]],
    [[356,701,2417,2.6],[368,540,2447,2.6],[371,415,2475,2.5],[352,349,2521,2.5],[321,302,2593,2.1],[272,253,2661,1.7]],
    [[1774,767,2043,4.6],[1766,516,2086,4.3],[1761,276,2142,4.1],[1745,153,2210,4.3],[1705,54,2309,4],[1637,-55,2380,4]]
  ];
  for(const path of channels){
    sweepPath(mesh,path.map(([x,y,z,r])=>[x,y,z+55,r*6.5]),rib,cream,14,46,1.6);
    sweepPath(mesh,path,vein,0x54f5ff,8,68,.88);
  }
  // Buttress roots and gnarled foreground trunks, with independent branches.
  for(const [x,r,z] of [[0,70,1910],[414,42,2166],[1566,72,2045],[1918,54,1856]]){
    const side=x>950?1:-1;
    const tree=[[x+side*13,814,z,r*1.31],[x,694,z,r],[x+side*12,520,z+35,r*.86],[x-side*5,289,z+108,r*.76],[x+side*24,60,z+206,r*.71],[x+side*45,-96,z+310,r*.72]];
    sweepPath(mesh,tree,bark,0x553d27,18,34,1.6,.093);
    for(let j=0;j<9;j++){
      const dir=rng()>.5?1:-1;
      const root=tree.slice(0,3).map(([ox,y,d],k)=>[ox+dir*(r*.79+rng()*57)*(1-k*.5),y+((j*3)%38)-13,d-r*.87,(.7-k*.25)*r*.37+1]);
      sweepPath(mesh,root,bark,0x392c1c,7,8,1.67,.08);
    }
    for(let j=0;j<7;j++){
      const off=r*(rng()-.5)*1.75;
      sweepPath(mesh,tree.map(([ox,y,z,r],i)=>[ox+off+4*sin(j+i),y,z-1.04*r,4+rng()*6]),bark,0x302c18,6,17);
    }
  }
}


export function buildWorld(compact=false){
  const rng=random(771),vault=new Mesh(false,true),court=new Mesh(compact,true);
  // Share the actual spline samples and elliptical floor channels with the
  // light integrator. Adding or moving an emitter updates both together.
  const strips=[];
  vault.strips=court.strips=strips;
  distantValley(vault);cascades(vault,compact);
  architecture(vault,rng);
  pavedCourt(court,rng);
  brazier(court,rng);
  const growth=new Mesh();plantings(growth,rng,compact);
  return {vault:vault.freeze(),court:court.freeze(),growth:growth.freeze(),strips};
}


// A split blade grows from a single curved midrib. Neighbouring lobes have
// identical tissue and wind weights at their roots. The cut opens toward
// the rim so the viewer can see fern pinnae through the moving slits.
function splitLeaf(mesh,start,tip,width,lift,roll,phase,small){
  const [x,y,z]=start,dx=tip[0]-x,dy=tip[1]-y,dz=tip[2]-z;
  const len=hypot(dx,dy),ax=-dy/len,ay=dx/len;
  const pigment=[.062+.017*cos(phase),.176+.031*sin(phase),.047+.013*cos(1.7*phase)];
  const lobes=9;
  for(const side of [-1,1])for(let j=0;j<lobes;j++){
    const slot=k=>.19+.54*(.5+.5*sin(k*4.652+.84*side+phase));
    const base=slot(j),end=slot(j+1);
    function surface(s,v){
      const mouth=v<.5?base:end;
      const gap=max(0,(s-mouth)/(1-mouth));
      const taper=2*v-1;
      const trim=(.085*gap+.34*gap**4)*taper;
      const t=clamp((j+v-trim)/lobes);
      const arc=pow(max(.00001,sin(PI*t)),.635);
      const drift=s*arc*(.127+.046*sin(phase+4*t));
      const along=t+drift;
      const corrugation=sin(PI*v)**2;
      const lip=1+.041*sin(t*36+phase)+.12*sin(t*17+side)+.036*corrugation*s;
      const across=side*width*s*arc*(1.16-.34*t)*lip;
      const twist=roll+.44*sin(5.5*t+phase)+.17*sin(t*17.+side*phase);
      const blade=across*cos(twist);
      const height=width*(.51*s*s-.31*s+.049*s*corrugation+.079*sin(t*31+phase)*s*s);
      const rachis=width*(.022*exp(-s*34)+.011*corrugation*s)*arc;
      const fold=across*sin(twist)+height*arc-rachis;
      return [at(x+along*dx+ax*blade,y+dy*along-lift*sin(along*PI)+ay*blade,
        z+along*dz+z/focal*(fold-.19*width*sin(PI*along))),t];
    }
    mesh.patch(small?4:9,small?4:10,46,pigment,0,(s,v)=>{
      const [p,t]=surface(s,v);
      const across=sub(surface(s+.001,v)[0],surface(s-.001,v)[0]);
      const along=sub(surface(s,v+.001)[0],surface(s,v-.001)[0]);
      let n=unit(cross(across,along));
      if(n[2]>0)n=mul(n,-1);
      return [p,n,[.5+.5*side*s,(j+v)/lobes],[phase,t*t*(1.16+.58*s),t]];
    });
  }
}

// Fronds are curved ribbons with a folded midrib. The broader leaves are
// fully sculpted and shaded on both sides. Their per-vertex weights put the
// most deflection at the tip and keep roots attached to the masonry.
function plantings(mesh,rng,compact=false){
  const atlas=[[.169,.086,.96,.101],[.388,.083,.788,.009],[.598,.074,.502,.014],
    [.566,.075,.975,.504],[.785,.079,.912,.091]];
  // Close fronds have a curved rachis and staggered pairs of folded
  // pinnae. Each socket inherits the exact phase and deflection of the
  // stem. The same triangles enter the light view and the colour pass.
  function feather(point,width,length,z,phase,sway,shade){
    const dice=random(117+Math.floor(phase*73071));
    const root=t=>point(.5,t);
    const pairs=clamp(Math.round(length*.091),10,24);
    const axis=t=>unit(sub(root(t+.002),root(t-.002)));
    const across=t=>unit(cross(axis(t),[.12*sin(phase),.15*cos(phase),-1]));
    const size=width*z/focal;
    const tone=mul([.178,.285,.084],shade);
    mesh.patch(2,2*pairs,45,mul(tone,1.23),0,(u,t)=>{
      const b=(u-.5)*min(1.34,size*.19)*(1.-.78*t);
      return [add(root(t),mul(across(t),b)),unit([u-.5,-.28,-1]),[u,t],[phase,sway*t*t,t]];
    });
    for(let i=0;i<pairs;++i)for(const sign of [-1,1]){
      const t=.042+.942*(i+(.21+.016*dice())*sign)/pairs;
      const a=root(t),along=axis(t),lateral=across(t);
      const reach=size*(.91+.29*dice())*pow(max(.004,sin(.49+t*2.63)),.63)*(1.17-.31*t);
      const aim=unit(add(mul(lateral,sign),mul(along,.26+.68*t+.18*dice())));
      const span=unit(cross(aim,[0,0,-1]));
      const roll=(dice()-.49)*.61+.41*sin(phase+t*5.);
      const tint=mul(tone,(.54+.48*t)*(.92+.32*dice()));
      const half=min(reach*.26,length*z/focal*.51/pairs);
      const curl=(dice()-.5)*.44;
      const segments=length>152?5:3;
      mesh.patch(2,segments,45,tint,0,(u,v)=>{
        const k=u*2-1;
        const b=half*(.032+.93*pow(max(0,sin(PI*pow(v,.82))),.64))*(1.-.22*v);
        const p=add(add(a,mul(aim,reach*v)),mul(span,b*k));
        p[1]+=reach*v*v*.186;
        p[2]+=reach*(roll*v+curl*sin(PI*v))+.47*b*abs(k);
        const n=unit(add([0,-.16+.24*v,-1],add(mul(aim,roll+PI*curl*cos(PI*v)),mul(span,k*.69))));
        return [p,n,[u,v],[phase,sway*t*t+.147*v*v,t]];
      });
    }
  }
  function leaf(x,y,z,dx,dy,dz,width,arch,kind,shade,sway=1){
    const [cx,w,end,top]=atlas[Math.floor(rng()*5)];
    const l=Math.max(1,hypot(dx,dy)),tx=-dy/l,ty=dx/l;
    const phase=rng()*6.28,twist=(rng()-.5)*1.92;
    const close=!compact&&z<2050&&width>9;
    // Keep the folded outer leaves and fronds dense. In the background a
    // secondary fold can be narrower than a pixel even at native UHD.
    const mid=!compact&&z<2690&&width>8;
    const steps=kind===40?(close?13:mid?8:6):kind===41?(close?25:mid?12:7):4;
    const fold=kind===41?.15+rng()*.22:rng()*.46+.21;
    const tint=kind===40?[.79*shade,1.01*shade,1.07*shade]:kind===41?[.81*shade,1.21*shade,1.13*shade]:[.126*shade,.221*shade,.114*shade];
    const direction=rng()>.5?1:-1;
    if(kind===41){
      // A tighter crown and a longer taper keep near blades from
      // obscuring every younger shoot emerging behind them.
      width*=.67+.18*cos(phase*3.8);
      const age=.5+.5*sin(phase*12.36);
      tint[0]*=.82+age*.26;tint[1]*=.69+.16*age;tint[2]*=.85+.17*age;
    }
    const p0=at(x,y,z),p1=at(x+dx,y+dy,z+dz);
    const point=(u,t)=>{
      const s=2*u-1,a=sin(t*PI);
      const breadth=kind===40?width:width*(.013+pow(max(0,a),kind===41?.58:.76))*
        (1.12-.31*t)*(1.+.048*sin(32*t+phase)+.027*sin(8.*t-phase));
      const offset=s*breadth,angle=twist*(t-.33);
      const out=mix(p0,p1,t);
      out[0]+=z/focal*(offset*tx*cos(angle)+a*arch*.19);
      out[1]+=z/focal*(offset*ty*cos(angle)-a*arch);
      out[2]+=z/focal*(abs(offset)*fold*direction+offset*sin(angle)+a*width*.94
          +width*s*s*.091*sin(18*t+phase)+width*.22*a*s*s);
      if(kind===41){
        const ridge=width*(.038*sin(65*t-4*abs(s)+phase)+.028*cos(39*t+phase))*a;
        out[1]+=ridge*s;
        out[2]+=ridge*abs(s)+width*.17*a*s*s*cos(phase+6*t);
      }
      return out;
    };
    // Cull the buried shoots under the broad crowns, after consuming
    // the deterministic placement sequence for this plant.
    if(z<1300&&phase<3.53)return;
    if(!compact&&kind===40&&z<1990&&l>83&&width>6){
      feather(point,width,l,z,phase,sway,shade);
      return;
    }
    mesh.patch(kind===41?(close?8:mid?4:2):2,steps,kind,tint,0,(s,t)=>{
      const p=point(s,t),before=point(s-.001,t),after=point(s,t+.001);
      const n=unit(cross(sub(p,before),sub(after,p)));
      const st=kind===40?[cx+(s-.5)*w*2,end+(top-end)*t]:[s,t];
      if(kind===41){
        // Follow the scanned leaf's centre vein. The geometry narrows at
        // the tip so that the silhouette does not rely on a flat card.
        const curve=pow(max(.002,sin(PI*t)),.53);
        const right=phase>PI,lower=direction<0;
        st[0]=(right?.694:.238)-(right?.067:.031)*t+(s-.5)*(right?.388:.357)*curve;
        st[1]=(lower?.901:.406)-.381*t;
      }
      return [p,n,st,[phase,sway*t*t,t]];
    });
  }
  function spray(x,y,z,size,count,layer){
    for(let i=0;i<count;i++){
      const a=(rng()-.5)*3.84,dist=(.43+.68*rng())*size;
      const type=rng()<.61?40:41,bright=(.43+rng()*.71)*layer;
      const length=dist*(type===40?1:.81);
      leaf(x+rng()*16-8,y+rng()*13-7,z+rng()*29,sin(a)*length,-cos(a)*length,
        (rng()-.57)*length*.73,(type===40?.116:.227)*length*(.66+rng()*.68),length*(.05+.39*rng()),type,bright,.64+1.95*rng());
    }
  }
  // Emergent fern clumps and sword leaves frame the path into the shot.
  for(const [x,y,z,r,n] of [[-28,1090,1190,307,23],[148,1124,1164,227,23],[319,1115,1100,254,23],[481,1128,1091,178,18],
    [1925,1081,1168,317,28],[1728,1134,1156,245,21],[1573,1121,1083,254,22],[1415,1126,1135,166,13],
    [6,919,1506,211,20],[1921,938,1480,238,21],[82,844,1857,161,21],[1882,867,1902,159,22],
    [190,852,2140,111,15],[1720,841,2187,129,16],[38,705,1960,128,14],[1874,717,1832,151,16]])spray(x,y,z,r,compact?Math.ceil(n*.49):n,1.06);
  // Ground cover at the bases of the two inner piers. Their silhouettes
  // hide the transition from the high foliage to the distant lower bank.
  for(const side of [-1,1]){
    for(let j=0;j<9;j++){
      const x=960+side*(279+34*j);
      spray(x,713+rng()*54,2855+rng()*183,72+53*rng(),compact?5:11,.93);
      if(j>=5)spray(x,799+rng()*31,2504,74+54*rng(),compact?4:11,1.21);
    }
    for(let i=0;i<6;i++)spray(951+side*(446+11*i),828+rng()*6,2121+rng()*87,30+27*rng(),8,.87);
    for(let i=0;i<5;i++)spray(950+side*(570+11*i),826+rng()*6,2263,73+47*rng(),9,1.09);
    for(let i=0;i<5;i++)spray(947+side*(592+13*i),720+rng()*20,2480,90+74*rng(),11,1.);
    for(let j=0;j<6;j++)spray(941+side*(309+26*j),687+rng()*29,2990,75+42*rng(),9,.83);
  }
  for(let j=0;j<14;j++)spray(711+35*j,772+rng()*16,3240+rng()*290,34+39*rng(),compact?4:8,.71);
  // Curved pinnae overhang a single flexible rachis. The two halves of
  // each leaflet meet on a ridge. Its root shares the exact displacement
  // and wind phase of the stem, even at the most oblique inspection angle.
  if(!compact){
    const fern=random(4873);
    for(const side of [-1,1])for(const [offset,y,z,len,incline] of [
      [922,1046,1092,207,1.08],[835,1084,1039,212,.53],[647,1099,1074,226,.87],
      [913,888,1530,211,.92],[843,861,1744,124,1.39],[745,834,2074,99,.72],
      [526,835,2128,68,.35],[485,826,2142,71,-.42],[311,739,2835,112,.67],
      [399,733,2862,120,-.41],[351,734,2924,104,1.01],[556,715,2632,129,.97]
    ]){
      const x=956+side*offset,angle=incline+fern()*.41,phase=fern()*TAU;
      const reach=-side*len*sin(angle),rise=-len*cos(angle),sag=.24*len;
      const locus=t=>at(x+t*reach,y+t*rise-sag*sin(t*PI),z-.14*len*sin(2*t));
      const strength=1.31+fern()*1.16;
      const bind=t=>[phase,t*t*strength,t];
      const axis=t=>unit(sub(locus(t+.003),locus(t-.003)));
      const crosswind=t=>unit(cross(axis(t),[0,.17,-1]));
      mesh.patch(2,22,45,0x5e712b,0,(s,t)=>[
        add(locus(t),mul(crosswind(t),(s-.5)*len*.012*(1.-.8*t))),
        unit([.25*s-.11,-.49,-.83]),[s,t],bind(t)
      ]);
      const pairs=len>160?19:14;
      for(let j=0;j<pairs;j++)for(const sign of [-1,1]){
        const t=.065+.914*(j+(sign===1?.29:0))/pairs;
        const anchor=locus(t),along=axis(t),edge=crosswind(t);
        const fade=pow(sin(.29+t*2.84),.68)*(1.-.51*t);
        const length=len*(.127+.051*fern())*fade*z/focal,curl=(fern()-.56)*.49;
        const offset=unit(add(mul(edge,sign),mul(along,.37+.59*t)));
        const width=unit(cross(offset,[0,0,-1]));
        const pigmentation=(.68+.43*fern())*(.61+.39*t);
        const tint=mul([.194,.334,.079],pigmentation);
        mesh.patch(2,4,45,tint,0,(u,v)=>{
          const k=2*u-1,breadth=length*(.012+.165*pow(sin(PI*v),.66))*(1.-.33*v);
          const p=add(add(anchor,mul(offset,v*length)),mul(width,k*breadth));
          p[1]+=v*v*length*.22;
          p[2]+=length*(curl*v-.101*sin(v*PI))+.52*abs(k)*breadth;
          const n=unit(add([0,-.21+v*.19,-1],add(mul(offset,curl-.32*cos(v*PI)),mul(width,k*.59))));
          return [p,n,[u,v],[phase,strength*t*t+.37*v*v,t]];
        });
      }
    }
  }
  // Moss fringes, short ivy runners and sprouts on the weather side of each seat.
  for(const side of [-1,1])for(let j=0;j<18;j++){
    const x=953+side*(421+91*rng()),z=2014+34*rng(),y=832+8*rng();
    const l=11+53*rng();
    for(let k=0;k<l;k+=7){
      const dx=sin(x*.18+k*.118)*7;
      leaf(x+dx,y+k,z+k*.32,cos(k)*7,10,-2,2.5+3.1*rng(),.84,42,.48+rng(),.31*k/l);
    }
    if(j%3===0)spray(x,y,z,16+14*rng(),5,1.41);
  }
  // Moss grows in irregular colonies on the actual coping stones. Curl
  // the longest shoots down their front bevel, leaving the joints exposed.
  // A dedicated seed keeps this LOD from changing other plants' wind.
  if(!compact){
    const tuft=random(8835);
    for(const side of [-1,1])for(let j=0;j<62;j++){
      const x=side*(399+104*tuft()),z=2075+tuft()*20,y=160+tuft()*4;
      const length=3+tuft()**2*19,phase=tuft()*TAU;
      const tint=mul([.162,.228,.049],.66+tuft()*.96);
      for(let blade=0;blade<4;blade++){
        const offset=tuft()*7-3.5,lean=tuft()*5-2.5,drop=blade===0;
        const height=length*(.28+.67*tuft()),b=.42+1.52*tuft();
        mesh.patch(2,3,45,tint,0,(s,t)=>{
          const across=(s-.5)*b*(1.-.74*t);
          const p=[x+offset+lean*t+across,y-(drop?4:height)*sin(t*1.69)+
            (drop?height*1.43:0)*t*t,z-6*t-abs(across)*.41-(drop?6*t:0)];
          return [p,unit([s-.5,-.73+.64*t,-.82]),[s,t],[phase,.18*t*t,t]];
        });
      }
    }
  }
  // Tiny rosettes with cupped ivory petals and ochre anthers grow between
  // the ferns. Rounded leaflets and scapes break up the masonry edge.
  const flora=random(8271);
  for(const side of [-1,1]){
    for(let j=0;j<(compact?11:31);j++){
      const x=954+side*(459+flora()*310),z=1985+flora()*450,y=782+flora()*53;
      const h=8+flora()*62,dx=side*(flora()-.5)*30;
      leaf(x,y,z,dx,-h,0,.67,h*.12,42,1.4,.37);
      for(let i=0;i<4;i++){
        const d=i%2?-1:1;
        leaf(x+dx*i*.2,y-i*h*.19,z-1,d*(6+12*flora()),-5-flora()*8,-1,3+3*flora(),3,42,1.23,.5);
      }
      if(j%3!==0)continue;
      for(let i=0;i<6;i++){
        const a=i*TAU/6+.43*j;
        const k=i===5?44:43,r=k===44?1.57:3.1+flora()*3.4;
        const p=at(x+dx,y-h,z-(k===44?2:0));
        mesh.patch(3,4,k,k===44?0xffba49:0xeaddb4,0,(u,v)=>{
          const b=(u-.5)*r*.78*sin(PI*v),l=r*v;
          return [add(p,[l*cos(a)-b*sin(a),l*sin(a)*.8+b*cos(a),-r*.39*sin(v*PI)+abs(b)*.32]),
            unit([cos(a)*.36,sin(a)*.55-.24,-.65]),[u,v],[x,.25,1]];
        });
      }
    }
  }
  // A few large perforated leaves interrupt the finer ferns at the lens.
  for(const [start,tip,w,bow,roll,phase] of [
    [[-59,987,959],[367,1147,1015],111,96,-.55,1.71],
    [[-24,913,1270],[210,960,1310],60,86,.19,4.48],
    [[1972,921,930],[1569,1147,1008],139,62,.64,.32],
    [[1954,824,1230],[1669,976,1226],65,34,-.14,4.92],
  ])splitLeaf(mesh,start,tip,w,bow,roll,phase,compact);
  // Hanging ivy with varying length, catenary and side shoots.
  for(const [x,y,len] of [[453,49,117],[530,113,126],[637,183,116],[718,229,68],[789,229,103],[864,235,124],
    [918,240,71],[974,242,138],[1013,235,96],[1089,229,146],[1143,211,116],[1212,192,191],[1298,172,119],
    [1398,126,147],[1490,20,98],[341,73,107],[1617,28,176]]){
    const z=2730+rng()*176;
    let ox=x,oy=y;
    for(let j=0;j<len;j+=9){
      const u=j/len,dir=j%18?1:-1;
      const dx=sin(j*.052+x)*1.7+cos(.093*j)*.72;
      leaf(ox,oy,z,dx,12,1,.92,0,42,.61,u*1.8);
      if(!compact||j%18===0)leaf(ox,oy,z-2,dir*(4+8*rng()),9+10*rng(),-3,2.3+2.4*rng(),2.4,42,.43+rng()*.66,u*1.6);
      ox+=dx;oy+=9;
    }
  }
}

// Feet remain planted. Project the underside of each actual sole into a
// two-unit grid once. This retains the toe direction, including the feet
// on the higher step, without a per-pixel loop over twelve limbs.
export function contactField(actors){
  const w=448,h=304,grid=new Uint8Array(w*h);
  const sole=new Float32Array(256),pelvis=new Uint8Array(256),seats=new Uint8Array(w*h);
  for(const actor of actors.cast){
    pelvis[actor.root]=pelvis[actor.spine]=1;
    for(const leg of actor.legs){sole[leg.foot]=leg.landing;pelvis[leg.upper]=1}
  }
  const v=actors.model.vertices;
  for(let i=0;i<v.length;i+=15){
    const id=v[i+11],upper=pelvis[id];
    const plane=upper?169:sole[id];
    if(!plane)continue;
    const gap=max(0,plane-v[i+1]),target=upper?seats:grid;
    if(gap>(upper?27:12))continue;
    const x=(v[i]+w)*.5-.5,y=(v[i+2]-(upper?2440:2280)+h)*.5-.5;
    const strength=254/(1+gap*(upper?.057:.104));
    const diameter=1/((upper?11.2:6.75)+gap*.23),pad=upper?20:13;
    for(let j=max(0,Math.floor(y-pad));j<=min(h-1,y+pad);j++){
      const yy=((j-y)*diameter)**2;
      for(let k=max(0,Math.floor(x-pad));k<=min(w-1,x+pad);k++){
        const u=1+yy+((k-x)*diameter)**2;
        const index=j*w+k;
        target[index]=max(target[index],Math.round(strength/(u*u)));
      }
    }
  }
  // Two layers of one texture keep the foot and seat projections separate.
  const paired=new Uint8Array(2*w*h);
  for(let i=0;i<w*h;i++){paired[i*2]=grid[i];paired[i*2+1]=seats[i]}
  return {w,h,grid,seats,paired};
}

// Integrate the blue channels on a uniform world-space grid once. RGB
// is the signed first angular moment, A the total incident energy. Adding
// vectors before packing preserves cancellation between opposed strips.
// Trilinear sampling follows the animated vertices, without light lists
// or another per-fragment shadow pass.
export function stripRadiance(paths,compact=false){
  const w=compact?32:64,h=w/2,step=2304/w;
  const grid=new Float32Array(w*w*h*4);
  for(const {points,power,reach} of paths){
    const inv=1/(reach*reach);
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];
      const weight=power*12*hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
      const x=(a[0]+b[0])*.5+1152-step*.5;
      const y=(a[1]+b[1])*.5+792-step*.5;
      const z=(a[2]+b[2])*.5-864-step*.5;
      const left=max(0,Math.ceil((x-reach)/step)),top=max(0,Math.ceil((y-reach)/step));
      const right=min(w-1,(x+reach)/step),bottom=min(h-1,(y+reach)/step);
      const far=min(w-1,(z+reach)/step);
      for(let k=max(0,Math.ceil((z-reach)/step));k<=far;k++){
        const dz=z-step*k;
        for(let j=top;j<=bottom;j++){
          const dy=y-step*j,yz=dy*dy+dz*dz;
          if(yz>=reach*reach)continue;
          let o=((k*h+j)*w+left)*4;
          for(let u=left;u<=right;u++,o+=4){
            const dx=x-step*u,r2=dx*dx+yz;
            const falloff=1-r2*inv;
            if(falloff<=0)continue;
            const value=weight*falloff*falloff/(r2+1024);
            const vector=value/Math.sqrt(49+r2);
            grid[o]+=vector*dx;grid[o+1]+=vector*dy;grid[o+2]+=vector*dz;
            grid[o+3]+=value;
          }
        }
      }
    }
  }
  const data=new Uint8Array(grid.length);
  for(let i=0;i<grid.length;i+=4){
    const strength=grid[i+3],scale=127/(1+strength);
    for(let j=0;j<3;j++)data[i+j]=128+Math.round(grid[i+j]*scale);
    data[i+3]=Math.round(255*strength/(1+strength));
  }
  return {data,w,h};
}

// Reflection of the open lantern roof in the leaf cuticle. Store linear
// radiance divided by a fixed exposure. The filtering hardware then averages
// energy across the bright window bars before the display transform.
export function glasshouseFace(face,size){
  const pixels=new Uint8Array(size*size*4);
  for(let j=0,k=0;j<size;j++)for(let i=0;i<size;i++,k+=4){
    const u=(2*i+1)/size-1,v=(2*j+1)/size-1;
    // Inverse of the WebGL cube face transform. World Y points down.
    const a=face===0?1:face===1?-1:face===5?-u:u;
    const b=face===2?1:face===3?-1:-v;
    const c=face===0?-u:face===1?u:face===2?v:face===3?-v:face===4?1:-1;
    const d=1/Math.sqrt(1+u*u+v*v),x=a*d,y=-b*d,z=c*d;
    const up=max(0,y);
    const arch=y-.43+.27*z-.26*x*x,bar=.035*sin(21*x+12*z);
    const clear=exp(-19*arch*arch);
    const rib=arch+bar;
    // Glazed ribs, the open ring and gaps between high branches. All terms
    // use the 3D direction so window frames stay continuous across cube faces.
    const slot=.57+.43*cos(43*x-21*z);
    const hole=clamp(.4+.33*sin(13*x+6*z)+.37*cos(23*z-9*y)+.22*sin(34*x*y-8*z),0,1);
    const pane=clear*slot*hole;
    const glint=exp(-1100*rib*rib)*(.24+.76*hole)*slot;
    const oculus=exp(-28*(1-y))*(.25+.75*hole);
    const pale=1.65*pane+6.1*glint+3.9*oculus;
    const sky=.037+up*(.39+.61*hole)+.17*clear;
    const dusk=max(0,z*.48+y*.24+.45);
    const gold=exp(-560*(y-.19+.21*z)**2)*dusk*(.44+3.86*slot)*(.5+.5*hole);
    pixels[k]=min(255,Math.round(32*(.72*pale+.24*sky+gold)));
    pixels[k+1]=min(255,Math.round(32*(.89*pale+.43*sky+.67*gold)));
    pixels[k+2]=min(255,Math.round(32*(pale+.71*sky+.24*gold)));
    pixels[k+3]=255;
  }
  return pixels;
}
