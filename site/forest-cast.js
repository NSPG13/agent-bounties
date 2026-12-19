// Six seated performers. The first two coordinates are anatomical landmarks
// in a 1960 x 700 tailoring atlas. The third is the depth of the joint.
// Surfaces are volumetric, with their UVs fixed at bind time.
import {Mesh,Skeleton,castPoint as P,castUV,add,sub,mul,mix,unit,cross,weight,random,clamp,band,sphere,tube,torus,focal} from "./forest-model.js";
import {buildWorld} from "./forest-world.js";
const {sin,cos,PI,abs,hypot,max,min,exp}=Math, TAU=PI*2;
const cloth=0,skin=1,hair=2,shell=3,metal=4,leather=5,trim=6,joint=7,eye=8,chrome=9,iris=10,thread=11,amber=12,titanium=13,gasket=14,strand=15,glass=16;
const linen=0x937454,olive=0x4b4926,flesh=0xb87950,dark=0x25160f,bone=0xd7b685,coal=0x1d2021,brass=0xb37b42;
const shape=(x,e)=>Math.sign(x)*abs(x)**e;
const bump=x=>exp(-x*x);
const S=z=>.5*z/focal;
function profile(mesh,rows,kind,col,sk,count=22,exponent=1,folds=0,sculpt) {
  // Cross section = y, left, right, centre depth, half thickness.
  const start=mesh.patch(count,rows.length-1,kind,col,0,(s,t,i,j)=>{
    const [y,l,r,z,depth]=rows[j],a=s*TAU,rx=(r-l)*.5;
    const c=cos(a),u=sin(a),groove=1+folds*(sin(a*7+t*4)*.7+sin(a*13-t*6)*.35+cos(a*4+t*9)*.55);
    const x=(l+r)*.5+shape(u,exponent)*rx*groove;
    const back=-shape(c,exponent)*depth*groove;
    const lo=rows[max(0,j-1)],hi=rows[min(j+1,rows.length-1)];
    const slope=((hi[2]-hi[1])-(lo[2]-lo[1]))*.5/max(.01,hi[0]-lo[0]);
    const n=unit([shape(u,2-exponent),-slope*min(1,abs(u)+.42),-shape(c,2-exponent)*rx/max(1,depth)]);
    let bind=typeof sk==="function"?sk(y,x,j):sk,d=z+back*S(z);
    if(sculpt)[d,bind]=sculpt(x,y,d,n,c,bind,j);
    return [P([x,y,d]),n,[x/1960,y/700],bind];
  });
  if(!sculpt&&!folds)return;
  // Recompute a smooth normal from the displaced rows. The continuation at
  // each ring seam matters on the cheeks, eye sockets and under the chin.
  const stride=(mesh.v.length/15-start)/rows.length;
  const point=(i,j)=>{
    const k=15*(start+stride*clamp(j,0,rows.length-1)+(i+stride-1)%(stride-1));
    return mesh.v.slice(k,k+3);
  };
  for(let j=0;j<rows.length;j++)for(let i=0;i<stride;i++){
    const around=sub(point(i+1,j),point(i-1,j));
    const down=sub(point(i,j+1),point(i,j-1));
    const k=15*(start+stride*j+i)+3;
    const n=unit(mix(mesh.v.slice(k,k+3),unit(cross(down,around)),sculpt?.89:.55));
    for(let axis=0;axis<3;axis++)mesh.v[k+axis]=n[axis];
  }
}
function oval(mesh,b,k,c,pt,r,n=16,m=10){sphere(mesh,P(pt),mul(r,S(pt[2])),k,c,b,n,m,castUV)}
function sweep(mesh,b,k,c,points,radii,segments=14,flat=1,flute=0) {
  tube(mesh,points.map(P),radii.map((r,i)=>r*S(points[i][2])),k,c,b,segments,castUV,flat,flute);
}
function pin(mesh,b,k,c,a,d,r1,r2=r1,n=12) {
  band(mesh,P(a),P(d),r1*S(a[2]),r2*S(d[2]),k,c,b,n,castUV);
}
function ring(mesh,b,k,c,a,normal,r,w,n=24) {
  torus(mesh,P(a),normal,r*S(a[2]),w*S(a[2]),k,c,b,n,6,castUV);
}
function socket(rig,name,parent,origin){return rig.joint(name,parent,P(origin))}
const people=[
  {name:"Elias",head:[747,182,2584],chest:[724,317,2634],waist:[732,393,2645],
    eyes:[[766,164,2557],[781,167,2565]],jaw:[751,186,2575],
    arms:[[[664,245,2616],[651,323,2537],[725,345,2452]],[[787,243,2650],[811,323,2570],[873,307,2501]]],
    legs:[[[692,390,2624],[683,385,2418],[697,493,2443],[729,522,2433]],[[768,391,2638],[846,376,2477],[838,482,2489],[817,514,2478]]]},
  {name:"Mira",head:[1254,213,2555],chest:[1257,306,2618],waist:[1263,396,2620],
    eyes:[[1219,188,2538],[1233,191,2529]],jaw:[1241,208,2546],
    arms:[[[1207,263,2652],[1164,335,2553],[1156,358,2446]],[[1315,262,2600],[1300,357,2511],[1220,356,2420]]],
    legs:[[[1233,394,2650],[1144,394,2477],[1146,489,2471],[1112,521,2458]],[[1297,394,2614],[1246,402,2406],[1187,496,2399],[1156,525,2388]]]}
];
// Mechanical hands share one bending actuator per finger. Human hands add
// separate distal controls. Shoulder, forearm and wrist are separate links.
function bodyRig(rig,c,index,robot) {
  const make=(part,parent,pt)=>socket(rig,c.name+"."+part,parent,pt);
  const root=make("pelvis",0,c.waist),spine=make("spine",root,c.waist);
  const chest=make("chest",spine,c.chest),neck=make("neck",chest,c.head);
  const head=make("head",neck,c.head);
  const jaw=robot?head:make("jaw",head,c.jaw);
  const lids=robot?[]:c.eyes.map((eye,i)=>make("eyelid."+i,head,eye));
  const hairBone=robot?head:make("hair",head,c.head);
  const arms=c.arms.map(([a,e,w],j)=>{
    const clavicle=make("clavicle."+j,chest,a),upper=make("upperArm."+j,clavicle,a);
    const fore=make("forearm."+j,upper,e),hand=make("hand."+j,fore,w);
    return {a,e,w,clavicle,upper,fore,hand,fingers:[]};
  });
  const legs=c.legs.map(([hip,knee,ankle,toe],j)=>{
    const upper=make("thigh."+j,root,hip),lower=make("shin."+j,upper,knee),foot=make("foot."+j,lower,ankle);
    return {hip,knee,ankle,toe,upper,lower,foot};
  });
  return {...c,root,spine,chest,neck,head,jaw,lids,hairBone,arms,legs,robot,index,position:c.head};
}
function humanHead(mesh,h,female) {
  const b=h.head,top=h.hairBone;
  const rows=female?[
    [148,1244,1250,2554,3],[151,1233,1267,2554,18],[159,1224,1276,2554,29],
    [169,1219,1282,2554,36],[181,1217,1283,2554,39],[188,1216,1280,2554,40],
    [192,1215,1278,2554,40],[196,1213,1276,2554,40],[202,1211,1274,2554,37],
    [207,1214,1270,2554,35],[211,1214,1267,2553,33],[215,1215,1264,2553,29],
    [219,1216,1258,2553,25],[225,1218,1249,2553,18],[230,1220,1235,2553,9],[231,1225,1227,2553,.2]
  ]:[
    [111,747,749,2584,.2],[116,730,771,2584,23],[128,719,783,2584,35],
    [138,713,786,2584,41],[147,712,786,2584,43],[155,712,787,2584,42],
    [159,713,787.2,2584,42],[162,715,786.1,2584,42],[165,716,783.9,2584,41],[168,717,782.4,2584,40],
    [174,719,782.1,2584,40],[179,721,783,2583,39],[182,722,782.1,2583,38],[184,724,780.2,2583,37],[186,725,777.7,2583,36],
    [191,728,777.7,2582,33],[194,731,777.1,2582,31],[196,735,776.4,2582,29],[201,741,773.5,2582,22],
    [207,750,771.7,2582,14],[211,757,767,2582,6],[212,760,761,2582,.4]
  ];
  // Round the silhouette through the brow, nose, mouth and chin. Use
  // monotone tangents to keep the profile inside its own texture island.
  const arc=(a,b)=>a*b>0?2*a*b/(a+b):0;
  const sections=[];
  for(let i=1;i<rows.length;i++){
    const lo=rows[i-1],hi=rows[i],prev=rows[i-2]||lo,next=rows[i+1]||hi;
    const span=hi[0]-lo[0],steps=mesh.compact?1+(span>3):Math.min(4,Math.ceil(span/1.95));
    sections.push(lo);
    for(let j=1;j<steps;j++){
      const t=j/steps,u=1-t;
      sections.push(lo.map((x,k)=>{
        const slope=(hi[k]-x)/span;
        const m0=prev===lo?slope:arc((x-prev[k])/(lo[0]-prev[0]),slope);
        const m1=next===hi?slope:arc(slope,(next[k]-hi[k])/(next[0]-hi[0]));
        return x+(hi[k]-x)*t*t*(3-2*t)+t*u*span*(u*m0-t*m1);
      }));
    }
  }
  sections.push(rows.at(-1));
  const nose=female?1216:776, tip=female?202:181, brow=female?183:155;
  profile(mesh,sections,skin,flesh,b,72,.96,0,(x,y,z,n,c,bind)=>{
    if(c<=0)return[z,bind];
    const socketX=h.eyes.map(e=>bump((e[0]-x)/7.1));
    const orbital=socketX[0]+socketX[1];
    const bridge=bump((nose-x)/5.8)*(11*bump((y-tip)/6)+5*bump((y-tip+10)/12));
    const hollows=4*orbital*bump((y-brow-8)/5), ridge=4*orbital*bump((y-brow)/4);
    const cheeks=3.7*bump((y-tip+4)/8)*bump((x-nose+(female?-15:14))/12);
    const mouth=(4.1*bump((y-tip-10)/4.4)-2.6*bump((y-tip-11.2)/1.05))*bump((x-nose+(female?-7:8))/11);
    z+=(hollows-bridge-ridge-cheeks-mouth)*S(z)*min(1,c*2);
    const lid=socketX[1]>socketX[0]?1:0;
    const e=h.eyes[lid];
    if(y>=e[1]-6&&y<e[1]+3)bind=weight(b,h.lids[lid],clamp(orbital*1.4)*bump((y-e[1]+2)/4));
    else if(y>=tip+9)bind=weight(b,h.jaw,clamp((y-tip-8)/12));
    return [z,bind];
  });
  const ear=female?[1272,202,2534]:[722,164,2562];
  oval(mesh,b,skin,flesh,ear,[8.3,13.4,5.6],14,9);
  if(female){
    oval(mesh,top,hair,dark,[1275,184,2571],[37,45,46],24,16);
    oval(mesh,top,hair,dark,[1291,152,2583],[22,21,23],20,14);
    oval(mesh,top,hair,dark,[1290,211,2569],[22,26,30]);
    sweep(mesh,top,hair,dark,[[1214,196,2551],[1217,182,2546],[1221,166,2545],[1241,149,2549],[1268,151,2551],[1297,176,2556]],
      [.18,1.4,3.5,8.7,13,5],16);
    sweep(mesh,top,hair,dark,[[1235,147,2541],[1254,158,2536],[1260,182,2534],[1269,219,2527],[1278,236,2527]],[5,12,8,4,.2]);
    ring(mesh,b,trim,brass,[1273,214,2527],[0,0,-1],2.8,.64,12);
  } else {
    profile(mesh,[[100,746,750,2586,2],[105,729,766,2586,22],[111,717,787,2586,36],
      [122,710,798,2587,45],[132,707,799,2587,47],[140,705,792,2587,48],
      [144,705,751,2586,46],[154,706,738,2587,34],[166,709,724,2592,25],[180,713,722,2594,18],[185,717,718,2594,.4]],hair,dark,top,34,1,.041);
  }
  // Wisps and individual locks catch the edge light outside the main hair mass.
  if(!mesh.compact){
    const fly=random(female?833:463);
    const curve=(anchors,width,count)=>{
      for(let j=0;j<count;j++){
        const offset=(fly()-.5)*width,depth=fly()*7,phase=fly()*6.28;
        const ps=anchors.map(([x,y,z],i)=>[x+offset*.68+sin(phase+1.3*i)*2,
          y+offset+sin(i*1.82+phase)*1.6,z+depth]);
        const w=.11+fly()*.19;
        // Corner cutting keeps subpixel flyaways from reading as wire.
        const curve=[ps[0]];
        for(let i=1;i<ps.length;i++)curve.push(mix(ps[i-1],ps[i],.23),mix(ps[i-1],ps[i],.77));
        curve.push(ps.at(-1));
        sweep(mesh,top,strand,fly()<.18?0x59331f:0x291711,curve,
          curve.map((_,i)=>w*(1-i/(curve.length-.77))),4);
      }
    };
    if(female){
      curve([[1255,141,2531],[1236,146,2530],[1219,157,2531],[1212,174,2534],[1216,190,2534],[1209,205,2535],[1214,212,2536]],6,7);
      curve([[1248,144,2521],[1269,161,2520],[1267,180,2522],[1271,197,2524],[1278,211,2528],[1276,226,2531],[1270,237,2535]],5,11);
      curve([[1270,149,2558],[1287,134,2556],[1305,139,2561],[1314,151,2564],[1309,163,2566],[1297,170,2566]],5,9);
    }else{
      for(let j=0;j<8;j++){
        const x=709+j*9.6,y=115+abs(j-4)*2.8;
        curve([[x-1,y+12,2563],[x-4,y+1,2560],[x,y-7,2561],[x+11,y-10,2563],[x+17,y-3,2564],[x+15,y+4,2560]],8,6);
      }
    }
  }
  const rnd=random(female?1063:247);
  for(let j=0;j<42;j++){
    const f=rnd(),z=(female?2535:2554)+rnd()*19;
    const x=female?1238+f*51:712+f*82, y=female?148+f*12:109+abs(f-.48)*22+rnd()*7;
    const dir=female?1:f<.33?-1:1;
    const dy=(female?17:9)+rnd()*10;
    const curl=(rnd()-.5)*9;
    sweep(mesh,top,hair,dark,[[x-5*dir,y+6,z+7],[x,y-3,z],[x+5*dir,y,z-2],
      [x+6*dir+curl,y+dy*.54,z-3],[x+2*dir+curl,y+dy,z-2]],[.1,1.53,2.33,1.64,.08],5);
  }
}
// Fit each setting to the actual folded shirt. A point on the cloth and
// all of its raised metalwork inherit the same two spine weights. The
// lower edge can then follow a breath without drifting over the weave.
function dressPendant(mesh,h,female,first,end){
  const v=mesh.v,index=mesh.i,clothFaces=[];
  const origin=female?[2426,367]:[1490,310];
  // Work in texels on the 4044 x 1254 reference atlas, even for compact.
  const tex=i=>[(v[i+6]*1960-560)*1536/840+1254-origin[0],(v[i+7]*700-42)*1024/560-origin[1]];
  for(let i=first;i<end;i+=3){
    const ids=[index[i]*15,index[i+1]*15,index[i+2]*15];
    const [a,b,c]=ids.map(tex);
    if(min(a[0],b[0],c[0])>125||max(a[0],b[0],c[0])<48||
       min(a[1],b[1],c[1])>186||max(a[1],b[1],c[1])<43)continue;
    const bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1],det=bx*cy-by*cx;
    if(abs(det)>.001)clothFaces.push({ids,a,bx,by,cx,cy,det});
  }
  function drape(x,y){
    let z=Infinity,p,bind;
    for(const {ids:[a,b,c],a:[u,w],bx,by,cx,cy,det} of clothFaces){
      const f=((x-u)*cy-(y-w)*cx)/det,g=(bx*(y-w)-by*(x-u))/det,e=1-f-g;
      if(min(e,f,g)<-1e-5)continue;
      const at=k=>v[a+k]*e+v[b+k]*f+v[c+k]*g;
      if(at(2)>=z)continue;
      z=at(2);p=[at(0),at(1),z];bind=weight(h.spine,h.chest,at(13));
    }
    if(!p)throw Error("Necklace left the shirt panel");
    return {p,bind,uv:[(560+(x+origin[0]-1254)*840/1536)/1960,(42+(y+origin[1])*560/1024)/700]};
  }
  const small=mesh.compact;
  // Rounded triangular amber for Mira and a circular bronze seal for Elias.
  // The rolled lip, blackened seat and domed inset share a single outline.
  const centre=female?[94.2,129.25]:[85,156.4];
  const outline=(s,r)=>{
    const a=s*TAU,x=sin(a),y=-cos(a);
    return female?[centre[0]+r*(14.15*x*(1+.43*y)+.85*y),centre[1]+r*20.8*y]:
      [centre[0]+r*19.84*x,centre[1]+r*20.65*y];
  };
  function surface(s,r,lift){
    const [x,y]=outline(s,r);
    const {p,bind,uv}=drape(x,y);
    return [add(p,[0,0,-lift]),bind,uv];
  }
  function turn(k,col,rows){
    mesh.patch(small?24:54,rows.length-1,k,col,h.chest,(s,t,i,j)=>{
      const [radius,depth]=rows[j];
      const [p,bind,uv]=surface(s,radius,depth);
      const tangent=sub(surface(s+.002,radius,depth)[0],surface(s-.002,radius,depth)[0]);
      const a=surface(s,...rows[max(0,j-1)])[0],b=surface(s,...rows[min(rows.length-1,j+1)])[0];
      const n=unit(cross(sub(b,a),tangent));
      if(k!==trim)return [p,n,uv,bind];
      // Stamp the outer rim at even intervals in the metal, independent of
      // the image. Warm worn crests alternate with dark oxidized grooves.
      const stamp=j===1&&depth>1.7&&!small?.5+.5*cos(s*TAU*18):0;
      const wear=.78+.10*cos(s*TAU*7.0)+.08*sin(s*TAU*13.0);
      const bronze=[(col>>16)/255,(col>>8&255)/255,(col&255)/255];
      p[2]+=.13*stamp;
      const tint=bronze.map((v,i)=>v*(wear-.46*stamp+(i===2?.09:0)));
      return [p,n,uv,bind,tint];
    });
  }
  turn(joint,0x53331b,[[.97,-.18],[1.032,.31],[1.008,1.34]]);
  turn(trim,0xd99144,[[1.008,1.34],[.97,1.74],[.928,1.86],[.87,1.61]]);
  turn(gasket,0x392011,[[.87,1.61],[.849,1.4],[.806,1.45]]);
  if(!small)turn(trim,0xebb465,[[.806,1.45],[.783,1.63],[.763,1.49]]);
  turn(metal,0xaa5b21,[[small?.806:.763,small?1.45:1.49],[.68,1.77],[.44,2.06],[.19,2.23],[.001,2.26]]);
  // An oval bail passes through the leather at the lower end of the cord.
  const o=female?[94.9,104.6]:[85.6,134.35];
  const hook=drape(...o);
  const anchor=add(hook.p,[0,0,-1.18]);
  torus(mesh,anchor,[0,0,-1],female?1.32:1.16,.33,trim,0xd99850,hook.bind,16,5,castUV);
  const lines=female?[
    [[79,52],[81,69],[87.4,81],[92.7,94],[94.9,101.6]],
    [[120.5,50],[113,63],[106,80],[100.7,93],[94.9,101.6]]
  ]:[
    [[60,54],[66.5,78],[73,99],[79.5,118],[86,131.6]],
    [[117,53],[110,78],[102,99],[96,117],[86,131.6]]
  ];
  for(const line of lines){
    const nodes=line.map(q=>drape(...q));
    const path=nodes.map(({p})=>add(p,[0,0,-.49]));
    tube(mesh,path,nodes.map((_,i)=>(female?.35:.61)+i*.023),leather,dark,h.chest,7,castUV);
  }
}

function dressedBody(mesh,h,female){
  const b=h.spine,c=h.chest;
  const body=female?[
    [218,1252,1274,2611,14],[230,1215,1315,2615,39],[243,1193,1334,2614,55],
    [267,1194,1340,2611,68],[293,1197,1340,2604,74],[315,1205,1341,2606,65],
    [341,1206,1346,2615,61],[357,1208,1342,2620,65],[367,1209,1338,2624,68],
    [380,1214,1331,2625,62],[393,1224,1311,2625,37],[397,1263,1265,2625,.2]
  ]:[
    [191,716,721,2631,4],[199,684,748,2634,27],[208,654,780,2634,47],
    [225,640,801,2633,63],[247,636,803,2631,66],[276,631,798,2631,70],
    [317,628,789,2638,64],[340,627,783,2644,62],[354,627,782,2651,67],
    [360,631,783,2652,69],[369,634,769,2650,59],[378,651,760,2651,42],[384,718,723,2651,.2]
  ];
  const shirtStart=mesh.i.length;
  profile(mesh,body,cloth,olive,y=>weight(b,c,clamp((345-y)/67)),32,.88,.024);
  const shirtEnd=mesh.i.length;
  // Separate seat and waistband prevent the shirt texture from following the
  // legs across the lap. Give the under-fold a darker contact response.
  const lap=female?[1261,396,2612]:[724,389,2620];
  oval(mesh,h.root,canvasCloth,0x3f3227,lap,[female?77:80,32,64],28,14);
  const neck=female?[[1263,260,2602],[1252,223,2572],[1246,193,2558]]:[[725,240,2632],[728,220,2619],[731,205,2609],[736,185,2601],[741,165,2594]];
  sweep(mesh,(t)=>weight(c,h.neck,t),skin,flesh,neck,female?[29,24,24]:[27,24.6,22.7,22.6,23.4],26);
  const lapels=female?[[[1219,230,2595],[1218,261,2577],[1222,301,2560],[1228,348,2577]],[[1311,232,2589],[1293,266,2580],[1280,303,2560],[1274,340,2574]]]:
    [[[682,197,2615],[697,238,2597],[706,293,2590],[700,352,2603]],[[770,201,2611],[775,246,2592],[766,295,2591],[761,340,2605]]];
  for(const line of lapels)sweep(mesh,c,cloth,olive,line,[6,8,8,3],12,.6,.09);
  dressPendant(mesh,h,female,shirtStart,shirtEnd);
  if(!mesh.compact){
    for(const line of lapels){
      const edging=line.map(([x,y,z])=>[x+2.3,y,z-3.1]);
      sweep(mesh,c,strand,female?0x76633d:0x524328,edging,[.65,.97,.85,.57],5);
    }
  }
  humanHead(mesh,h,female);
}


// Centre lines in the 1344 x 330 arm region of the tailoring atlas.
// The 6th and 7th rings straddle the bracelet. There is no leather or
// painted watch on exposed skin even when the wrist is fully extended.
const armIslands=[
  [[114,98],[133,101],[151,111],[171,117],[193,121],[207,123],[218,125],[225,127],[235,134],[246,142],[255,151],[262,157],[267,162],[269,166]],
  [[407,91],[420,87],[432,80],[447,72],[458,67],[464,62],[495,52],[504,48],[514,44],[525,42],[536,38],[544,37],[550,36],[554,35]],
  [[1005,110],[1004,114],[1002,119],[1001,124],[1000,128],[1000,130],[1006,162],[1006,167],[1007,178],[1008,188],[1009,195],[1010,203],[1010,209],[1011,213]],
  [[1211,142],[1196,142],[1176,144],[1154,146],[1138,148],[1132,149],[1093,155],[1088,157],[1079,161],[1071,165],[1065,171],[1058,176],[1055,180],[1050,182]]
];
const fingerIslands=[
  [[237,143,253,185],[241,165,256,214],[256,159,267,221],[271,157,282,217],[285,154,303,206]],
  [[515,32,559,1],[538,36,590,23],[548,40,610,23],[540,47,579,43],[535,51,559,46]],
  [[1028,191,1037,233],[1019,207,1019,254],[1003,207,1004,250],[987,203,989,236],[988,197,988,227]],
  [[1080,160,1056,184],[1055,162,1043,175],[1063,170,1053,201],[1074,164,1057,188],[1080,166,1064,180]]
];
const armUV=(x,y)=>[(560+(96+x)*840/1536)/1960,(42+(432+y)*560/1024)/700];
// Metacarpal head, proximal hinge, distal hinge and pad in the calibrated
// camera. The thumbs leave the palm on a different axis. The curled fingers
// of the resting hands have progressively shorter arcs towards the pinky.
const handLandmarks=[
  [
    [[735,357,2446],[736,365,2449],[738,372,2451],[741,376,2454]],
    [[741,367,2438],[746,379,2440],[747,388,2446],[746,393,2452]],
    [[749,365,2437],[755,380,2439],[757,390,2446],[756,396,2452]],
    [[756,362,2438],[763,376,2440],[765,385,2447],[764,390,2454]],
    [[762,359,2440],[769,370,2442],[772,377,2448],[772,380,2454]]
  ],[
    [[883,297,2495],[888,288,2493],[895,282,2493],[900,276,2494]],
    [[902,294,2496],[914,289,2496],[923,283,2497],[927,278,2498]],
    [[905,300,2492],[919,296,2492],[929,291,2493],[935,285,2495]],
    [[905,306,2488],[918,304,2488],[927,300,2489],[932,295,2491]],
    [[902,311,2485],[911,311,2484],[918,309,2484],[923,305,2484.5]]
  ],[
    [[1165,367,2439],[1172,374,2441],[1174,380,2445],[1173,385,2449]],
    [[1166,383,2431],[1170,395,2430],[1170,403,2434],[1168,409,2439]],
    [[1159,384,2430],[1162,397,2430],[1162,406,2435],[1160,412,2441]],
    [[1152,383,2431],[1154,395,2432],[1154,403,2438],[1153,407,2444]],
    [[1146,381,2433],[1146,391,2434],[1146,397,2440],[1147,400,2446]]
  ],[
    [[1205,359,2421],[1196,361,2425],[1190,365,2428],[1187,369,2431]],
    [[1188,365,2419],[1180,375,2420],[1178,382,2425],[1179,386,2431]],
    [[1193,370,2415],[1186,382,2417],[1184,390,2423],[1185,395,2429]],
    [[1199,374,2414],[1193,385,2417],[1191,392,2424],[1193,396,2430]],
    [[1205,377,2416],[1200,386,2420],[1199,391,2426],[1201,393,2431]]
  ]
];
// A single indexed surface runs from the rolled cuff into all five digits.
// Each web has one edge shared by its two neighbours. The thumb branches
// through an opening in the side of the palm. These edges remain coincident
// under skinning because their vertices have only one set of joint weights.
function humanHand(mesh,rig,h,arm,side){
  const slot=2*h.index+side,open=slot===1,compact=mesh.compact;
  const {e,w,hand,fore}=arm,pose=handLandmarks[slot],island=armIslands[slot];
  const tone=h.index?.663:.586;
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const average=ps=>mul(ps.reduce(add,[0,0,0]),1/ps.length);
  const project=(a,d)=>unit(sub(a,mul(d,dot(a,d))));
  const joints=pose.map(chain=>chain.map(P));
  const wrist=P(w),knuckles=joints.slice(1).map(d=>d[0]),base=average(knuckles);
  const along=unit(sub(base,wrist)),across=unit(sub(knuckles[3],knuckles[0]));
  const normal=unit(cross(along,across));
  const front=normal[2]>0?mul(normal,-1):normal;
  const reverse=dot(cross(across,front),along)>0;
  const width=[4.26,3.42,3.54,3.31,2.96].map((r,i)=>r*S(pose[i][0][2])*(h.index?.938:1));
  const sides=compact?12:16,half=sides/2,arc=half-2;
  const skin=[],faces=[],shadows=[];
  // Store pigmentation and two local coordinates in the existing colour
  // bytes. Creases follow the deforming hand independently of the atlas.
  const vertex=(p,tex,bind,shade=1,flush=0,soften=0,c=0,t=0)=>{
    const col=[tone*shade*(1+flush*.062),.5+.5*c,clamp(.4+.2*t)];
    return skin.push({p,tex,bind,col,soften,n:[0,0,0]})-1;
  };
  const wrap=(i,n)=>(i+n)%n;
  const quad=(a,b,c,d,list=faces,plate=false)=>{
    if(reverse){list.push([a,d,c,plate],[a,c,b,plate])}
    else list.push([a,b,c,plate],[a,c,d,plate]);
  };
  const connect=(a,b,shadow=false,skip=null,nailAt=null)=>{
    const n=a.length,step=shadow?2:1;
    for(let k=0;k<n;k+=step){
      if(skip&&skip(k))continue;
      const l=(k+step)%n;
      quad(a[k],a[l],b[l],b[k],shadow?shadows:faces,nailAt?.(k));
    }
  };
  const close=(loop,end,shadow=false)=>{
    for(let k=0;k<loop.length;k+=shadow?2:1){
      const a=loop[k],b=loop[(k+(shadow?2:1))%loop.length];
      (shadow?shadows:faces).push(reverse?[a,end,b]:[a,b,end]);
    }
  };
  const palmUV=p=>{
    const d=sub(p,base),scale=1.63/S(base[2]);
    return armUV(island[11][0]+scale*d[0],island[11][1]+scale*d[1]);
  };

  // A transverse arch passes over four separate metacarpal heads. The
  // skin dips into each interdigital valley before rounding the next head.
  const roots=[],boundary=[];
  for(let i=0;i<=4;i++){
    const r=i===0?width[1]:i===4?width[4]:(width[i]+width[i+1])*.5;
    const edge=i===0?sub(knuckles[0],mul(across,r*1.08)):i===4?
      add(knuckles[3],mul(across,r*1.04)):mix(knuckles[i-1],knuckles[i],width[i]/(width[i]+width[i+1]));
    const outer=i===0||i===4;
    const direction=unit(sub(joints[clamp(i,1,4)][1],joints[clamp(i,1,4)][0]));
    const center=add(edge,mul(direction,r*(outer?.08:.48)));
    boundary.push([-1,0,1].map(f=>{
      const inset=outer?(i===0?1:-1)*abs(f)*r*.29:0;
      const p=add(add(center,mul(front,r*f*(outer?.71:.665))),mul(across,inset));
      return vertex(p,palmUV(p),hand,outer?.97:f?.93:.67,.14,.32,i*.5-1);
    }));
  }
  for(let i=0;i<4;i++){
    const loop=[],a=boundary[i],b=boundary[i+1];
    loop[0]=a[1];loop[half]=b[1];
    for(const sign of [-1,1])for(let j=0;j<=arc;j++){
      const k=sign===1?1+j:sides-1-j,t=j/arc;
      if(!j||j===arc){loop[k]=(j?b:a)[1+sign];continue}
      const center=mix(skin[a[1+sign]].p,skin[b[1+sign]].p,t);
      const target=add(knuckles[i],mul(front,width[i+1]*(sign===1?1.11:-1.03)));
      const arch=powCurve(t);
      const p=add(center,mul(sub(target,mix(skin[a[1+sign]].p,skin[b[1+sign]].p,.5)),arch));
      loop[k]=vertex(p,palmUV(p),hand,.91+.09*arch,.36+.43*arch,.27,(i+t)*.5-1);
    }
    roots.push(loop);
  }
  function powCurve(t){return Math.max(0,sin(PI*t))**.78}
  const rim=[roots[0][0]];
  for(let i=0;i<4;i++)rim.push(...roots[i].slice(i?2:1,half));
  rim.push(roots[3][half]);
  for(let i=3;i>=0;i--)rim.push(...roots[i].slice(half+(i===3?1:2)));
  const size=rim.length;
  // Each thumb emerges from the palmar side. Rotate the opening around
  // the wrist to reflect the four different amounts of pronation.
  const start=7,end=compact?10:11,shift=(compact?[-4,4,-1,-3]:[-6,7,-1,-4])[slot];
  const lo=shift-(compact?2:3),hi=shift+1;
  const inSlot=k=>k>=lo&&k<hi;
  const rows=[],amount=[.05,.26,.42,.62,.79,.91,1,.16,.32,.47,.605,.73,.855];
  const radius=[14.8,16.3,15.6,14.1,12,10.7,10.15,10.54,11.9,13.02,13.8,14,14];
  const flat=[.88,.87,.86,.84,.80,.78,.75,.73,.654,.55,.48,.41,.36];
  const centers=amount.map((t,j)=>{
    if(j<=6)return P(mix(e,w,t));
    const lift=sin(PI*t);
    return add(mix(wrist,base,t),mul(front,lift*(open?.89:1.04)));
  });
  for(let j=0;j<centers.length;j++){
    const center=centers[j],d=clamp((j-6)/4);
    const axis=unit(sub(centers[j+1]||base,centers[max(j-1,0)]));
    const plane=unit(cross(axis,[0,0,1]));
    const widthAxis=unit(mix(mul(plane,dot(plane,across)>0?1:-1),across,d));
    const depth=mul(unit(cross(axis,widthAxis)),reverse?1:-1);
    const r=radius[j]*S(center[2])*(h.index?.967:1)*(open?1+.12*bump((j-10)/2):1),row=[];
    for(let k=0;k<size;k++){
      const edge=k>size/2?k-size:k;
      if(j>start&&j<end&&edge>lo&&edge<hi){row.push(-1);continue}
      const a=k*TAU/size;
      const limit=clamp((abs(edge)-.48)/(size/2-.96));
      const phi=Math.sign(edge)*Math.acos(1-2*limit);
      const angle=a+(edge<0?phi+TAU-a:phi-a)*d;
      const s=sin(angle),c=-cos(angle);
      const tendon=1+d*(.073*cos(11.9*c+.18)-.052*c)*bump((j-10)/2.3);
      const section=add(mul(widthAxis,r*shape(c,.91)),mul(depth,r*flat[j]*shape(s,.82)*tendon));
      let p=add(center,section);
      const blend=clamp((j-9)/4);
      if(blend>0){
        // Follow the curved row of knuckles well before the webs. The
        // centre tendons stay proud while the finger valleys sink in.
        const root=skin[rim[k]].p;
        const landing=add(root,mul(sub(wrist,base),1-amount[j]));
        p=mix(p,landing,blend*blend);
      }
      const [ix,iy]=island[j],scale=(h.index&&!side&&j<=5?.56:open&&j===6?.61:.85)*1.82/S(center[2]);
      const tex=armUV(ix+scale*section[0],iy+scale*section[1]);
      const ao=1-.22*bump((j-5.56)/.72)*(h.index||side?.95:0)-.44*bump((j-.53)/1.18);
      const knuckle=d*.32*bump((j-11)/1.75);
      row.push(vertex(p,j<10?tex:mixUV(tex,palmUV(p),blend),weight(fore,hand,clamp((j-4.45)/3.1)),ao,knuckle,j>=5?.27:0,c,j<=6?-2+(j/6)*.84:-1.16*(1-amount[j])));
    }
    if(j)connect(rows[j-1],row,false,k=>j>start&&j<=end&&inSlot(k>size/2?k-size:k));
    rows.push(row);
  }
  function mixUV(a,b,t){return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]}
  connect(rows.at(-1),rim);
  const opening=[];
  for(let k=lo;k<hi;k++)opening.push(rows[start][wrap(k,size)]);
  for(let j=start;j<end;j++)opening.push(rows[j][wrap(hi,size)]);
  for(let k=hi;k>lo;k--)opening.push(rows[end][wrap(k,size)]);
  for(let j=end;j>start;j--)opening.push(rows[j][wrap(lo,size)]);
  // The coarser shadow surface spans the base of the thumb. It has no
  // interior nodes and shares the wrist, finger roots and silhouette.
  const coarse=[0,2,4,5,6,start,end,12].map(j=>rows[j]).concat([rim]);
  for(let j=1;j<coarse.length;j++)connect(coarse[j-1],coarse[j],true);

  // Form each digit from sections through both hinges, the soft pad and
  // the rounded tip. The nail replaces part of the dorsal surface exactly.
  for(let digit=0;digit<5;digit++){
    const root=digit?roots[digit-1]:opening;
    const [p0,p1,p2,tip]=joints[digit],r=width[digit];
    // Bend towards the palm even when the wrist turns edge-on to the camera.
    // The thumb closes in opposition, across the metacarpals.
    const force=digit?(open?[0,-.91,-.42]:[0,-.11,1]):unit(sub(base,p2));
    (arm.flexion??=[]).push(unit(cross(sub(p2,p0),force)));
    const ref=h.name+".hand."+side;
    const a=rig.joint(ref+".digit."+digit,hand,p0),b=rig.joint(ref+".tip."+digit,a,p1);
    arm.fingers.push([a,b]);
    const center=average(root.map(id=>skin[id].p));
    const controls=[center,p1,p2,tip];
    const curve=t=>{
      const k=min(2,Math.floor(t)),s=t-k,u=s*s;
      const l=controls[max(0,k-1)],a=controls[k],b=controls[k+1],h=controls[min(3,k+2)];
      const A=mul(sub(b,l),k===0?.91:.45),B=mul(sub(h,a),k===2?.85:.45);
      return add(mix(a,b,u*(3-2*s)),add(mul(A,s*(1-s)*(1-s)),mul(B,u*(s-1))));
    };
    const lengths=compact?[0,.33,.76,1,1.22,1.73,2,2.37,2.8,2.965]:
      [0,.17,.38,.68,.87,1,1.16,1.36,1.67,1.89,2,2.15,2.31,2.57,2.797,2.914,2.985];
    const girth=compact?[1,1,.926,.978,.86,.824,.849,.805,.765,.49]:
      [1,1.024,.976,.925,.95,.994,.911,.873,.827,.817,.868,.799,.776,.777,.749,.648,.398];
    const [x0,y0,x1,y1]=fingerIslands[slot][digit];
    let row=root,lastShadow=root;
    let lateral=unit(sub(skin[root[half]].p,skin[root[0]].p));
    let dorsal=unit(sub(skin[root[sides/4]].p,skin[root[3*sides/4]].p));
    for(let j=1;j<lengths.length;j++){
      const t=lengths[j],pos=curve(t);
      const tangent=unit(sub(curve(min(3,t+.055)),curve(t-.055)));
      // Preserve handedness as the thumb turns out of the side opening.
      const sign=reverse?1:-1;
      lateral=project(add(lateral,mul(cross(dorsal,tangent),sign)),tangent);
      dorsal=mul(unit(cross(tangent,lateral)),sign);
      const bind=t<.45?weight(hand,a,clamp(t*2.48)):weight(a,b,clamp((t-.74)*1.96));
      const loop=[];
      for(let k=0;k<sides;k++){
        const angle=k*TAU/sides,s=sin(angle),c=-cos(angle);
        const thickness=(s>0?.884:1.014)*(1-.10*bump((t-2.64)/.46)*s);
        const thenar=digit===0?(open?.325:.195)*bump((t-.19)/.56):0;
        const size=r*girth[j]*(1+thenar)*(digit===0?1-.092*clamp(t-1.23):1);
        const rib=bump((t-1)/.14)+.62*bump((t-2)/.1);
        const radius=size*(1+.045*abs(c)*rib);
        const offset=add(mul(lateral,radius*shape(c,.928)),mul(dorsal,size*thickness*shape(s,.89)));
        let p=add(pos,offset);
        if(t<.4)p=mix(p,add(skin[root[k]].p,sub(pos,center)),.61*(1-t/.4));
        const along=t<1?t*.5:t<2?.5+.275*(t-1):.775+.225*(t-2);
        const tex=armUV(x0+(x1-x0)*along+offset[0]*1.61,y0+(y1-y0)*along+offset[1]*1.61);
        const shadow=.11*bump((t-.12)/.22)+.081*max(0,-s)*rib+.047*bump((t-2.15)/.12);
        const blush=.65*rib+.52*bump((t-2.83)/.44);
        loop.push(vertex(p,t<.32?mixUV(skin[root[k]].tex,tex,t/.32):tex,bind,1-shadow,blush,t<.45?digit?.245:.435:.081,c,t));
      }
      const plate=!open&&digit&&t>2.28&&t<=2.92;
      const margin=compact?1:t<2.39||t>2.83?1:2;
      connect(row,loop,false,null,k=>plate&&k>=sides/4-margin&&k<sides/4+margin);
      if(j%2===0||j===lengths.length-1){
        connect(lastShadow,loop,true);lastShadow=loop;
      }
      row=loop;
    }
    const cap=vertex(add(tip,mul(unit(sub(tip,p2)),r*.215)),armUV(x1,y1),b,1,.54,0,0,3);
    close(row,cap);close(row,cap,true);
  }

  // Average edge neighbours before deriving smooth angle-weighted normals.
  // The duplicate material vertices at the nail have identical positions
  // and weights, so even a tightly curled finger cannot expose a gap.
  const neighbours=skin.map(()=>new Set());
  for(const [a,b,c] of faces){
    neighbours[a].add(b).add(c);neighbours[b].add(a).add(c);neighbours[c].add(a).add(b);
  }
  for(const id of opening){
    skin[id].soften=.58;
    for(const k of neighbours[id])skin[k].soften=.46;
  }
  let points=skin.map(v=>v.p);
  for(let pass=0;pass<4;pass++){
    points=skin.map((v,i)=>v.soften>0&&(pass===0||v.soften>=.16)?
      mix(points[i],average([...neighbours[i]].map(k=>points[k])),v.soften):points[i]);
  }
  for(const [a,b,c] of faces){
    const u=sub(points[b],points[a]),v=sub(points[c],points[a]),n=unit(cross(u,v));
    const accumulate=(i,x,y)=>{
      const angle=Math.acos(clamp(dot(unit(x),unit(y)),-1,1));
      skin[i].n=add(skin[i].n,mul(n,angle));
    };
    const w=sub(points[c],points[b]);
    accumulate(a,u,v);accumulate(b,mul(u,-1),w);accumulate(c,v,w);
  }
  const offset=mesh.v.length/15,plates=new Map();
  for(const [i,v] of skin.entries())mesh.vertex(points[i],unit(v.n),v.tex,v.col,handSkin,v.bind);
  const plate=i=>{
    if(!plates.has(i)){
      const v=skin[i];
      plates.set(i,mesh.vertex(points[i],unit(v.n),v.tex,v.col,nail,v.bind));
    }
    return plates.get(i);
  };
  for(const [a,b,c,n] of faces){
    if(n)mesh.i.push(plate(a),plate(b),plate(c));
    else mesh.i.push(offset+a,offset+b,offset+c);
  }
  if(mesh.secondary)for(const [a,b,c] of shadows)mesh.secondary.push(a+offset,b+offset,c+offset);
  mesh.parts+=5;
}

function gripper(mesh,rig,h,arm,side,base,tips){
  const {hand,w}=arm,ref=h.name+".hand."+side;
  const palm=mix(w,base,.66),open=h.index===3||abs(base[0]-w[0])>abs(base[1]-w[1]);
  const r=12.2;
  const shellColour=[0x827768,0xdbc6aa,0x867765,0x756049][h.index-2];
  const path=[w,mix(w,palm,.47),palm,base,mix(base,tips[2],.12)];
  tube(mesh,path.map(P),[9,r*.89,r,r*.86,1].map((rad,i)=>rad*S(path[i][2])),
    actuator,shellColour,hand,12,(_,s,t)=>[s,t],.6);

  for(let i=0;i<5;i++){
    const spread=(i-2.5)*5.9;
    const p0=i===0?mix(palm,w,.36):add(base,open?[0,spread*.56,-spread*.19]:[spread,0,spread*.12]);
    const tip=tips[i];
    const p1=add(mix(p0,tip,.49),open?[.57,1.1,-1.3]:[1.3,.27,-2.9]);
    const a=socket(rig,ref+".digit."+i,hand,p0),b=socket(rig,ref+".tip."+i,a,p1);
    arm.fingers.push([a,b]);
    const radius=3.65*(i===4?.78:i===0?1.12:1);
    const link=(bone,from,to,ra,rb,colour)=>{
      band(mesh,P(from),P(to),ra*S(from[2]),rb*S(to[2]),actuator,colour,bone,8,(_,s,t)=>[s,t],.16);
    };
    link(a,p0,p1,radius,radius*.86,h.index===3?0xe5c29a:0xb29d84);
    oval(mesh,b,gasket,coal,p1,[radius,radius,radius],7,4);
    link(b,p1,tip,radius*.95,radius*.66,h.index===3?0xdcb690:0xbda181);
    if(!mesh.compact){
      oval(mesh,b,gasket,coal,tip,[radius*.66,radius*.66,radius*.68],8,5);
      oval(mesh,b,titanium,0xb29668,add(p1,[0,0,-radius*S(p1[2])]),[radius*.54,radius*.54,.67],8,5);
      // Split the exposed actuators on Aster's open hand with a rigid
      // ferrule and a small dark contact pad under each distal phalanx.
      if(h.index===2&&side===1){
        pin(mesh,b,trim,0xbe9757,mix(p1,tip,.15),mix(p1,tip,.27),radius*.99,radius*.95,9);
        pin(mesh,b,gasket,0x111617,mix(p1,tip,.77),mix(p1,tip,.9),radius*.8,radius*.76,9);
        oval(mesh,a,titanium,0xbba383,add(p0,[0,0,-1.5]),[radius*1.13,radius*1.13,radius],9,6);
      }
    }

  }
}
function limbs(mesh,rig,h,female){
  for(const [side,arm] of h.arms.entries()){
    const {upper,fore,hand,a,e,w}=arm;
    const rolled=female?.24:.14, sleeve=[a,mix(a,e,.14),mix(a,e,.38),mix(a,e,.58),mix(a,e,.75),
      mix(a,e,.9),e,mix(e,w,.075),mix(e,w,rolled),mix(e,w,rolled+.008)];
    const col=female?linen:olive;
    sweep(mesh,(t,j)=>j<2?weight(h.chest,upper,j*.65+.33):weight(upper,fore,clamp((j-4)/3)),cloth,col,sleeve,
      [23,29,29,28,28,30,29,26,23,15],24,.9,.044);
    for(const k of [rolled-.045,rolled-.009]){
      const centre=P(mix(e,w,k)),axis=sub(P(w),P(e));
      torus(mesh,centre,axis,22*S(e[2]),2.1,cloth,col,fore,19,6,castUV);
    }
    const axis=unit(sub(P(w),P(e)));
    if(female||side){
      pin(mesh,fore,gasket,0x27140d,mix(e,w,.853),mix(e,w,.991),11.7,10.8,mesh.compact?18:32);
      for(const [at,r] of [[.855,12.1],[.975,10.95]]){
        ring(mesh,fore,gasket,0x201711,mix(e,w,at),axis,r,.79,mesh.compact?18:32);
      }
      ring(mesh,fore,trim,0xc08544,mix(e,w,.916),axis,11.83,.43,mesh.compact?18:32);
    }
    humanHand(mesh,rig,h,arm,side);
  }
  for(const [side,leg] of h.legs.entries()){
    const {upper,lower,foot,hip,knee,ankle,toe}=leg;
    const shade=female?olive:0x614220;
    const dy=female?-.02:.04;
    sweep(mesh,(t,j)=>weight(h.root,upper,clamp(j*.54)),cloth,shade,
      [hip,mix(hip,knee,.16),mix(hip,knee,.42),mix(hip,knee,.62),mix(hip,knee,.82),knee,add(knee,[0,5,-8])],
      [31,44,43,41,36,33,23],22,.83,.043);
    oval(mesh,lower,cloth,shade,knee,[33,33,36],20,12);
    const first=mix(knee,ankle,.18);
    sweep(mesh,(t,j)=>weight(upper,lower,clamp(j*.36+.34)),cloth,shade,
      [knee,first,mix(knee,ankle,.32),mix(knee,ankle,.53),mix(knee,ankle,.7),mix(knee,ankle,.79+dy),mix(knee,ankle,.83+dy)],
      [30,35,34,32,31,32,27],22,.9,.058);
    pin(mesh,lower,female?skin:leather,female?flesh:dark,mix(knee,ankle,.66),ankle,20,16);
    const heel=add(ankle,[0,22,6]);
    sweep(mesh,foot,leather,dark,[ankle,add(ankle,[0,13,0]),heel,mix(heel,toe,.67),toe,add(toe,[0,1,-2])],[17,21,21,18,12,1.5],16,.72);
  }
}
const robots=[
  {name:"Aster",waist:[164,412,2267],chest:[196,306,2242],head:[225,184,2196],
    arms:[[[157,252,2198],[192,365,2177],[288,383,2196]],[[236,256,2275],[284,334,2244],[338,280,2203]]],
    legs:[[[164,426,2217],[331,407,2169],[285,566,2152],[346,614,2122]],[[190,415,2298],[354,374,2330],[393,533,2338],[444,563,2321]]]},
  {name:"Pip",waist:[480,395,2473],chest:[485,332,2464],head:[490,259,2434],
    arms:[[[416,300,2404],[428,366,2377],[487,398,2324]],[[534,297,2495],[560,371,2450],[548,395,2381]]],
    legs:[[[452,410,2452],[465,421,2308],[486,502,2339],[524,539,2297]],[[520,399,2481],[592,413,2401],[572,498,2412],[607,527,2389]]]},
  {name:"Lux",waist:[1561,393,2466],chest:[1539,315,2448],head:[1504,195,2422],
    arms:[[[1476,266,2489],[1446,330,2424],[1405,369,2372]],[[1581,260,2393],[1565,344,2356],[1473,362,2279]]],
    legs:[[[1542,397,2508],[1402,396,2449],[1380,512,2425],[1355,538,2403]],[[1573,399,2431],[1494,388,2297],[1487,523,2302],[1447,568,2273]]]},
  {name:"Rook",waist:[1793,426,2228],chest:[1773,347,2214],head:[1721,230,2186],
    arms:[[[1722,301,2269],[1682,366,2252],[1622,404,2221]],[[1798,285,2162],[1771,378,2132],[1667,404,2112]]],
    legs:[[[1750,433,2285],[1632,428,2281],[1624,535,2297],[1559,592,2233]],[[1815,443,2207],[1700,436,2157],[1729,567,2142],[1674,615,2104]]]}
];


// Four chassis families. Their skulls, collar assemblies and chest sections
// have separate profiles. The shell and bearing surfaces never bend.
const chassis=[
  {z:2240, skull:[
    [100,238,244,1],[103,218,260,27],[114,193,282,43],[131,185,290,53],
    [142,184,292,55],[152,186,289,54],[158,188,291,53],
    [165,192,295,52],[168,195,296,51],[171,197,295,50],
    [174,202,289,48],[178,211,290,46],[181,217,286,43],
    [186,230,287,36],[190,242,284,30],[193,250,283,24],
    [201,267,280,12],[202,274,275,.2]],
    pelvis:[[350,139,201,42],[378,119,197,49],[412,108,196,52],[439,114,192,42],[460,148,159,3]],
    ear:[222,157,2156,23],optic:[283,152,2181,3]},
  {z:2466,skull:[[179,496,505,2],[183,477,519,23],[191,463,531,38],[207,451,540,46],[224,454,541,45],[241,462,536,39],[257,481,528,28],[262,500,522,12],[264,510,513,.3]],
    pelvis:[[374,436,515,42],[389,438,517,44],[408,430,527,42],[426,452,510,24],[428,471,491,12]],
    ear:[458,223,2420,12],optic:[486,219,2406,11]},
  {z:2462,skull:[[117,1507,1510,2],[120,1490,1525,18],[130,1471,1537,34],[144,1461,1543,40],[161,1457,1544,42],[177,1458,1538,39],[192,1461,1522,35],[201,1462,1499,20],[206,1468,1484,11],[207,1475,1476,.1]],
    pelvis:[[352,1517,1588,44],[388,1514,1615,52],[416,1531,1612,45],[427,1557,1581,9]],
    ear:[1523,168,2395,17],optic:[1476,164,2398,5]},
  {z:2210,skull:[[157,1727,1737,1],[160,1696,1757,26],[167,1676,1768,44],[179,1658,1774,50],[192,1667,1772,55],[208,1665,1766,56],[216,1650,1760,54],[230,1651,1742,48],[243,1656,1712,37],[250,1663,1678,12],[251,1669,1671,.2]],
    pelvis:[[381,1749,1836,42],[396,1751,1850,51],[428,1763,1873,54],[450,1769,1865,39],[461,1806,1821,7]],
    ear:[1726,205,2148,19],optic:[1686,209,2154,6]}
];
// A single machined spindle runs from the graphite seat through a brass
// retaining ring to a recessed axle. Parametric disc coordinates follow
// the joint, independent of the photographic shell material.
const spindle=23,actuator=24,guard=25;
// A complete, bevelled gear rim with radial lands, root flanks and an
// open centre. Four samples per tooth keep the silhouettes crisp on turns.
function gear(mesh,b,o,n,R,teeth,inner=.71,alloy=0xc18a50){
  const u=unit(cross([0,-1,0],n)),v=unit(cross(n,u));
  const radii=[.842,1,1,.842],rise=[-.42,.81,-.81,.42];
  const contour=[
    [inner,-.109,-1,-.2],[inner,.031,-1,.1],[inner+.042,.068,-.32,.94],
    [-.035,.068,.26,.95],[0,.029,1,.16],[0,-.107,1,-.14],[-.035,-.119,.2,-1],
    [inner,-.109,-.11,-1]
  ];
  mesh.patch(teeth*4,contour.length-1,31,alloy,b,(s,t,i,j)=>{
    const [r,z,dr,dz]=contour[j],a=s*TAU,d=add(mul(u,cos(a)),mul(v,sin(a)));
    const tangent=add(mul(u,-sin(a)),mul(v,cos(a)));
    const toothed=r<=0,rad=toothed?r+radii[i%4]:r;
    const p=add(o,add(mul(n,R*z),mul(d,R*rad)));
    const normal=add(mul(n,dz),add(mul(d,dr),mul(tangent,toothed?dr*rise[i%4]:0)));
    return [p,unit(normal),[s,t]];
  });
}
function bearing(mesh,b,at,r,side){
  const centre=P(at),R=r*S(at[2]),axis=unit([side*.205,-.048,-1]);
  const u=unit(cross([0,-1,0],axis)),v=unit(cross(u,axis));
  // Radius, extension along the axle, radial normal slope, metal tint.
  // Keep each change of material inside a machined recess.
  const edge=[.34,.303,.25],face=[.52,.455,.344],seal=[.083,.085,.078];
  const rim=[.65,.487,.278],steel=[.413,.401,.367];
  const sections=[
    [0,.102,0,seal],[.184,.102,0,seal],[.209,.122,-.9,steel],
    [.24,.17,-.64,edge],[.347,.17,.08,steel],[.401,.115,1.17,edge],
    [.42,.042,1.35,seal],[.489,.042,-.18,seal],[.515,.103,-1.13,rim],
    [.54,.119,-.51,rim],[.583,.119,.5,rim],[.608,.079,.94,edge],
    [.779,.079,.09,face],[.827,.04,1.13,steel],[.848,-.008,.22,seal],
    [.881,-.005,-.31,seal],[.913,.038,-1.02,steel],[.974,.038,.21,face],
    [1,-.035,2.75,edge],[1,-.55,8,seal]
  ];
  const segments=r>=13?24:18;
  if(r>=11){
    gear(mesh,b,add(centre,mul(axis,R*.161)),axis,R*.522,r>=14?16:12,.67,0xa97940);
    // Captive six-sided screw heads fit into the sockets on the flange.
    for(let j=0;j<6;j++){
      const a=j*TAU/6,d=add(mul(u,cos(a)),mul(v,sin(a)));
      const socket=add(centre,add(mul(axis,R*.071),mul(d,.696*R)));
      band(mesh,socket,add(socket,mul(axis,R*.058)),R*.049,R*.043,31,0xac9979,b,6,(_,s,t)=>[s,t]);
    }
  }
  mesh.patch(segments,sections.length-1,spindle,0xffffff,b,(s,t,i,j)=>{
    const [radius,h,slope,tint]=sections[j],x=cos(s*TAU),y=sin(s*TAU);
    const radial=add(mul(u,x),mul(v,y));
    const p=add(centre,add(mul(radial,R*radius),mul(axis,R*h)));
    return [p,unit(add(axis,mul(radial,slope))),[x*radius,y*radius],b,tint];
  });
}
// One optical stack per aperture. The ceramic barrel and mount stay rigid
// to the head. Only the glass insert tracks the target. Its normalized disc
// coordinates are independent of the reference atlas, including at low LOD.
const cyanLens=17,goldLens=18,beacon=19,handSkin=20,nail=21,canvasCloth=22;
function opticalUnit(mesh,frame,actuator,center,axis,radius,kind,depth=.19){
  const n=unit(axis),u=unit(cross([0,-1,0],n)),v=unit(cross(u,n));
  const at=t=>add(center,mul(n,radius*t)),small=mesh.compact;
  const azimuth=small?28:40;
  const slim=kind!==cyanLens;
  // Taper the root into the skull. A continuous dark ferrule covers the
  // silhouette even when the far eye is seen at a grazing incidence.
  band(mesh,at(-.54),at(depth),.92*radius,radius,gasket,0x0d1115,frame,azimuth,castUV,.085);
  torus(mesh,at(depth-.043),n,.965*radius,.048*radius,titanium,0x846746,frame,azimuth,6,castUV);
  torus(mesh,at(depth+.004),n,.9*radius,.051*radius,gasket,0x121b20,frame,azimuth,5,castUV);
  if(!small){
    torus(mesh,at(depth+.055),n,.85*radius,.014*radius,trim,0xbb8b58,frame,40,4,castUV);
    if(kind===cyanLens&&radius>6)for(let j=0;j<6;j++){
      const a=TAU*(j+.25)/6;
      const p=add(at(depth+.011),add(mul(u,cos(a)*radius*.952),mul(v,sin(a)*radius*.952)));
      sphere(mesh,p,mul([.031,.031,.031],radius),gasket,0x080d10,frame,6,4,castUV);
    }
  }
  // A narrow toothed focus collar sits outside the light guide. Moving
  // the iris cannot drag the fixed housing with it.
  if(!small)gear(mesh,frame,at(depth+.088),n,radius*.917,kind===cyanLens?22:16,.79,0x755238);
  // Radial samples preserve the emitting annulus in the portable glTF
  // vertex colours. The web renderer filters its edges per pixel instead.
  const rings=slim?[0,.26,.31,.38,.46,.58,.65,.70,.78,1]:[0,.31,.408,.44,.46,.51,.576,.604,.637,.75,.94,1];
  const hue=slim?[1,.74,.28]:[.084,.98,.97];
  const tip=at(depth+.02),r=radius*.87;
  mesh.patch(azimuth,rings.length-1,kind,0xffffff,actuator,(s,t,i,j)=>{
    const a=TAU*s,f=rings[j],x=cos(a)*f,y=sin(a)*f;
    const lateral=add(mul(u,x),mul(v,y));
    // Sag of the centre glass, recessed iris, raised light guide and
    // curved outer glass. Each ring has the same axis at all gaze angles.
    const guide=slim?.584:.535;
    const sag=x=>.269*(1-x*x)+.084*bump((x-guide)/.081)-.107*bump((x-.355)/.109);
    const p=add(tip,add(mul(lateral,r),mul(n,r*sag(f))));
    const slope=(sag(f-.004)-sag(f+.004))/.008;
    const normal=unit(add(n,mul(lateral,slope/max(.001,f))));
    const light=slim?clamp((.71-f)*13)*(kind===goldLens?clamp((f-.43)*21):1):clamp(min((f-.44)*48,(.62-f)*48));
    return [p,normal,[x,y],actuator,mix([.018,.042,.055],hue,light)];
  });
}
function mountEyes(mesh,r,style){
  const socket=(x,y,z,R,axis,kind,depth)=>opticalUnit(mesh,r.head,r.optic,P([x,y,z]),axis,R*S(z),kind,depth);
  if(style===1){
    socket(486.6,218.2,2409.4,20.5,[.026,-.035,-1],cyanLens,.154);
    socket(532,217.9,2418.6,18.3,[.81,-.031,-.72],cyanLens,.102);
  }else if(style===2){
    socket(1477.5,163.7,2401.4,7.53,[-.46,0,-1],goldLens,.15);
    socket(1460.1,163.1,2413.1,6.86,[-.93,0,-.42],goldLens,.071);
  }else if(style===3){
    socket(1688.2,208.7,2157.9,6.78,[-.41,.01,-1],beacon,.106);
  }
}

// Shoe profiles run along each foot's own ground-plane heading. Close
// the toe and heel with converging sections and roll up the tread lip.
function armoredFoot(mesh,leg,ceramic,small){
  const {foot}=leg,o=P(leg.ankle),tip=P(leg.toe);
  const f=unit([tip[0]-o[0],0,tip[2]-o[2]]),right=[f[2],0,-f[0]];
  const size=small?.82:1,reach=clamp(hypot(tip[0]-o[0],tip[2]-o[2]),24*size,39*size);
  const pt=(along,across,y)=>[o[0]+f[0]*along+right[0]*across,o[1]+y,o[2]+f[2]*along+right[2]*across];
  const rows=[[-11*size,.05,9,.04],[-10*size,6.8,7.1,7],[-7*size,9.7,7.4,9.2],
    [0,10.4,7.6,9.6],[reach*.19,10,8.2,8.5],[reach*.39,9,10.1,5.8],
    [reach*.54,9.7,11.9,4.26],[reach*.71,10.3,11.8,4.8],[reach*.88,9.9,12,4.56],
    [reach*.97,7.6,12.1,3.98],[reach*1.03,3.8,12,2.7],[reach*1.055,.06,12,.04]];
  const shell=ceramic?0xc1ac88:0x584532;
  function shoe(tread){
    const count=mesh.compact?10:18;
    function vertex(s,j){
      const [z,w,y,h]=rows[j];
      const a=s*TAU,side=shape(sin(a),.77),up=shape(-cos(a),.7);
      if(j===0||j===rows.length-1)return pt(z,0,(tread?16:y)*size);
      const raised=1.8*bump((z/reach-.38)/.14)+3.4*bump((z/reach-1.067)/.11);
      const thick=j===0||j===rows.length-1?.03:2.12;
      return pt(z,side*w*size*(tread?1.04:1),(tread?17.35-raised+up*thick:y+h*up)*size);
    }
    mesh.patch(count,rows.length-1,tread?27:26,tread?0x39332e:shell,foot,(s,t,i,j)=>{
      const p=vertex(s,j),tangent=sub(vertex(s+.001,j),vertex(s-.001,j));
      const along=sub(vertex(s,min(rows.length-1,j+1)),vertex(s,max(0,j-1)));
      const n=j===0?mul(f,-1):j===rows.length-1?f:unit(cross(tangent,along));
      return [p,n,[s,t]];
    });
  }
  shoe(false);shoe(true);
  const axis=[0,1,0];
  for(const [y,r,w] of [[.8,8.35,1.15],[3.7,9.1,.64]]){
    torus(mesh,pt(0,0,y*size),axis,r*size,w*size,28,brass,foot,mesh.compact?11:20,5,()=>[0,0]);
  }
  if(!mesh.compact)for(const d of [-1,1]){
    for(const a of [-.08,.18,.73]){
      const side=mul(right,d),c=pt(reach*a,d*size*(a>.5?10:9.92),(a>.5?11.5:8)*size);
      band(mesh,c,add(c,mul(side,.95)),1.78*size,1.54*size,28,0x846343,foot,10,()=>[0,0]);
      sphere(mesh,add(c,mul(side,1.05)),[1.08,1.08,1.08],27,0x34261b,foot,8,4,()=>[0,0]);
    }
  }
}

// The throat, two shoulder shafts and the lower spine are the four hard
// points of one breastplate. The armour has its own turning axis in space.
// Its finish is evaluated in panel coordinates, independent of the atlas.
function buildCarapace(mesh,r,style,spec){
  const c=r.chest,d=r.spine,scale=S(spec.z),small=style===1;
  const yaw=[.94,.57,-.73,-1.02][style],X=[cos(yaw),0,sin(yaw)],F=[sin(yaw),0,-cos(yaw)];
  const paint=[0xd8c8ac,0xc9b692,0xeadcc1,0xb19a74][style];
  const throat=[[201,231,2223],[484,276,2451],[1521,235,2447],[1749,264,2197]][style];
  const collar=P(throat),down=[0,1,0],normal=unit(sub(mul(F,.55),down));
  const at=(o,axis,s)=>add(o,mul(axis,s*scale));
  const belly=[[176,341,2253],[478,369,2466],[1549,346,2461],[1791,375,2224]][style];
  const center=mix(P(r.arms[0].a),P(r.arms[1].a),.5);
  const lower=P(belly),girth=[1,1.022,1.02,1.096][style];
  // [vertical fraction, half width, depth, front drop, collar recess].
  // Deep cutouts beside the clavicles let each ball rotate independently.
  const rows=[
    [0,18,18,8,0],[.004,23,23,10,0],[.018,24,24,12,0],
    [.079,31,30,15,0],[.156,39,34,17,2],[.243,46,40,15,5],
    [.366,49,47,11,7],[.493,48,50,7,6],[.61,45,49,5,2],
    [.709,41,45,4,0],[.8,36,39,3,0],[.872,32,35,1,0],
    [.901,31,34,0,0],[.919,30,33,0,0],[.928,28,31,0,0],[.933,1,1,0,0]
  ];
  const local=(s,j)=>{
    const [h,w,z,dip,cut]=rows[j],a=(s-.5)*TAU,u=sin(a),v=cos(a);
    const middle=mix(collar,lower,h);
    const o=mix(middle,center,.47*sin(PI*h));
    const cutback=[2,2,2,10,16,15,10,5,2][j]||0;
    o[1]=middle[1]+scale*(dip*v+(j===0?2:0)-cutback*u*u);
    const side=u*(w-cut*u*u*u*u)*girth;
    const depth=v*(z+3*max(0,v)*u*u)*girth;
    return at(at(o,X,side),F,depth);
  };
  const outward=(s,j)=>unit(cross(sub(local(s,min(j+1,rows.length-1)),local(s,max(0,j-1))),
    sub(local(s+.002,j),local(s-.002,j))));
  mesh.patch(mesh.compact?22:40,rows.length-1,30,paint,c,(s,t,i,j)=>
    [local(s,j),outward(s,j),[s,rows[j][0]]]);
  // Stacked graphite and brass races, with the neck penetrating the
  // centre of the socket. No part of the neck is printed on the armour.
  const res=mesh.compact?14:22;
  // The endpoints of these sleeves are always buried in the neighbouring
  // parts. Use just the visible wall instead of adding two bevelled caps.
  const sleeve=(a,b,r0,r1,k,col,bone,n=16)=>
    tube(mesh,[a,b],[r0,r1],k,col,bone,n,castUV);
  const race=(h,radius,thickness,kind,col)=>{
    torus(mesh,at(collar,normal,h),normal,radius*scale,thickness*scale,kind,col,c,res,5,castUV);
  };
  band(mesh,at(collar,normal,-12),at(collar,normal,2),24*scale,19.5*scale,joint,0x211d1a,c,res,castUV);
  race(1,20.6,1.78,titanium,0xa67c4c);
  if(!mesh.compact)race(2.4,17.6,.79,trim,0xc49455);
  for(const {a} of r.arms){
    const pivot=P(a),axle=unit(sub(pivot,center));
    const width=(small?14.4:17.5)*scale;
    const end=at(pivot,axle,-9);
    sleeve(mix(center,pivot,.25),end,width*1.12,width,joint,0x181715,c);
    // The fixed shoulder hub ends inside the mobile ball, never ahead of it.
    const mount=at(pivot,axle,small?-20:-23);
    const hoops=mesh.compact?2:4;
    const span=h=>mix(mix(center,pivot,.31),mount,h);
    const shaft=Array.from({length:hoops*3+1},(_,i)=>span(i/(hoops*3)));
    tube(mesh,shaft,shaft.map((_,i)=>width*[1.074,1.171,1.171][i%3]),titanium,
      0x2e2928,c,mesh.compact?10:14,castUV);
    sleeve(at(mount,axle,-7),at(mount,axle,4),width*1.30,width*1.08,titanium,0x655139,c);
    if(!mesh.compact)torus(mesh,mount,axle,width*1.25,1.23*scale,trim,0xbb8f56,c,16,5,castUV);
  }
  if(!mesh.compact){
    // Lens, ferrule and recessed bolts follow the breastplate normal.
    for(const [s,j,radius] of [[.5-Math.sign(yaw)*.068,7,4.35],[.366,5,1.86],[.634,5,1.86],
      [.399,9,1.48],[.601,9,1.48]]){
      const p=local(s,j),n=outward(s,j),lamp=radius>3;
      band(mesh,at(p,n,-1.3),at(p,n,.92),radius*scale*1.12,radius*scale,
        joint,0x231c13,c,lamp?15:8,castUV);
      if(lamp)torus(mesh,at(p,n,.89),n,radius*.84*scale,.67*scale,trim,0xcda061,c,16,5,castUV);
      band(mesh,at(p,n,.86),at(p,n,1.38),radius*scale*.68,radius*scale*.604,
        lamp?amber:titanium,lamp?0xffdb7a:0x8d8069,c,lamp?12:7,castUV);
    }
  }
  // Leave the pelvis planted. A separate bellows bridges the rigid plates
  // during the small relative rotations of the chest and waist.
  const pelvis=spec.pelvis.map(([y,l,h,z])=>[y,l,h,spec.z,z]);
  const [y0,left,right]=pelvis[0],xm=(left+right)*.5;
  // Close the top over the hips. The lower edge of the cuirass and this
  // bearing can move independently without exposing the inside of the seat.
  const cap=[[y0-10,xm-1,xm+1,spec.z,1],[y0-6,xm-30,xm+30,spec.z,31]];
  profile(mesh,[...cap,...pelvis],joint,0x24201b,d,20,.91,.019);
  const hip=P([xm,y0+15,spec.z]);
  const axis=unit([.17*(hip[0]-lower[0]),hip[1]-lower[1],.17*(hip[2]-lower[2])]);
  sleeve(at(lower,axis,-24),hip,30*scale,35*scale,gasket,0x17191b,d);
  for(const [i,offset] of [-11,-5,1,7].entries()){
    if(mesh.compact&&i%2)continue;
    torus(mesh,at(lower,axis,offset),axis,(32+i)*scale,1.64*scale,
      i===0?trim:titanium,i===0?0x997558:0x494640,d,16,4,castUV);
  }
  return throat;
}


// Aster turns far enough to expose the bridge of the nose. A round
// lathed section makes the nose and lips wrap around both cheeks. Build
// the face plate in atlas coordinates and unwrap each
// cheek from the centreline, leaving the temples on their original UVs.
function porcelainFace(mesh,b,hz,white,skull){
  // Inward limit of the enamel island and axial relief at each ring.
  const seam=[239,255,274,285,288,286,287,290,293,290,286,286,282,282,280,279,277,276];
  const relief=[0,0,0,0,1.5,2.4,5,8.7,10,8.7,4.7,4.9,2.8,4,1,0,0,0];
  const first=mesh.patch(mesh.compact?72:80,skull.length-1,shell,white,b,(s,t,i,j)=>{
    const [y,left,right,radius]=skull[j],a=s*TAU,side=sin(a);
    const depth=-shape(cos(a),.97)*radius;
    const width=(right-left)*.5;
    const x=left+width*(1+shape(side,.97));
    const anterior=clamp(2.8*(side-.55));
    const nasal=exp(-((depth/(y<162?7.2:y<175?8.2:13.4))**2));
    const socket=exp(-(((abs(depth)-17)/8)**2+((y-152)/6.8)**2));
    const cheek=exp(-(((abs(depth)-22)/12)**2+((y-168)/9.4)**2));
    const contour=x+anterior*(relief[j]*(nasal-1)-1.85*socket+2.1*cheek);
    // Avoid stretching the profile into a broad band across the nose.
    // Keep the UV derivative finite on both sides of the facial midline.
    const bridge=exp(-((depth/12)**2));
    const centre=seam[j];
    const cheekU=286.2-.29*abs(depth)-.0062*depth*depth;
    const lip=exp(-(((y-181)/6.2)**2));
    const nose=exp(-(((y-166)/10)**2));
    const nearU=centre-.36*abs(depth)-.0066*depth*depth;
    const u=x+anterior*(nearU-x+(cheekU-nearU)*(1-bridge)*(.85*nose+.68*lip)
      +lip*(2.6*bridge+1.65*exp(-((depth/22)**2))));
    const v=clamp(y+nasal*anterior*(y<151?2.3:0)+lip*.63,104,199);
    return [P([contour,y,hz+depth*S(hz)]),[side,0,-cos(a)],[u/1960,v/700]];
  });
  // Compact meshes choose their own tessellation inside Mesh.patch.
  const stride=(mesh.v.length/15-first)/skull.length,segments=stride-1;
  const point=(i,j)=>{
    const k=15*(first+stride*clamp(j,0,skull.length-1)+(i+segments)%segments);
    return mesh.v.slice(k,k+3);
  };
  for(let j=0;j<skull.length;j++)for(let i=0;i<=segments;i++){
    const tangent=sub(point(i+1,j),point(i-1,j));
    const down=sub(point(i,j+1),point(i,j-1));
    const n=unit(cross(down,tangent)),k=15*(first+stride*j+i);
    for(let r=0;r<3;r++)mesh.v[k+3+r]=n[r];
  }
}

function machinery(mesh,rig,r,style){
  const spec=chassis[style], b=r.head, c=r.chest, d=r.spine;
  const [hx,hy,hz]=r.position, dir=style<2?1:-1, bulky=style===3;
  const white=bulky?0x756444:style===1?0xbfa873:bone;
  const row=(row,z)=>[...row.slice(0,3),z,row[3]];
  if(style===0) porcelainFace(mesh,b,hz,white,spec.skull);
  else profile(mesh,spec.skull.map(v=>row(v,hz)),shell,white,b,32,bulky?.8:.97);
  const collar=buildCarapace(mesh,r,style,spec);
  const neck=[hx,hy-10,hz];
  pin(mesh,r.neck,gasket,0x232325,collar,neck,17,13,16);
  for(const t of [.12,.24,.36,.47,.58,.69]){
    const outer=t===.12||t===.69;
    pin(mesh,r.neck,titanium,outer?0x786958:0x393e41,mix(collar,neck,t),mix(collar,neck,t+(outer?.068:.046)),
      18.5-3*t,18.4-3*t,18);
  }
  if(!mesh.compact)for(const sign of [-1,1]){
    const line=[0,.24,.61,.86].map((t,i)=>add(mix(collar,neck,t),[sign*(11+sin(t*PI)*3),0,-7-i*.3]));
    // Twin telescopic guides with collars, a narrow polished piston and
    // a separate dark return hose under the shell.
    sweep(mesh,r.neck,titanium,0x687079,line,[2.38,1.42,1.41,2.3],9);
    for(const j of [0,2]){
      const p=line[j],q=line[j+1];
      pin(mesh,r.neck,gasket,0x151a1c,p,q,2.55,2.4,9);
      pin(mesh,r.neck,titanium,0x796044,mix(p,q,.30),mix(p,q,.72),2.72,2.65,10);
    }
    sweep(mesh,r.neck,gasket,coal,line.map(([x,y,z])=>[x+sign*3.5,y,z+.5]),[1.9,1.42,1.44,2],6);
  }
  const [ex,ey,ez,er]=spec.ear,wall=[-dir*.49,.03,-1];
  oval(mesh,b,metal,coal,[ex,ey,ez+2],[er*1.23,er*1.28,er*.59],20,12);
  if(style!==1)ring(mesh,b,trim,brass,[ex,ey,ez-5],wall,er*.99,er*.092);

  if(style!==1){
    const axis=unit(wall),R=er*S(ez),hub=P([ex,ey,ez-er*.398]);
    const at=x=>add(hub,mul(axis,x*R)),surface=(_,s,t)=>[s,t];
    gear(mesh,b,at(.044),axis,R*1.058,mesh.compact?14:24,.79,bulky?0xb3874c:0x96734e);
    torus(mesh,at(.102),axis,R*.717,R*.085,bulky?31:amber,bulky?brass:0xffd45a,b,36,8,bulky?surface:castUV);
    band(mesh,at(-.18),at(.018),R*.625,R*.58,31,0x292422,b,24,surface);
    torus(mesh,at(.025),axis,R*.479,R*.041,31,0x956637,b,28,5,surface);
    gear(mesh,b,at(.105),axis,R*.435,mesh.compact?8:12,.58,bulky?0xca985c:0x614531);
    band(mesh,at(.004),at(.183),R*.245,R*.204,31,0x352e28,b,8,surface);
  }
  const [ox,oy,oz]=spec.optic;
  r.optic=socket(rig,r.name+".optics",b,[ox,oy,oz]);
  mountEyes(mesh,r,style);
  if(bulky){
    sweep(mesh,b,metal,brass,[[1659,179,hz-5],[1685,166,hz-19],[1718,160,hz-21],[1756,161,hz-14],[1775,179,hz]],[1,3,3,3,1],8);
    pin(mesh,b,trim,brass,[1768,174,hz],[1774,148,hz],3,.9);
  }
  // Elbow and knee bearings, machined end stops, piston rods and hard shells.
  for(const [side,arm] of r.arms.entries()){
    const {a,e,w,upper,fore,hand}=arm;
    const scale=style===1?.86:1, rad=scale*(bulky?26:24);
    // One ball and one rigid shell per segment. Parametric UVs keep the
    // shoulder, elbow and wrist independent of the photographed pose.
    const armShell=29,wrap=(_,s,t)=>[s,t];
    const porcelain=[0xd8c9ad,0xc5ae89,0xe0d2bb,0xb7a487][style];
    const R=S(a[2])*rad;
    sphere(mesh,P(a),[R,R*1.045,R],armShell,bulky?0x886741:0x9b876c,upper,mesh.compact?12:26,15,wrap);
    const axle=add(a,[0,-1,-R*.96]);
    if(!mesh.compact)bearing(mesh,upper,add(a,[dir*1.3,-1,-R*1.138]),rad*.513,dir);
    pin(mesh,upper,gasket,0x202123,axle,add(axle,[0,0,-.112*R]),rad*.53,rad*.5,18);
    ring(mesh,upper,titanium,0x938064,add(axle,[0,0,-.108*R]),[0,0,-1],rad*.49,1.21,18);
    pin(mesh,upper,titanium,0x665847,axle,add(axle,[0,0,-.161*R]),rad*.349,rad*.34,16);
    pin(mesh,upper,gasket,coal,a,e,12,11);
    // The exposed shoulder runs on one recessed race, with three bolts.
    if(!mesh.compact)for(let i=0;i<3;i++){
      const ang=i*TAU/3+.81;
      const pt=add(axle,[.415*rad*cos(ang),.415*rad*sin(ang),-.139*R]);
      pin(mesh,upper,titanium,0x97805e,pt,add(pt,[0,0,-.38]),1.06,.88,8);
    }
    const segment=(b,start,end,from,to,r0,r1)=>{
      const ts=[from,from+.026,from+.082,(from+to)*.5,to-.085,to-.018,to];
      const rs=[r0*.86,r0*.974,r0,(r0+r1)*.508,r1,r1*.962,r1*.74];
      const path=ts.map(t=>mix(start,end,t));
      tube(mesh,path.map(P),rs.map((v,j)=>v*scale*S(path[j][2])),armShell,
        porcelain,b,mesh.compact?11:18,wrap,.964);
      pin(mesh,b,titanium,0x817361,mix(start,end,to-.038),mix(start,end,to-.008),r1*scale,r1*scale,14);
    };
    segment(upper,a,e,bulky?.209:.199,.895,18.9,14.6);
    oval(mesh,fore,joint,coal,e,[16,17,17]);
    if(mesh.compact)oval(mesh,fore,titanium,brass,add(e,[1,0,-6]),[10,11,8],12,7);
    pin(mesh,fore,gasket,coal,e,w,10,8);
    segment(fore,e,w,.114,.91,16.4,11);
    oval(mesh,hand,titanium,0x544538,w,[12,12,11],12,7);
    if(!mesh.compact){
      bearing(mesh,fore,add(e,[0,-.5,-19.6*S(e[2])]),11.9,dir);
      for(const t of [.74,.81,.88,.955]){
        pin(mesh,fore,t===.955?trim:titanium,t===.955?0x99622f:0x665b49,mix(e,w,t),mix(e,w,t+.023),12.8*scale,12.6*scale,12);
      }
    }
    const open=style===0&&side===1;
    const palm=open?[363,267,2178]:
      [[[298,388,2183],null],[[508,407,2306],[534,408,2314]],[[1394,393,2368],[1451,382,2277]],[[1615,426,2214],[1641,423,2112]]][style][side];
    const tips=[];
    // The two wrists face each other. Stagger the curled fingertips in
    // depth so they come together instead of both pointing to the right.
    const clasp=side?[[515,402,2309],[515,414,2311],[513,422,2311],[515,428,2313],[520,432,2316]]:
      [[521,400,2298],[531,414,2302],[533,421,2302],[530,428,2303],[526,431,2304]];
    for(let i=0;i<5;i++)tips.push(style===1?clasp[i]:open?[[359,240,2168],[391,242,2166],[395,249,2168],[391,256,2171],[384,264,2175]][i]:
      add(palm,[dir*(i===0?1:13)+(i-2)*4.8,i===0?11:20-abs(i-2)*3,-2+i*.3]));
    gripper(mesh,rig,r,arm,side,palm,tips);
  }
  for(const [i,leg] of r.legs.entries()){
    const {hip,knee,ankle,toe,upper,lower,foot}=leg;
    const s=style===1?.8:1;
    oval(mesh,upper,joint,coal,hip,[43*s,39*s,45*s]);
    sweep(mesh,upper,shell,white,[hip,mix(hip,knee,.14),mix(hip,knee,.4),mix(hip,knee,.76),mix(hip,knee,.93),knee],
      [31*s,40*s,39*s,31*s,25*s,14*s],18,.94);
    const bolt=add(knee,[0,0,-13*s]);
    oval(mesh,lower,joint,coal,knee,[26*s,27*s,28*s]);
    if(mesh.compact)oval(mesh,lower,metal,brass,bolt,[17*s,18*s,10*s],14,8);
    if(mesh.compact)ring(mesh,lower,trim,brass,add(bolt,[0,0,-4]),[0,0,-1],13*s,1.3,16);
    else bearing(mesh,lower,add(knee,[0,0,-31.1*s*S(knee[2])]),18.4*s,dir);
    pin(mesh,lower,joint,coal,knee,ankle,14*s,12*s);
    pin(mesh,lower,shell,white,mix(knee,ankle,.11),mix(knee,ankle,.92),24*s,14*s,16);
    pin(mesh,lower,metal,brass,mix(knee,ankle,.88),mix(knee,ankle,.92),15*s,15*s);
    oval(mesh,foot,joint,coal,ankle,[15*s,17*s,16*s],12,9);
    armoredFoot(mesh,leg,style===0||style===2,style===1);
    if(!mesh.compact){
      for(const t of [.81,.86,.913]){
        pin(mesh,lower,titanium,0x877359,mix(knee,ankle,t),mix(knee,ankle,t+.016),16*s,16.4*s,12);
      }
      bearing(mesh,foot,add(ankle,[0,0,-18.2*s*S(ankle[2])]),10.6*s,dir);
    }
  }
}
// Rasterize the true supporting faces once at bind time. Keeping the seat
// and the paving separate prevents a projecting toe from sampling the seat.
// The height fields are temporary. A one-unit grid resolves the block bevels.
export function supportHeights(court){
  const w=960,h=672,floor=new Float32Array(w*h),seat=new Float32Array(w*h);
  const v=court.vertices,idx=court.indices;
  floor.fill(241);seat.fill(999);
  for(let i=0;i<idx.length;i+=3){
    const a=idx[i]*15,b=idx[i+1]*15,c=idx[i+2]*15;
    if(v[a+14]!==30)continue;
    const x=v[a]+480,z=v[a+2]-2048,y=v[a+1];
    const u=v[b]-v[a],s=v[b+2]-v[a+2],m=v[c]-v[a],n=v[c+2]-v[a+2];
    const det=u*n-s*m;
    if(abs(det)<.01)continue;
    const x0=max(0,Math.ceil(x+min(0,u,m))),x1=min(w-1,Math.floor(x+max(0,u,m)));
    const z0=max(0,Math.ceil(z+min(0,s,n))),z1=min(h-1,Math.floor(z+max(0,s,n)));
    const map=min(y,v[b+1],v[c+1])<182?seat:floor;
    for(let j=z0;j<=z1;j++)for(let k=x0;k<=x1;k++){
      const p=((k-x)*n-(j-z)*m)/det,q=((j-z)*u-(k-x)*s)/det;
      if(p<0||q<0||p+q>1)continue;
      const t=j*w+k;
      map[t]=min(map[t],y+p*(v[b+1]-y)+q*(v[c+1]-y));
    }
  }
  return (x,z,upper=false)=>{
    const i=Math.round(x)+480,j=Math.round(z)-2048;
    return i<0||i>=w||j<0||j>=h?999:(upper?seat:floor)[j*w+i];
  };
}
function settle(model,cast,rig,court){
  const v=model.vertices,support=supportHeights(court);
  const byBone=Array.from({length:rig.bones.length},()=>[]);
  for(let i=0;i<v.length;i+=15)byBone[v[i+11]].push(i);
  for(const person of cast){
    const hips=[person.root,person.spine,...person.legs.map(l=>l.upper)];
    let air=Infinity;
    for(const bone of hips)for(const k of byBone[bone]){
      const level=support(v[k],v[k+2],true);
      if(level<182)air=min(air,level-v[k+1]);
    }
    if(!Number.isFinite(air))throw Error("Unsupported pelvis on "+person.name);
    // Seat the hip assembly as a unit. Blend it down the thigh to fixed
    // knee bearings and up the trunk to the unmodified shoulder sockets.
    const correction=clamp(air+.55,-12,10);
    for(const bone of hips)for(const k of byBone[bone]){
      const radius=hypot(v[k],v[k+2]-2280);
      const height=clamp((v[k+1]-96)/42);
      const reach=clamp((radius-232)/46);
      v[k+1]+=correction*height*reach;
    }
    for(const leg of person.legs){
      rig.bones[leg.upper].origin[1]+=correction;
      const start=rig.bones[leg.lower].origin[1],ankle=rig.bones[leg.foot].origin;
      // Shift Lux's outside stance away from the raised hearth coping.
      const step=person.index===4?(leg===person.legs[1]?19:23):0;
      let delta=Infinity;
      for(const k of byBone[leg.foot])delta=min(delta,support(v[k]+step,v[k+2])-v[k+1]);
      delta+=.35;
      let bottom=-Infinity;
      for(const k of byBone[leg.foot]){
        v[k]+=step;v[k+1]+=delta;
        bottom=max(bottom,v[k+1]);
      }
      for(const k of byBone[leg.lower]){
        const t=clamp((v[k+1]-start)/(ankle[1]-start));
        v[k]+=step*t;v[k+1]+=delta*t;
      }
      ankle[0]+=step;ankle[1]+=delta;
      leg.landing=bottom-.35;
    }
  }
}

export function ensemble(compact=false,court=buildWorld(compact).court){
  const mesh=new Mesh(compact,false,true),rig=new Skeleton(),cast=[];
  people.forEach((person,i)=>{
    const h=bodyRig(rig,person,i,false);
    dressedBody(mesh,h,!!i);limbs(mesh,rig,h,!!i);
    cast.push(h);
  });
  robots.forEach((info,i)=>{
    const r=bodyRig(rig,info,i+2,true);
    machinery(mesh,rig,r,i);
    cast.push(r);
  });
  const model=mesh.freeze();
  settle(model,cast,rig,court);
  const v=model.vertices;
  // UV islands are assigned by skeleton, so a moving hand crossing another
  // performer can never sample that person's material. Both LODs share UVs.
  for(let k=0;k<v.length;k+=15){
    if((v[k+14]>=cyanLens&&v[k+14]<=beacon)||v[k+14]===spindle||v[k+14]===actuator||v[k+14]>=26)continue;
    const id=v[k+11];
    let x=v[k+6]*1960,y=v[k+7]*700;
    const speaking=cast[0].arms[1];
    if(v[k+14]===cloth&&(id===speaking.upper||id===speaking.fore||v[k+12]===speaking.upper)){
      // The inside of the rolling cuff is entirely cloth, including the
      // part exposed while the forearm rotates back toward the knee.
      const across=x-(787+.298*(y-243));
      y=249+(y-243)*.71;
      x=786+.28*(y-243)+.53*across;
    }
    // The reference has hand and knee overlap. Give the underlying cloth
    // its own island, leaving the articulated digits to carry the skin.
    if(v[k+14]===canvasCloth&&id===v[k+12]){
      if(id===cast[0].root){x=725+(x-724)*.343;y=399+(y-389)*.48}
      if(id===cast[1].root){x=1241+(x-1261)*.195;y=411+(y-396)*.49}
    }
    if((id===cast[0].legs[1].upper||id===cast[0].legs[1].lower||v[k+12]===cast[0].legs[1].upper)&&v[k+14]===cloth){
      // The inner calf runs across the bench in the photographic island.
      // Pull the inner side onto the intact shin and use its centre crease.
      if(v[k+12]===cast[0].legs[1].upper){
        const u=clamp((x-735)/137);
        x=779+84*u-.16*(y-387);
        y=395-26*u+.64*(y-387);
        v[k+14]=canvasCloth;
      }else{
        const blend=clamp((y-371)/32);
        x=846+(x-846)*(.72-.17*blend)-.072*(y-378);
        y=383+(y-383)*.934;
      }
    }
    if(id===cast[1].legs[0].upper||id===cast[1].legs[0].lower||v[k+12]===cast[1].legs[0].upper){
      if(y<490){
        x=1249-(x-1148)*.56-(y-394)*.29;
        y=407+(y-394)*.69;
      }
    }
    if((id===cast[1].arms[0].upper||v[k+12]===cast[1].arms[0].upper)&&v[k+14]===cloth){
      // A continuous wrap retains gradients along the rolled linen. Hard
      // clamping collapsed the outer half of each triangle to a single texel.
      const across=x-(1207-(y-263)*.57);
      y=259+(y-251)*.865;
      const width=.34+.16*clamp((y-260)/43);
      x=1203-(y-259)*.476+width*across;
    }
    // Keep the neck and coat behind the jaw. Neither may borrow the
    // mouth or beard from the atlas when the head turns towards the fire.
    if(id===cast[0].chest&&v[k+14]===skin){
      const w=clamp((229-y)/34);
      x+=w*(724+(x-730)*.65-x);
      y+=w*(206-y)*.19;
    }
    if(id===cast[0].spine&&y<221&&v[k+14]===cloth){
      const d=clamp((221-y)/20);
      x-=d*12*clamp((x-700)/24);
      y+=d*(5+11*clamp((x-690)/38));
    }
    if(id===cast[0].spine&&y>315){
      // Continue the two lapels in the shadow of the moving arm. Keeping
      // left/right coordinates continuous avoids triangles sampling the hem.
      const k=clamp((y-315)/28);
      x+=k*(clamp(x,643,776)-x);
      if(y>342&&x>700&&x<759){
        x=719+(x-730)*.68;y=300+(y-342)*.51;
      }else y=315+15*(1-exp(-(y-315)/19));
    }
    if(id===cast[1].spine&&y>320&&v[k+14]===cloth){
      // Continue the shirt behind the forearms. Keep the entire setting
      // on its original chart, including the row below the pointed stone.
      const centre=clamp((54-abs(x-1253))/23);
      const boundary=320+21*centre;
      x=clamp(x,1214,1328);
      if(y>boundary)y=boundary+(19-12*centre)*(1-exp(-(y-boundary)/25));
    }
    // The rear boot in the source is occluded by a riser. Reuse the
    // matching front shoe with its own fitted instep and toe coordinates.
    if(id===cast[2].legs[1].foot){
      const dx=x-393;
      x=285+dx*1.12;
      y=566+(y-533)*1.05+clamp(dx/51)*14;
    }
    if(id===cast[2].legs[0].foot||id===cast[2].legs[1].foot){
      const toe=clamp((x-294)/53);
      x=clamp(x,268,343);y=clamp(y,575+toe*34,617+toe*3);
    }
    // Lux and Rook clasp their hands above the inside leg. The original
    // thigh islands contain complete fingers. Continue the neighbouring
    // ceramic plate over the hidden surface with a fixed, oblique unwrap.
    if(v[k+14]===shell){
      // The underside of the fingers also overlaps the top of the rear
      // shins. Continue the intact enamel below the kneecap.
      if(id===cast[4].legs[0].lower){x=1395+.79*(x-1402);y=432+.71*(y-400)}
      if(id===cast[5].legs[0].lower){x=1636+.74*(x-1630);y=475+.573*(y-432)}
      const pip=id===cast[3].legs[1].upper;
      const lux=id===cast[4].legs[0].upper;
      const rook=id===cast[5].legs[0].upper;
      if(pip||lux||rook){
        const length=pip?(592-x)/72:lux?(x-1402)/140:(x-1632)/118;
        const radial=(y-(pip?413-14*length:lux?396:428+5*length))/(pip?74:91);
        const a=clamp(.12+length*.71),b=clamp(.5+radial);
        // Give each plate a longitudinal seam and a curved inset. The
        // backing colour is from a clear part of the same chassis family.
        // Save fitted plate coordinates in the spare vertex colour bytes.
        if(pip){
          x=280-113*a;y=395+28*a+40*(b-.5);
        }else{
          x=1744+65*a;y=434+20*a+34*(b-.5);
        }
        v[k+8]=a;v[k+9]=b;v[k+10]=pip?.22:lux?.66:.96;
        v[k+14]=guard;
      }
    }
    const humans=id<cast[2].root;
    const start=humans?1254:id<cast[4].root?0:2790;
    const u=humans?(x-560)/840:(x-(start?1330:0))/630;
    const t=humans?(y-42)/560:(y-40)/630;
    v[k+6]=(start+clamp(u,.001,.999)*(humans?1536:1254))/4044;
    v[k+7]=clamp(t,.001,.999)*(humans?1024:1254)/1254;
  }
  return {model,rig,cast};
}


function buildOrb(rig,compact){
  // A separate hovering scout, articulated on a gimbal with linked side pods.
  const mesh=new Mesh(compact,false,true),base=[46,48,2398];
  const root=rig.joint("Scout.lift",0,base),head=rig.joint("Scout.gimbal",root,base);
  const lens=rig.joint("Scout.optics",head,add(base,[0,-1,-21]));
  const pods=[];
  const part=(b,k,c,p,r,n=20,m=12)=>sphere(mesh,add(base,p),r,k,c,b,n,m);
  sphere(mesh,base,[26.4,23.2,23.6],chrome,0xe0c7a4,head,42,27,p=>{
    const [x,y,z]=sub(p,base);
    return [(1254+900+(x*.849+z*.528)*3.34)/4044,(295+y*3.46)/1254];
  });
  part(head,trim,brass,[0,-1,-14.4],[19.6,15.8,11.6],40,22);
  part(head,gasket,coal,[0,-1,-14.9],[19.25,15.45,11.6],44,22);
  part(head,glass,0x020912,[0,-1,-15.5],[18.45,14.55,11.7],48,26);
  // An offset antenna, split fasteners, sensor window and attitude jets.
  const local=p=>add(base,p);
  band(mesh,local([-12,-17,-6]),local([-20,-26,-12]),1.25,.44,titanium,0xada58b,head,10);
  part(head,amber,0xf79635,[-20,-26,-12],[.65,.65,.65],8,5);
  if(!compact){
    // Two radial service seams follow the ellipsoid. The return leg runs
    // under each turbine housing so the groove has no exposed end cap.
    for(const sign of [-1,1]){
      const path=Array.from({length:25},(_,i)=>{
        const a=-1.65+i*.081,h=.93+.046*sin(2.8*a);
        return local([sign*26.46*sin(h)*cos(a),23.26*sin(a),-23.66*cos(h)*cos(a)]);
      });
      tube(mesh,path,path.map(()=>.09),gasket,0x152025,head,5);
      for(const j of [5,10,17,22]){
        const p=path[j],normal=unit(sub(p,base));
        band(mesh,add(p,mul(normal,-.16)),add(p,mul(normal,.105)),.48,.38,titanium,0x6c6760,head,8);
        band(mesh,add(p,mul(normal,.10)),add(p,mul(normal,.13)),.175,.17,gasket,coal,head,6);
      }
    }
    for(let i=0;i<9;i++){
      const a=TAU*i/9;
      part(head,titanium,0x49372d,[21.91*cos(a),18.85*sin(a),-13.17],[.61,.61,.65],7,5);
    }
    for(const s of [-1,1]){
      for(let j=0;j<3;j++){
        const x=s*(3.1+j*2);
        part(lens,iris,0x18bfdb,[x,6.2,-23.8],[.49,.28,.65],6,4);
      }
      for(let j=0;j<3;j++){
        const a=s*10.3;
        band(mesh,local([a,17.6+j*1.36,-6]),local([a,18.35+j*1.36,-6]),4.4-j*.32,4.4-j*.32,titanium,0x6b5141,root,14);
      }
    }
  }
  // Two recessed trim bands and an equatorial seam in the ceramic casing.
  for(const y of [7.2,13.6,15.5]){
    const radius=Math.sqrt(1-(y/23.2)**2);
    const points=Array.from({length:41},(_,i)=>add(base,[26.48*radius*sin(i*TAU/40),y,23.7*radius*cos(i*TAU/40)]));
    tube(mesh,points,points.map(()=>y===13.6?.63:.33),y===15.5?trim:joint,y===15.5?brass:coal,head,6);
  }
  for(let s of [-1,1]){
    for(let k=0;k<3;k++){
      const y=-2+k*1.7;
      const a=add(base,[s*20.55,y,-14.55]),b=add(base,[s*23.1,y,-11.47]);
      band(mesh,a,b,.51,.45,joint,coal,head,7);
    }
    part(head,trim,brass,[s*19.7,5.3,-14.88],[1.12,1.1,.84],10,6);
  }
  part(root,joint,coal,[0,20,0],[13,5,12]);
  part(root,trim,brass,[0,23,0],[9,2,9]);
  part(root,amber,0xff9a26,[0,24,0],[6.8,2.2,7]);
  for(const sign of [-1,1]){
    const b=rig.joint("Scout.pod."+sign,head,add(base,[sign*22,0,0]));
    pods.push(b);
    opticalUnit(mesh,head,lens,add(base,[sign*7.15,-1,-26.36]),[sign*.158,-.024,-1],6.12,cyanLens,.11);
    for(const [d,r,k,c] of [[22,10.2,joint,coal],[24,9.5,titanium,0x625344],[26.4,7.1,amber,0xfaac3b],[27.7,5.9,joint,coal],[29.25,3.75,titanium,0x403f3c]]){
      part(b,k,c,[sign*d,1,0],[r*.45,r,r]);
    }
    if(!compact){
      const axis=[sign,0,0],at=x=>local([sign*x,1,0]);
      torus(mesh,at(25.6),axis,8.84,.32,gasket,0x101214,b,28,5);
      torus(mesh,at(29.6),axis,3.38,.264,titanium,0xa18a63,b,28,5);
      band(mesh,at(30.32),at(31.02),1.69,1.29,gasket,0x18232a,b,12);
      for(let i=0;i<10;i++){
        const a=i*TAU/10;
        part(b,gasket,0x161c22,[sign*26.21,1+7.99*sin(a),7.99*cos(a)],[.38,.34,.34],6,4);
      }
    }
    part(root,trim,brass,[sign*9,21,-5],[2.6,5.1,2.5]);
    part(root,amber,0xff9930,[sign*9,25,-5],[1.8,2,2]);
  }
  return {base,root,head,lens,pods,model:mesh.freeze()};
}
function approach(a,b,k,dt){return a+(b-a)*(1-exp(-k*dt))}
const ease=x=>x*x*(3-2*x);
const windowAt=(t,period,offset)=>{const p=(t+offset)/period;return p-Math.floor(p);};
function perform(rig,cast,orb,t,dt,gaze,click,focus){
  // Overlapping time scales keep the listeners independent of the speaker
  // and let expressions settle without a shared clip boundary.
  // Match the original speaker's two emphases. Let his arm settle on
  // the knee between them. The quiet margins keep the wrap continuous
  // even as the slower breath and attention tracks change phase.
  const phrase=windowAt(t+.065*sin(t*.74),6.94,0)*6.94;
  const beat=(x,a,b,c,d)=>ease(clamp((x-a)/(b-a)))*ease(clamp((d-x)/(d-c)));
  const present=shift=>beat(phrase-shift,.19,.86,1.69,2.42)
    +.91*beat(phrase-shift,4.96,5.56,5.83,6.51);
  // Aster starts with the palm upright. Her elbow leads the outward
  // sweep, then her wrist rolls into the open pose. She looks around
  // the circle before folding the hand back towards her chin.
  const reply=windowAt(t,6,0)*6;
  const offer=delay=>beat(reply-delay,.31,1.08,4.43,5.57);
  const reachOut=offer(-.07),unfold=offer(.047),spreadPalm=offer(.135);
  const glance=beat(reply,1.96,3.14,4.16,5.35);
  const liftHead=beat(reply,.29,1.19,4.14,5.65);
  const gesture=present(0),palm=present(.066),reach=present(-.071);
  const aside=beat(phrase,.1,.97,3.9,5.22);
  const story=.5+.5*sin(.533*t+1.18*sin(.291*t)+.47);
  const discuss=ease(clamp((story-.25)*1.65));
  const sway=sin(.77*t+sin(.21*t))*.4+sin(1.49*t)*.27;
  for(const a of cast){
    const i=a.index, phase=i*2.41, sign=i===0||i===2||i===3?1:-1;
    const point=a.position;
    const isBot=a.robot;
    const near=focus.inside?exp(-hypot(point[0]*.5+470-focus.x,point[1]*.5+589-focus.y)/147):0;
    a.look=approach(a.look||0,near*.53+(a.attention||0),isBot?5.5:3.5,dt);
    a.attention=(a.attention||0)*exp(-2.3*dt);
    const response=a.look;
    const inhale=sin(t*(1.31+.058*i)+phase+.17*sin(.724*t+phase));
    const nod=bump((windowAt(t,6.76+i*.52,phase)-.47)*14);
    const listening=sin(t*(.61+.017*i)+phase+.85*sin(t*.59+phase));
    const bend=isBot?.42:1;
    rig.move(a.chest,0,-bend*(.8*inhale+.48),-bend*.74*inhale);
    rig.turn(a.spine,bend*(.013*inhale+.009*listening),.011*listening,-sign*bend*(.009*inhale+.008*sway));
    rig.turn(a.chest,bend*.009*inhale,sign*.023*(discuss-.5),sign*.005*sway);
    rig.turn(a.neck,.026*listening+.051*nod,.077*listening+sign*response*.13,sign*(.026*nod+.013*sway));
    rig.turn(a.head,.019*cos(t*1.47+phase)+.073*nod+.044*response*gaze[1],
      sign*(.058*(discuss-.56)+response*(isBot?.21:.065)),sign*(.024*listening+.066*nod-.077*response));
    if(!isBot) {
      rig.turn(a.hairBone,-.008*inhale,.011*cos(.83*t+phase),.011*sin(t*1.84+phase));
      if(i===0){
        rig.turn(a.neck,.027*listening+.044*nod+.041*gesture,
          .046*listening+.117*response+.162*aside,.015*sway-.026*gesture);
        rig.turn(a.head,.03*cos(t*1.47)+.066*nod+.044*response*gaze[1],
          .076*aside+.065*response,.025*listening+.03*nod-.053*response);
      }
      const speech=(i===0?.24*discuss+.76*gesture:1-discuss)*(.34+.3*sin(11*t+phase)+.16*sin(18.8*t));
      rig.turn(a.jaw,-.048*speech,0,sign*.019*speech);
      const blink=windowAt(t+.18*sin(.69*t+i),3.62+i*.91,phase);
      // A short downstroke, a closed interval, then a slower opening.
      // The lid rolls over the cornea. Keep its travel below one ring
      // spacing so the surrounding socket never folds in on itself.
      const offset=(blink-.64)*(3.62+i*.91);
      a.closure=ease(clamp((offset+.094)/.081))*(1-ease(clamp((offset-.015)/.132)));
      for(const b of a.lids)rig.move(b,0,.51*a.closure,-.04-.25*a.closure);
    }else{
      if(i===2){
        // The neck takes the turn first. Divide the yaw across the neck
        // bearing and the head so the collar remains seated on the torso.
        rig.turn(a.spine,.005*inhale,.051*glance,-.063*liftHead+.004*sway);
        rig.turn(a.chest,.008*inhale,.029*glance,-.025*liftHead);
        rig.turn(a.neck,.012*listening,.225*glance+.028*response,
          .077-.147*liftHead+.027*glance);
        rig.turn(a.head,.017*listening+.038*response*gaze[1],
          .257*glance+.065*response+.013*listening,
          .062-.117*liftHead+.028*glance-.045*response);
      }
      const travel=i===3?.172:.026;
      rig.move(a.optic,travel*(sign*.48*listening+.48*gaze[0]),travel*(.27*inhale+.23*gaze[1]),0);
    }
    for(const [j,arm] of a.arms.entries()){
      const gesturing=i===0&&j===1, open=i===2&&j===1;
      const speech=gesturing?1-palm:0;
      const flex=gesturing||open?.052*sway-.13*response:0;
      rig.turn(arm.clavicle,.004*inhale,0,-.008*inhale*sign);
      rig.turn(arm.upper,gesturing?-.06*speech:.009*listening,-.05*speech,
        .066*speech+flex*.21-.011*inhale);
      rig.turn(arm.fore,.02*speech,.035*speech+flex*.4,(gesturing?.394:.53)*speech+flex+.007*listening);
      rig.turn(arm.hand,.046*listening+.055*speech,-.09*speech,
        gesturing?-.107-.157*speech+flex*.38:flex*.78+.088*speech+.022*sin(t*1.74+phase));
      if(open){
        const arc=4*unfold*(1-unfold);
        rig.turn(arm.clavicle,.009*inhale,-.014*reachOut,.006*reachOut);
        rig.turn(arm.upper,-.066*reachOut,-.008*reachOut,.041*reachOut-.019*arc);
        rig.turn(arm.fore,-.04*unfold,.027*unfold,
          -.125+.485*unfold-.023*arc+.009*listening+flex*.21);
        rig.turn(arm.hand,.087-.376*spreadPalm+.021*inhale,
          .042+.048*spreadPalm,-.342+.567*spreadPalm-.076*arc+.011*listening);
      }
      if(gesturing){
        // Rest angles are fitted in joint space to the wrist and fingertip
        // landmarks. Protract the shoulder before unwinding the forearm,
        // then let the palm and fingers arrive a few frames later.
        const rest=1-reach,fold=1-gesture;
        const accent=.052*sin(phrase*5.12+.16)*gesture;
        const lift=sin(PI*present(-.026));
        rig.move(arm.clavicle,1.38*rest,-3.6*rest-1.9*lift,-34.4*rest-6.9*lift);
        rig.turn(arm.upper,-.0754*rest-.031*lift+.011*inhale,.023*rest-.031*reach,
          -.0209*rest-.016*reach-.007*inhale);
        rig.turn(arm.fore,.4142*fold-.013*lift+.022*gesture,.6146*fold-.027*gesture,
          -1.0291*fold-.029*gesture+accent+gesture*flex*.48);
        rig.turn(arm.hand,.2134*speech+.039*listening,1.39*speech-.091*palm,
          -.7393*speech-.066*palm+.64*accent);
      }
      for(const [f,[p,q]] of arm.fingers.entries()){
        if(isBot){
          const curl=open?(.178+.026*f)*(1-spreadPalm)-.036*spreadPalm
            +.025*sin(t*1.57+phase+f*.32):.021*sin(t*1.57+phase+f*.32);
          rig.turn(p,curl*.6,0,curl*(f?1:-1));
          rig.turn(q,curl*.68,0,.48*curl);
        }else{
          const [x,y,z]=arm.flexion[f];
          const wave=sin(t*1.57+phase+.35*f),tension=(f?.29+.11*f:.43);
          const bend=tension*(.061+.103*listening+.146*speech+.041*wave)*(gesturing&&!f?.46:1);
          const spread=(gesturing?.018:.008)*wave;
          rig.turn(p,x*bend*.42,y*bend*.42,z*bend*.42+spread*(f?1:-1));
          rig.turn(q,x*bend*.78,y*bend*.78,z*bend*.78+spread*.31);
        }
      }
    }
  }
  const hover=sin(t*1.72+.42*sin(.5*t));
  rig.move(orb.root,4.7*sin(t*1.12)+gaze[0]*3.4,6.6*hover+2.7*sin(t*.68)-click*12+gaze[1]*1.9,6*sin(t*.84));
  rig.turn(orb.head,.065*sin(t*1.52)-gaze[1]*.16,.46+.36*sin(.74*t+.47*sin(t*1.31))-gaze[0]*.41,.055*hover-.175*click);
  rig.move(orb.lens,gaze[0]*.085,gaze[1]*.072,-click*.07);
  orb.pods.forEach((b,i)=>rig.turn(b,t*.59+.4*hover,0,(i*2-1)*click*.36));
  return rig.solve();
}
export function buildActors(compact=false,court){
  const {model,cast,rig}=ensemble(compact,court),orb=buildOrb(rig,compact);
  return bindActors({model,cast,rig,orb});
}

// Worker messages retain the bone data and typed arrays. Restore the rig's
// methods locally so no animation frame or input has to cross threads.
export function bindActors({model,cast,rig,orb}){
  if(!(rig instanceof Skeleton))rig=Object.assign(new Skeleton(),rig);
  const closure=new Float32Array(2);
  const jawCentre=new Float32Array(3),scoutLamp=new Float32Array(3),chin=P([750,196,2574]);
  return {model,cast,rig,orb,jawCentre,scoutLamp,closure,
    animate(t,dt,gaze,click,focus){
      const pose=perform(rig,cast,orb,t,dt,gaze,click,focus);
      closure[0]=cast[0].closure;closure[1]=cast[1].closure;
      for(let i=0;i<3;i++){
        const k=12*orb.head+i*4;
        scoutLamp[i]=pose[k]*orb.base[0]+pose[k+1]*(orb.base[1]+12)+pose[k+2]*(orb.base[2]-17)+pose[k+3];
        const j=12*cast[0].jaw+i*4;
        jawCentre[i]=pose[j]*chin[0]+pose[j+1]*chin[1]+pose[j+2]*chin[2]+pose[j+3];
      }
      return pose;
    },
    attend(x,y){
      for(const a of cast){
        const [u,v]=a.position;
        a.attention=min(1.2,(a.attention||0)+.16+.94*exp(-hypot(470+u*.5-x,585+v*.5-y)/214));
      }
    }};
}
