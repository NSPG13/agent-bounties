#!/usr/bin/env node
// Adds the two guinea pigs to the footer river (owner, Dec 31): node docs/design/footer-river/build-guinea-pigs.cjs
// One hops across on stones, leaves prints that fade from the back and turns around facing us; the other pulls whole leaves
// off the plant that was already in the drawing. The line art comes from river-*-base.svg, next to this file.
// All movement is CSS keyframes inside the SVG, because the footer shows it as an image and an image runs no script. The poses
// are drawn one by one (side, two for the jump, three-quarter and front), so nothing is flipped like paper.
"use strict";
const fs=require("node:fs"),path=require("node:path"),BG="#173322",f=n=>+n.toFixed(2);
const DRAWINGS={
  wide:{S:.68,stones:[[596,796,74],[776,852,78]],bank:x=>731-(x-430)*.03,land:x=>918-(x-960)*.17,
    from:318,edge:436,touch:1010,visit:1142,leave:1000,back:430,step:27,
    eats:{x:1328,y:837,r:-15},plant:[1440,807],leaf:[1451,791],leafAngle:0,plantPath:'<path d="M1440 807',
    soil:["C1252 868 1305 786 1415 802","C1228.9 865.6 1267.2 831.5 1319.7 812.3"],
    marks:"M1052 932Q1086 924 1120 926M1196 904Q1226 896 1250 896",tufts:[[1268,884,.75],[944,934,.6]]},
  phone:{S:.86,stones:[[302,1164,78],[446,1254,80]],bank:x=>1088-(x-110)*.1,land:x=>1396-(x-600)*.06,
    from:104,edge:178,touch:604,visit:676,leave:600,back:168,step:32,
    eats:{x:784,y:1246,r:-10},plant:[928,1223],leaf:[941,1199],leafAngle:6,plantPath:'<path d="M928 1223',
    soil:["1272S814 1194 976 1209","1272C766 1273.5 790.5 1254 822.7 1236"],
    marks:"M800 1420Q840 1410 880 1413M880 1340Q920 1330 956 1332",tufts:[[842,1312,.8],[448,1424,.85]]},
};
const fill=d=>`<path d="${d}" fill="${BG}" stroke="none"/>`,eye=(x,y=-74)=>`<circle class="eye" style="transform-origin:${x}px ${y}px" cx="${x}" cy="${y}" r="6.5" fill="#8ccd69" stroke="none"/>`;
const foot=(x,c='')=>`<path ${c?`class="${c}" `:''}d="M${x} -5Q${x+1} 5 ${x+16} 4"/>`;
const SIDE='M-98 -20C-120 -66 -90 -110 -36 -113C-2 -115 14 -102 36 -106C64 -113 96 -100 109 -74C117 -56 108 -43 90 -41C80 -30 70 -16 58 -6C10 -1 -50 -1 -86 -5Z';
const sideLines='<path d="M-26 -3C-60 -2 -82 -2 -94 -14C-124 -56 -98 -110 -36 -113C-2 -115 14 -102 36 -106C64 -113 96 -100 109 -74C117 -56 108 -42 88 -41C80 -28 70 -12 54 -5C36 -2 18 -2 4 -2"/><path d="M-70 -62C-44 -66 -28 -46 -36 -22"/><path class="ear" d="M46 -104C18 -106 2 -90 4 -64C30 -64 48 -80 46 -104Z"/>';
const side=`${foot(-46,'l1')}${foot(34,'l2')}${fill(SIDE)}${sideLines}${eye(80)}${foot(-72,'l2')}${foot(54,'l1')}`;
const JUMP='M-104 -28C-124 -62 -100 -102 -46 -107C-8 -110 14 -99 38 -105C66 -113 98 -101 112 -77C120 -59 112 -46 92 -44C84 -33 74 -23 60 -17C20 -6 -60 -8 -104 -28Z';
const jump=(ear,legs)=>`${legs[0]}${fill(JUMP)}<path d="${JUMP}"/><path d="M-76 -60C-50 -64 -34 -46 -42 -24"/><path d="${ear}"/>${eye(82,-76)}${legs[1]}`;
const up=jump('M44 -103C22 -118 -8 -112 -22 -92C0 -80 28 -84 44 -103Z',['<path d="M-88 -16Q-108 2 -132 4M48 -14Q66 -4 82 -10"/>','<path d="M-74 -14Q-96 10 -122 16M64 -20Q82 -14 98 -22"/>']);
const down=jump('M46 -103C30 -124 2 -128 -14 -116C-2 -98 22 -92 46 -103Z',['<path d="M-70 -10Q-62 4 -46 4M52 -14Q66 2 72 16"/>','<path d="M-86 -14Q-80 2 -62 4M66 -20Q82 -6 90 10"/>']);
const Q='M-78 -8C-106 -50 -86 -106 -38 -112C-20 -115 -6 -111 6 -112C22 -123 50 -123 70 -109C93 -92 99 -66 91 -48C85 -34 71 -28 60 -26C56 -14 48 -4 36 -2C0 2 -50 2 -78 -8Z';
const quarter=`${foot(20)}${fill(Q)}<path d="${Q}"/><path d="M-60 -58C-36 -60 -24 -42 -33 -18"/><path d="M22 -112C-2 -114 -18 -97 -18 -72C6 -72 24 -88 22 -112ZM66 -110C84 -112 98 -101 101 -83C86 -80 70 -91 66 -110Z"/>${eye(34,-78)}${eye(76,-76)}<path d="M52 -57Q58 -50 65 -57"/>${foot(-62)}${foot(42)}`;
const F='M-58 -6C-78 -42 -70 -101 -34 -116C-12 -124 12 -124 34 -116C70 -101 78 -42 58 -6C30 2 -30 2 -58 -6Z';
const front=`${fill(F)}<path d="${F}"/><path d="M-32 -114C-56 -120 -78 -102 -80 -78C-58 -76 -36 -90 -32 -114ZM32 -114C56 -120 78 -102 80 -78C58 -76 36 -90 32 -114Z"/>${eye(-26,-76)}${eye(26,-76)}<path d="M-7 -56Q0 -48 7 -56M0 -52V-44"/><path d="M-34 -2Q-32 7 -14 4M34 -2Q32 7 14 4"/>`;
const views={side,up,down,quarter,front};
function build(name){
const o=DRAWINGS[name],S=o.S,W=f(6.6/S),base=fs.readFileSync(path.join(__dirname,`river-${name}-base.svg`),"utf8");
const swap=(text,a,b)=>{if(text.split(a).length!==2)throw Error(`${name}: ${a} must appear once`);return text.replace(a,b);};
let river=swap(base,o.plantPath,o.plantPath.replace("<path","<path class=\"plant\""));
river=swap(river,o.soil[0],o.soil[1]);
// ---- the loop
const {land,bank,stones}=o; // it lands on the soil in front of the bank line, not on the line
let t=0,x=o.from,y=bank(318),d=1,trav=0,last=0,foots=1;const out=[],prints=[],hits=[[],[]];
const push=o=>out.push({t,x,y,d,h:0,rot:0,ox:-66,oy:0,sx:1,sy:1,view:'side',ph:trav/(38.2*S)*Math.PI,...o});
const ease=k=>k*k*(3-2*k);
const mark=(px,py,both)=>{for(const k of both?[-1,1]:[foots])prints.push({x:px,y:py+k*5,t,d});foots=-foots;};
function pause(T,kind){const t0=t;for(let i=1,n=Math.ceil(T/.08);i<=n;i++){const u=T*i/n,e=ease(Math.min(1,u/.35,(T-u)/.35));t=t0+u;const br=1+.012*Math.sin(u*5);
  push(kind==='sniff'?{rot:e*(5+2*Math.sin(u*17)),sy:br}:kind==='look'?{rot:e*(-13+1.2*Math.sin(u*6)),sy:br}:{sy:br});}}
function walk(to,ground,speed=52){const t0=t,x0=x,D=Math.abs(to-x),T=D/speed+.25;d=Math.sign(to-x);
  for(let i=1,n=Math.ceil(T/.08);i<=n;i++){const k=ease(i/n)*.35+i/n*.65,nx=x0+(to-x0)*k;t=t0+T*i/n;trav+=Math.abs(nx-x);x=nx;y=ground(x);
    while(trav-last>o.step){last+=o.step;mark(x-d*56*S,ground(x)+6);}
    const p=trav/(38.2*S)*Math.PI;push({h:Math.abs(Math.sin(p))*3,rot:1.6*Math.sin(p+.8),ox:0,sx:1+.018*Math.sin(2*p),sy:1-.018*Math.sin(2*p)});}}
function hop(tx,ty,high,stone,T=.5){
  let t0=t;const C=.26; // gathers itself
  for(let i=1;i<=6;i++){const k=ease(i/6);t=t0+C*i/6;push({ph:Math.PI/2,sx:1+.09*k,sy:1-.2*k,rot:4*k,ox:-40});}
  t0=t;const x0=x,y0=y,dir=Math.sign(tx-x);d=dir;
  for(let i=1;i<=13;i++){const k=i/13;t=t0+T*k;x=x0+(tx-x0)*k;y=y0+(ty-y0)*k;
    // leaves the ground nose first, evens out at the top and comes down on the front feet
    const v=1-2*k,str=Math.sin(k*Math.PI);
    push({h:4*high*k*(1-k),rot:-21*v*(k<.5?1:.95),ox:0,oy:-50,sx:1+.1*str,sy:1-.05*str,view:k<.56?'up':'down'});}
  if(stone!==undefined)hits[stone].push(t);
  t0=t;mark(x-dir*30,y+(stone===undefined?6:4),true);
  for(const [u,sy,r] of [[.05,.86,9],[.11,.78,5],[.2,.9,-1],[.3,1.05,-3],[.4,.98,0],[.48,1,0]]){t=t0+u;push({ph:Math.PI/2,sx:1+(1-sy)*.55,sy,rot:r,ox:30});}
  trav=last=0;}
function turn(){const t0=t;const T=.23;
  // looks back, faces us, looks the other way: four drawn poses with a small lift in between
  const seq=[['quarter',d,5],['front',d,9],['quarter',-d,5]];
  for(let i=1;i<=3;i++){t=t0+.05*i;push({sy:1-.04*i,sx:1+.02*i,rot:1.5*i});}
  seq.forEach(([view,dir,h],i)=>{for(const u of [.02,.5,.98]){t=t0+.17+T*(i+u);push({view,d:dir,h:h*Math.sin(Math.PI*(i+u)/3),sy:i===1?1.02:1,ox:0});}});
  d=-d;t=t0+.17+T*3+.02;push({sy:.94,sx:1.03,rot:2});t+=.12;push({});trav=last=0;}
push({});
const [s0,s1]=stones,high=S/.68;
pause(.5);walk(o.edge,bank);pause(.55,'look');
hop(s0[0],s0[1]-6,50*high,0,.46);pause(.35);
hop(s1[0],s1[1]-6,54*high,1,.48);pause(.7,'sniff');
hop(o.touch,land(o.touch),66*high,undefined,.56);pause(.25);walk(o.visit,land);pause(1.7,'sniff');turn();
pause(.3);walk(o.leave,land);pause(.35,'look');
hop(s1[0],s1[1]-6,66*high,1,.56);pause(.3);
hop(s0[0],s0[1]-6,54*high,0,.48);pause(.45,'look');
hop(o.back,bank(o.back),50*high,undefined,.46);pause(.2);walk(o.from,bank);pause(.8,'sniff');turn();
const T=t,pc=v=>f(v/T*100)+'%';
const keys=fn=>{let k='',prev,skip;out.forEach((s,i)=>{const v=fn(s);if(v===prev&&i<out.length-1){skip=s;return;}if(skip)k+=`${pc(skip.t)}{${prev}}`;k+=`${pc(s.t)}{${v}}`;prev=v;skip=null;});return k;};
const an=(sel,n,k,e='linear')=>`${sel}{animation:${n} ${f(T)}s ${e} infinite}@keyframes ${n}{${k}}\n`;
// The side a guinea pig faces changes at once, in the middle of the front view: never a squeeze from right to left.
let css=an('.walker','cw',keys(s=>`transform:translate(${f(s.x)}px,${f(s.y-s.h)}px)`))+an('.dir','cd',keys(s=>`transform:scale(${f(s.d*S)},${S})`),'step-end')
 +an('.pose','cp',keys(s=>`transform:translate(${s.ox}px,${s.oy}px) rotate(${f(s.rot)}deg) translate(${-s.ox}px,${-s.oy}px) scale(${f(s.sx)},${f(s.sy)})`));
for(const v in views)css+=an('.v-'+v,'v'+v,keys(s=>`visibility:${s.view===v?'visible':'hidden'}`),'step-end')+(v==='side'?'':`.v-${v}{visibility:hidden}\n`);
const legs=g=>s=>`transform:translate(${f(10*g*Math.sin(s.ph))}px,${f(-3-3*g*Math.cos(s.ph))}px)`;
css+=an('.v-side .l1','cl',keys(legs(1)))+an('.v-side .l2','cm',keys(legs(-1)));
css+=`.walker{transform:translate(${stones[0][0]}px,${stones[0][1]-6}px)}.dir{transform:scale(${S},${S})}\n`;
const stay=1.9,w=v=>f(v/T*100);
css+=`.print{animation:prt ${f(T)}s linear infinite;opacity:0}@keyframes prt{0%{opacity:0}${w(.1)}%{opacity:1}${w(stay)}%{opacity:1}${w(stay+1.2)}%,100%{opacity:0}}\n`;
// Each stone gives a little under the weight and sends out a ring.
hits.forEach((h,i)=>{let a='0%{transform:none}',b='0%{opacity:0;transform:scale(.6)}';for(const v of h.sort((p,q)=>p-q)){a+=`${pc(v)}{transform:none}${pc(v+.12)}{transform:translateY(5px)}${pc(v+.5)}{transform:none}`;b+=`${pc(v)}{opacity:0;transform:scale(.6)}${pc(v+.05)}{opacity:1;transform:scale(.7)}${pc(v+1.1)}{opacity:0;transform:scale(1.35)}${pc(v+1.12)}{opacity:0;transform:scale(.6)}`;}
  css+=an('.st'+i,'st'+i,a+'100%{transform:none}')+an('.rg'+i,'rg'+i,b+'100%{opacity:0;transform:scale(.6)}')+`.rg${i}{opacity:0;transform-origin:${stones[i][0]}px ${stones[i][1]+18}px}\n`;});
const marks=prints.map(p=>`<g transform="translate(${f(p.x)} ${f(p.y)}) rotate(${p.d<0?180:0})"><g class="print" style="animation-delay:${f(p.t-T)}s"><ellipse rx="6.4" ry="4"/><circle cx="9.8" cy="-3.4" r="2.2"/><circle cx="9.8" cy="3.4" r="2.2"/></g></g>`).join('');
const stone=([sx,sy,r],i)=>`<ellipse class="rg${i}" cx="${sx}" cy="${sy+18}" rx="${r+22}" ry="15" stroke-width="5"/><g class="st${i}"><path fill="${BG}" d="M${sx-r} ${sy+16}C${f(sx-r*.86)} ${sy-4} ${f(sx-r*.5)} ${sy-9} ${f(sx-r*.1)} ${sy-8}S${f(sx+r*.8)} ${sy-6} ${sx+r} ${sy+16}Z"/></g><path d="M${sx-r-30} ${sy+30}Q${sx} ${sy+38} ${f(sx+r*.7)} ${sy+29}" stroke-width="5"/>`;
const tuft=(a,b,s=1)=>`<path d="M${a} ${b}q-3 ${f(-18*s)} -14 ${f(-30*s)}M${a+4} ${b}q1 ${f(-24*s)} 6 ${f(-40*s)}M${a+9} ${b}q6 ${f(-16*s)} 18 ${f(-24*s)}"/>`;
// ---- the one that eats. The leaf is on the plant or in its mouth, never in both.
const E=o.eats,[px,py]=o.plant,[lx,ly]=o.leaf,k=S/.68;
const plantLeaf=`<g class="plant"><g class="leaf"><g transform="translate(${lx} ${ly}) rotate(${o.leafAngle}) scale(${f(k)})"><path d="M0 0Q-27 13 -59 -7Q-27 -25 0 0ZM0 0L-35 -6" stroke-width="${f(6/k)}"/></g></g></g>`;
const mouth=`<g transform="translate(94 -53) rotate(20)"><g class="pull"><path fill="${BG}" d="M0 0Q36 -34 80 -6Q38 24 0 0ZM80 -6L94 -4M80 -6L34 -4"/></g></g>`;
// Head, body, ear and front feet are separate pieces: the body leads, the head follows and the ear arrives last.
const eaterBody=`${fill('M-98 -20C-120 -66 -90 -110 -36 -113C-14 -114 4 -108 30 -104L86 -42C80 -24 66 -10 58 -6C10 -1 -50 -1 -86 -5Z')}<path d="M-26 -3C-60 -2 -82 -2 -94 -14C-124 -56 -98 -110 -36 -113C-14 -114 6 -109 26 -104M85 -40C79 -26 67 -10 54 -5C36 -2 18 -2 4 -2"/><path d="M-70 -62C-44 -66 -28 -46 -36 -22"/>${foot(-76)}`;
const eaterHead=`${mouth}${fill('M10 -104C22 -104 28 -105 36 -106C64 -113 96 -100 109 -74C117 -56 108 -42 88 -41C81 -30 75 -22 68 -16L40 -22L6 -62Z')}<path d="M22 -104C26 -104 30 -105 36 -106C64 -113 96 -100 109 -74C117 -56 108 -42 88 -41C82 -32 77 -25 71 -19"/><g class="earlag"><path class="ear" d="M46 -104C18 -106 2 -90 4 -64C30 -64 48 -80 46 -104Z"/></g>${eye(80)}`;
const eater=`<g transform="translate(${E.x} ${E.y}) rotate(${E.r}) scale(${S})" stroke-width="${W}"><g class="lean"><g class="breath">${eaterBody}<g class="nod"><g class="grind">${eaterHead}</g></g></g></g><g class="paw">${foot(50)}</g></g>`;
const kf=(name,dur,steps,e='ease-in-out')=>`animation:${name} ${dur}s ${e} infinite}@keyframes ${name}{${steps}}`;
// 9 s: smells the leaf, bites, pulls until it comes off, falls back a little, chews and swallows, looks up, shifts its weight.
const chews=Array.from({length:35},(_,i)=>{const k=19+i*1.25,m=i%4;return `${f(k)}%{transform:translate(${[0,1.6,0,-1.4][m]}px,${[0,1.5,3,1.5][m]}px)}`;}).join('');
css+=`.lean{transform-origin:-70px 0;${kf('lean',9,'0%{transform:none}3%{transform:translateX(5px) rotate(1deg)}7.5%{transform:translateX(12px) rotate(-1deg)}8.8%{transform:translateX(11px) rotate(-1deg) scale(1.01,.99)}10.4%{transform:translateX(7px) rotate(.5deg) scale(1.03,.97)}12.6%{transform:translateX(-22px) rotate(-7deg) scale(.97,1.03)}15%{transform:translateX(-13px) rotate(1.5deg) scale(1.03,.96)}18%{transform:translateX(-15px) rotate(-1deg)}30%{transform:translateX(-14px) rotate(.8deg)}42%{transform:translateX(-15px) rotate(-1deg)}54%{transform:translateX(-13px) rotate(.8deg)}63%{transform:translateX(-14px)}70%{transform:translateX(-12px) rotate(-4deg) scale(.99,1.02)}79%{transform:translateX(-11px) rotate(-3deg)}85%{transform:translateX(-6px) rotate(1deg) scale(1.02,.98)}92%{transform:translateX(-1px)}100%{transform:none}')}
.breath{transform-origin:-10px 0;animation:breath 1.5s ease-in-out infinite alternate}@keyframes breath{to{transform:scale(1.012,.982)}}
.nod{transform-origin:26px -58px;${kf('nod',9,'0%{transform:rotate(0deg)}2%{transform:rotate(5deg)}3.6%{transform:rotate(1deg)}5.2%{transform:rotate(5deg)}7.8%{transform:rotate(1deg)}9.2%{transform:rotate(3deg)}10.4%{transform:rotate(5deg)}12.8%{transform:rotate(-11deg)}15.4%{transform:rotate(5deg)}18%{transform:rotate(-2deg)}22%{transform:rotate(1deg)}23.4%{transform:rotate(-6deg)}25.5%{transform:rotate(3deg)}31%{transform:rotate(2deg)}32.6%{transform:rotate(-6deg)}34.8%{transform:rotate(3deg)}41%{transform:rotate(1deg)}42.4%{transform:rotate(-6deg)}44.6%{transform:rotate(3deg)}50%{transform:rotate(1deg)}51.6%{transform:rotate(-7deg)}54%{transform:rotate(4deg)}61%{transform:rotate(2deg)}64%{transform:rotate(8deg)}67%{transform:rotate(-4deg)}71%{transform:rotate(-12deg)}73%{transform:rotate(-9deg)}75%{transform:rotate(-12deg)}79%{transform:rotate(-10deg)}84%{transform:rotate(4deg)}88%{transform:rotate(7deg)}94%{transform:rotate(2deg)}100%{transform:rotate(0deg)}')}
.grind{animation:grind 9s linear infinite}@keyframes grind{0%,18%{transform:none}${chews}63%,100%{transform:none}}
.earlag{transform-origin:46px -104px;${kf('earlag',9,'0%,9%{transform:none}11%{transform:rotate(-12deg)}13.4%{transform:rotate(-26deg)}16%{transform:rotate(16deg)}18.5%{transform:rotate(-8deg)}21%,63%{transform:none}67%{transform:rotate(9deg)}72%{transform:rotate(16deg)}80%{transform:rotate(10deg)}86%{transform:rotate(-8deg)}91%,100%{transform:none}')}
.paw{${kf('paw',9,'0%,10%{transform:none}11.6%{transform:translate(-6px,-9px)}13%{transform:translate(-14px,0)}80%{transform:translate(-14px,0)}82.5%{transform:translate(-7px,-9px)}85%,100%{transform:none}')}
.leaf{transform-origin:${lx}px ${ly}px;animation:leaf 9s linear infinite}@keyframes leaf{0%,10.4%{transform:scale(1);opacity:1}10.5%,60%{transform:scale(.05);opacity:0}60.1%{transform:scale(.05);opacity:1}97%,100%{transform:scale(1);opacity:1}}
.pull{${kf('pull',9,'0%,10.4%{transform:none;opacity:0;animation-timing-function:step-end}10.5%,22%{transform:none;opacity:1}24.5%,31.4%{transform:translateX(-22px) rotate(4deg)}34%,41%{transform:translateX(-42px) rotate(-3deg)}43.6%,50.2%{transform:translateX(-62px) rotate(3deg)}53%,58%{transform:translateX(-80px);opacity:1}61%{transform:translateX(-102px);opacity:1}61.1%,100%{transform:translateX(-102px);opacity:0}')}
.plant{transform-origin:${px}px ${py}px;${kf('plant',9,'0%,7.8%{transform:none}10.4%{transform:rotate(-8deg)}12%{transform:rotate(7deg)}14%{transform:rotate(-5deg)}16.2%{transform:rotate(3deg)}18.4%{transform:rotate(-1.5deg)}21%,100%{transform:none}')}
.ear{animation:ear 5s ease-in-out infinite;transform-origin:46px -104px}@keyframes ear{0%,88%,100%{transform:none}92%{transform:rotate(-14deg)}96%{transform:rotate(7deg)}}
.eye{animation:blink 4.6s linear infinite}@keyframes blink{0%,95%,100%{transform:none}97%{transform:scaleY(.1)}}\n`;
const still=`@media (prefers-reduced-motion:reduce){*{animation:none!important}.pull{opacity:0}}`;
const art=`${plantLeaf}${stones.map(stone).join("")}<path d="${o.marks}" stroke-width="5"/>
<g fill="#8ccd69" stroke="none">${marks}</g>${eater}
<g class="walker" stroke-width="${W}"><g class="dir"><g class="pose">${Object.entries(views).map(([v,d])=>`<g class="v-${v}">${d}</g>`).join("")}</g></g></g>${o.tufts.map(v=>tuft(...v)).join("")}`;
// The base keeps its own water styles; these go after them.
return swap(swap(river,"</style>",`${css}${still}\n  </style>`),"</svg>",`<g stroke="#8ccd69">${art}</g>\n</svg>`);
}
module.exports={build,DRAWINGS};
if(require.main===module)for(const name of Object.keys(DRAWINGS)){const out=path.join(__dirname,`../../../site/assets/ornaments/river-${name}.svg`);fs.writeFileSync(out,build(name));console.log(name,fs.statSync(out).size);}
