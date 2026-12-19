// WebGL 2. All geometry (including the skinned cast) shares one camera.
// Angles orbit a point inside the hall. The hero only uses the central few
// degrees. The review controls allow closer inspection of the geometry.
const common=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D arcade, tailor, grain, atmosphere, mirrorMap, stoneMap, frondMap, valley, footprint;
uniform highp sampler2DShadow shadowMap,canopyMap;
uniform vec3 flameEye,scoutLamp;
uniform vec4 visitorLight;
const vec3 opening=vec3(-.367466,-.835148,.409223);
vec3 skyCoord(vec3 p){
  vec2 xy=vec2(p.x-.44*(p.y-140.),p.z-2310.+.49*(p.y-140.));
  return vec3(.5+xy/vec2(1740.,1360.),(p.y+660.)*.001);
}
uniform vec4 crop, lens;
uniform vec3 camera;
uniform float t,fire,pulse,mode,reflected,breakAge;
uniform vec4 fracture;
const vec2 frame=vec2(1920.,1080.),origin=vec2(950.,660.);
const float f=2280.;
const vec3 hearth=vec3(0.,150.,2280.);
const vec3 torch=vec3(1.,.415,.12);
const vec3 blue=vec3(.145,.62,.86);
const vec3 moon=vec3(.34,.55,.79);
float sq(float a){return a*a;}
float bell(vec2 p){return exp(-dot(p,p));}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float noise(vec2 p){return texture(grain,p/256.).r;}
vec2 shot(vec3 p){return p.xy*f/p.z+origin;}
vec3 viewAt(vec3 p) {
  vec3 q=p-vec3(0.,40.,2380.);
  q.xz=mat2(lens.x,lens.y,-lens.y,lens.x)*q.xz;
  q.yz=mat2(lens.z,lens.w,-lens.w,lens.z)*q.yz;
  return q+vec3(0.,40.-camera.z*.128,2380.-camera.z);
}
vec4 screen(vec3 eye){
  vec2 xy=((shot(eye)-crop.xy)/crop.zw)*vec2(2.,-2.)+vec2(-1.,1.);
  return vec4(xy*eye.z,eye.z-160.,eye.z);
}
vec4 project(vec3 world){
  if(reflected>0.)world.y=482.-world.y;
  return screen(viewAt(world));
}
vec3 specular(vec3 n,vec3 v,vec3 l,float rough,vec3 f0){
  vec3 h=normalize(v+l);
  float nl=clamp(dot(n,l),0.,1.),nv=clamp(dot(n,v),.001,1.);
  float nh=clamp(dot(n,h),0.,1.),vh=clamp(dot(v,h),0.,1.);
  float a=sq(sq(rough));
  float D=a/(3.14159*sq(nh*nh*(a-1.)+1.));
  float G=.5/max(.001,nl*sqrt(nv*nv*(1.-a)+a)+nv*sqrt(nl*nl*(1.-a)+a));
  vec3 F=f0+(1.-f0)*pow(1.-vh,5.);
  return F*D*G*nl;
}
vec3 shoulder(vec3 c){
  return mix(c,.78+.22*(1.-exp(-max(c-.78,0.)/.22)),step(.78,c));
}
`;
const attribs=`
invariant gl_Position;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 coords;
layout(location=3) in vec4 albedo;
out vec2 openness;
vec2 decodeAccess(){
  float bits=floor(albedo.a*255.+.5);
  vec2 weights=vec2(mod(bits,16.),floor(bits/16.))/15.;
  return weights*weights;
}
layout(location=4) in vec4 skin;
out vec3 world,N,base;
out vec2 uv;
flat out int kind;
`;
const inputs=`
in vec3 world,N,base;
in vec2 openness;
in vec2 uv;
flat in int kind;
out vec4 result;
uniform vec2 outputScale;
uniform float pageGrade;
vec3 observer(){
  vec3 eye=flameEye;
  if(reflected>0.)eye.y=482.-eye.y;
  return normalize(eye-world);
}
// A small rotated PCF kernel keeps contact tight and the outer edge soft.
// Both light views are fixed in world space, independent of the camera.
float skyVisibility(vec3 p,vec3 n){
  vec3 q=skyCoord(p+n*1.42);
  float edge=max(abs(q.x-.5),abs(q.y-.5));
  if(edge>.499||q.z>=1.||q.z<=0.)return 1.;
  q.z-=.00155+.0025*(1.-abs(dot(n,opening)));
  vec2 s=1./vec2(textureSize(canopyMap,0));
  float visibility=.32*texture(canopyMap,q);
  visibility+=.17*texture(canopyMap,q+vec3(s*vec2(-1.35,.63),0.));
  visibility+=.17*texture(canopyMap,q+vec3(s*vec2(1.35,-.63),0.));
  visibility+=.17*texture(canopyMap,q+vec3(s*vec2(.63,1.35),0.));
  visibility+=.17*texture(canopyMap,q+vec3(s*vec2(-.63,-1.35),0.));
  return mix(visibility,1.,smoothstep(.43,.498,edge));
}
float fireVisibility(vec3 toFire,vec3 n){
  float dist=length(toFire);
  if(dist<124.||dist>957.)return 1.;
  vec3 d=-toFire/dist;
  if(d.z<-.86)return 1.;
  vec2 uv=.5+d.xy*vec2(.305,.69)/(1.+d.z);
  float edge=max(abs(uv.x-.5),abs(uv.y-.5));
  if(edge>.5)return 1.;
  vec3 q=vec3(uv,(dist-5.-5.*(1.-abs(dot(n,d))))/940.);
  vec2 s=1./vec2(textureSize(shadowMap,0));
  float vis=texture(shadowMap,q+vec3(s*vec2(-1.3,.39),0.));
  vis+=texture(shadowMap,q+vec3(s*vec2(1.3,-.39),0.));
  vis+=texture(shadowMap,q+vec3(s*vec2(.39,1.3),0.));
  vis+=texture(shadowMap,q+vec3(s*vec2(-.39,-1.3),0.));
  return mix(vis*.25,1.,max(smoothstep(.455,.5,edge),smoothstep(881.,957.,dist)));
}
// Moving lamps illuminate the actual surface. Diffuse response and the
// reflected streak have distinct lobes on cloth, wax, skin and hard chrome.
vec3 glancingLight(vec3 c,vec3 n,vec3 v,float coat){
  vec3 target=visitorLight.xyz-world;
  float r2=max(1.,dot(target,target));
  vec3 l=target*inversesqrt(r2);
  float key=max(0.,dot(n,l));
  float gloss=pow(max(0.,dot(n,normalize(v+l))),mix(13.,64.,coat));
  float contact=visitorLight.w*(.83+1.44*pulse)/sq(1.+r2*.000071);
  vec3 local=blue*contact*((.16+.64*c)*(.11+.89*key)+(.16+coat*.94)*gloss);
  vec3 d=scoutLamp-world;
  float d2=max(1.,dot(d,d));
  vec3 bulb=d*inversesqrt(d2);
  float glow=(1.+pulse*1.55)*smoothstep(17.,41.,sqrt(d2))/(1.+d2*.00023);
  local+=vec3(.14,.84,.96)*glow*(.05+.26*c+.15*coat)*max(0.,dot(n,bulb));
  return local;
}
vec3 finishSurface(vec3 colour){
  if(outputScale.x==0.)return colour;
  vec2 radial=gl_FragCoord.xy*outputScale-.5;
  float highlight=smoothstep(.54,.99,max(colour.r,max(colour.g,colour.b)));
  vec3 rgb=colour*(1.038-.285*dot(radial,radial)+highlight*.128);
  rgb=rgb*vec3(1.025,1.008,.986)+vec3(-.004,.0005,.004);
  // Fold the homepage's readability gradients into the opaque render on
  // dense screens. Keep the CSS scrim behind the canvas for the poster.
  if(pageGrade>0.){
    float y=.5-radial.y;
    float d=length(vec2(radial.x*1.4142,(y-.27)*.96864));
    float vignette=.60-.475*clamp(d/.52,0.,1.)-.125*clamp((d-.52)/.23,0.,1.);
    float top=.439+.161*clamp(y*4.,0.,1.)-.21*clamp((y-.25)/.18,0.,1.)-.39*clamp((y-.43)/.16,0.,1.);
    vignette*=1.-smoothstep(.38,.615,y);
    const vec3 dark=vec3(.02745,.06667,.04706);
    vec3 paper=pageGrade>1.5?vec3(.969,.973,.949):dark;
    rgb=mix(rgb,dark,1.-(1.-vignette)*(1.-top));
    rgb=mix(rgb,paper,smoothstep(.925,1.,y));
  }
  return rgb;
}
`;
const skinning=`
layout(std140) uniform Rig { mat3x4 pose[256]; };
void transform(out vec3 p,out vec3 n){
  mat3x4 a=pose[int(skin.x)];
  if(skin.z>0.){
    float w=skin.z/255.;
    a=a*(1.-w)+pose[int(skin.y)]*w;
  }
  p=vec4(position,1.)*a;
  n=vec4(normal,0.)*a;
}
`;
// Sample irradiance after skinning and wind. The field is stationary in
// the same coordinate system as the stone and the glazing. Fade its last
// voxel at the boundary so a distant branch cannot inherit a border texel.
const sampleStrips=`
uniform highp sampler3D stripField;
out vec4 channel;
vec4 stripSample(vec3 point){
  vec3 uvw=(point+vec3(1152.,792.,-864.))/vec3(2304.,1152.,2304.);
  vec4 q=textureLod(stripField,uvw,0.);
  vec3 bound=abs(uvw-.5);
  float fade=1.-smoothstep(.458,.5,max(max(bound.x,bound.y),bound.z));
  return vec4((q.rgb*255.-128.)/127.,q.a)*fade;
}
`;
const stripResponse=`
in vec4 channel;
vec3 channelGlint(vec3 n,vec3 v,float coat,float through){
  vec3 moment=channel.xyz;
  float weight=channel.w;
  float facing=dot(moment,n);
  // The average direction softens the reflection where curved light
  // sources wrap around the surface or illuminate it from both sides.
  vec3 incident=moment*inversesqrt(max(.00015,dot(moment,moment)));
  float spec=max(0.,dot(reflect(-v,n),incident));
  float wet=pow(spec,8.+coat*14.);
  float direct=.136*max(0.,facing)+.16*through*max(0.,-facing);
  return blue*(direct+weight*(.035+(.18+.64*coat)*wet));
}
`;
export const actorVertex=common+attribs+skinning+sampleStrips+`
void main(){
  transform(world,N);
  channel=stripSample(world);
  kind=int(skin.w);
  base=albedo.rgb;openness=decodeAccess();uv=coords;
  gl_Position=project(world);
}
`;
// Both branches pivot about the end buried in the bed, fall under
// gravity, rebound twice, then remain in the ash for the rest of the visit.
const oakMotion=`
void settle(inout vec3 p,inout vec3 n,int k){
  if(k!=40&&k!=41)return;
  float signX=k==40?-1.:1.;
  float age=clamp(breakAge-(k==40?0.:.042),0.,.71);
  float h=min(1.,age/.32);
  float bounce=clamp((age-.32)/.19,0.,1.);
  float rest=clamp((age-.51)/.13,0.,1.);
  float fall=h*h-.63*bounce*(1.-bounce)-.143*rest*(1.-rest);
  vec3 pivot=vec3(55.*signX,172.-10.*signX,2245.+signX*22.);
  float a=-signX*fall*(k==40?.257:.214);
  float b=(k==40?-.172:.208)*fall;
  mat2 roll=mat2(cos(a),sin(a),-sin(a),cos(a));
  mat2 slip=mat2(cos(b),sin(b),-sin(b),cos(b));
  p-=pivot;
  p.xy=roll*p.xy;n.xy=roll*n.xy;
  p.xz=slip*p.xz;n.xz=slip*n.xz;
  p+=pivot+vec3(signX*3.7*fall,(k==40?1.4:9.6)*fall,-6.*fall);
}
`;
export const worldVertex=common+attribs+oakMotion+`
out vec3 jointRange;
void main(){
  jointRange=vec3(skin.xy,skin.z/255.);
  world=position; N=normal; kind=int(skin.w);
  uv=coords; base=albedo.rgb;openness=decodeAccess();
  settle(world,N,kind);
  if(kind==27){
    float travel=coords.y-t;
    float breakup=smoothstep(.0,.34,jointRange.z);
    float fold=sin(22.*travel+coords.x*2.04)+.54*sin(41.*travel-coords.x*3.74);
    world.xz+=breakup*(.61*normal.xz*fold+vec2(.79*sin(15.*travel),.68*cos(25.*travel)));
    N=normalize(normal+vec3(.24*fold,.3*cos(22.*travel+coords.x*2.04),.15*fold));
  }else if(kind==28){
    float a=coords.x*47.3,age=fract(t*(1.76+.94*coords.x)+coords.y);
    float radius=age*(5.+21.*coords.x);
    world+=vec3(radius*cos(a),age*(64.*age-38.-18.*coords.x),radius*sin(a));
    world-=normal*(1.-smoothstep(0.,.11,age)*smoothstep(0.,.27,1.-age))*skin.x*.01;
  }
  gl_Position=project(world);
}
`;
export const actorFragment=common+inputs+stripResponse+`
uniform vec3 jawCentre;
uniform vec2 closure;
// Local landmarks follow the curved face through both skinning influences.
// The upper margin sweeps across the iris while the lower lid rises slightly.
vec3 lidSurface(vec3 c,vec2 st,float light){
  bool right=st.x>2100.;
  bool nearEye=right?st.x>2471.:st.x<1647.;
  vec2 centre=right?(nearEye?vec2(2487.,273.):vec2(2459.,267.)):
                    (nearEye?vec2(1629.,224.5):vec2(1659.,227.5));
  vec2 q=st-centre;
  float radius=nearEye?14.5:6.7;
  float phase=right?closure.y:closure.x;
  float x=q.x/radius;
  float curve=right?(nearEye?4.1:2.2):-.3;
  float y=q.y-x*curve;
  float pixel=clamp(.48*(fwidth(st.y)+abs(curve)*fwidth(st.x)/radius),.36,1.8);
  if(abs(q.x)>radius+1.||abs(q.y)>11.)return c;
  float lidLight=noise(st*vec2(.76,1.31));
  float lashes=noise(vec2(st.x*2.4,centre.y));
  float stop=1.-smoothstep(.73,1.04,abs(x));
  float arch=max(0.,1.-x*x);
  float height=nearEye?6.6:4.8;
  float lower=.7+arch*(height-.82);
  float edge=mix(-height*arch-.8,.61+height*arch*.48,phase)
      +.21*(lidLight-.5)+.19*sin(x*3.9);
  float aa=pixel;
  float z=y-edge;
  float seam=clamp(1.3-.69*sq(x)+.37*(lashes-.5),.37,1.61);
  float fold=(1.-smoothstep(.11*seam,1.06*seam+aa,abs(z)))*stop;
  float crease=exp(-sq((z+height*arch*.94+1.08)*.48));
  float socket=exp(-sq((z+height*arch*.97+1.6)*.21));
  float cover=smoothstep(-height*arch-3.,-height*arch-.7,y)
    *(1.-smoothstep(edge-aa,edge+aa,y))*stop;
  float under=smoothstep(lower-2.6*phase-aa,lower-2.6*phase+aa,y)
    *(1.-smoothstep(lower+.25,lower+3.,y))*stop;
  // Pick the warm upper lid and lower cheek outside the visible eye.
  // Fixed LOD avoids unstable texture gradients on subpixel lid edges.
  vec2 texel=vec2(1./4044.,1./1254.);
  vec2 src=vec2(centre.x+q.x*.66,centre.y+x*curve);
  vec3 skin=textureLod(tailor,(src-vec2(0.,height+1.5))*texel,.64).rgb;
  vec3 cheek=textureLod(tailor,(src+vec2(0.,height+2.6))*texel,.64).rgb;
  vec3 tone=mix(skin,cheek,.55)*vec3(1.,.93,.92)*(.98+.17*light);
  // A shallow sulcus under the brow and a convex, moist lash margin.
  float roll=exp(-sq((z+2.55)*.47));
  float low=exp(-sq((z-1.13)*.87));
  tone*=.79+.19*arch+.112*(lidLight-.5)+.056*(noise(st*1.86)-.5);
  tone*=1.-(.13*crease+.19*socket+.30*exp(-sq(z*.47))+.18*low)*stop;
  tone+=vec3(.086,.051,.036)*arch*roll*(.63+.42*light);
  float gain=smoothstep(0.,.32,phase);
  c=mix(c,tone,gain*max(cover,.87*under));
  float fringe=exp(-sq((z-1.04+1.16*x)*(1.1-.41*lashes)));
  c*=1.-gain*stop*(.26*fringe*(.5+lashes)+.098*socket);
  c=mix(c,vec3(.098,.047,.032)*(.88+.53*lashes),gain*fold*.95);
  vec2 iris=right?vec2(-5.,-.8):vec2(5.,-.8);
  if(!nearEye)iris=vec2(0.);
  vec2 point=q-iris;
  float exposed=smoothstep(edge-.8,edge+.5,y)*(1.-smoothstep(lower-1.,lower+.5,y));
  float glint=bell((point-vec2(right?-1.6:1.55,-.85))/vec2(1.05,.83));
  return c+vec3(.87,.63,.37)*(.58+.32*fire)*glint*exposed*(1.-phase);
}

uniform highp samplerCube roofLight;
// The same high windows reflect in the armour and the leaves. Filter
// their radiance by the projected size of a pixel on the moving surface.
// Use a broader reflection over abraded enamel and exposed base metal.
vec3 roofReturn(vec3 direction,float age,float rim,float visible){
  vec3 dx=dFdx(direction),dy=dFdy(direction);
  float footprint=.5*log2(1.+max(dot(dx,dx),dot(dy,dy))*768.);
  float level=max(.78+1.85*age,min(4.,footprint));
  vec3 sky=textureLod(roofLight,direction,level).rgb*7.96875;
  return sky*(.086+.23*rim)*(.42+.58*visible);
}
vec3 unify(vec3 c,vec3 n,vec3 v,float sky,float warm,float facing,float coat){
  float top=max(0.,dot(n,opening));
  float horizon=pow(1.-max(0.,dot(n,v)),2.);
  float intensity=lum(c);
  // Recover the silver-blue bounce in occluded areas. The sky stays on
  // the outward normals, warm reflected light wraps the lower planes.
  float shade=1.-warm;
  // Preserve hot specular returns and emissive parts. Occlusion modulates
  // the diffuse term and the softer blue light arriving through the roof.
  float access=openness.x;
  float bounce=1.-access;
  float wrap=clamp(1.-.38*warm*facing-.23*coat,.37,1.);
  c*=1.-bounce*wrap*vec3(.51,.55,.57);
  c+=torch*.045*access*bounce*(.72+fire)*facing;
  sky*=.49+.51*openness.y;
  c*=mix(vec3(.84,.83,.83),vec3(1.04,1.01,.976),facing);
  c*=1.-shade*vec3(.425,.388,.264);
  // The hearth extends along a bed of coals. Its broader amber penumbra
  // lights surfaces that face the room even in the roof's shadow.
  c*=mix(vec3(.82,.79,.74),vec3(1.),sky);
  float ember=(.29+.71*warm)*(.38+.62*facing)*(.61+.39*access);
  // Keep headroom in the white ceramic, faces and cuff highlights.
  float diffuseRoom=1.-.82*smoothstep(.39,.76,intensity);
  c*=vec3(1.098,1.093,1.07)+ember*diffuseRoom*vec3(.42,.389,.277);
  c+=vec3(.08,.054,.026)*ember*(.8+fire)*(.36+intensity)*diffuseRoom;
  c+=moon*(.019+.05*intensity)*(.53+.47*sky);
  c+=moon*sky*(.068+.15*intensity+.105*coat)*top*(.55+.65*horizon);
  c+=glancingLight(c,n,v,coat);
  c+=channelGlint(n,v,coat,0.)*(.34+.66*access);
  float depth=smoothstep(2060.,2975.,world.z);
  return mix(c,vec3(.068,.145,.203),.115*depth+.035*shade);
}
void main(){
  vec3 v=observer();
  vec3 n=normalize(N);
  float front=dot(n,v);
  if(front<0.)n=-n;
  if(mode>1.5){result=vec4(.24+.39*max(0.,dot(n,normalize(vec3(-.35,-.74,-.65))))*vec3(.95,1.,1.),1.);return;}
  vec3 toFire=hearth+vec3(fire*46.,fire*-84.,0.)-world;
  vec3 l=normalize(toFire),key=opening;
  float skyOpen=skyVisibility(world,n),warmOpen=fireVisibility(toFire,n);
  float falloff=1./(.63+dot(toFire,toFire)*.0000035);
  float direct=clamp(dot(n,l)*.83+.24,0.,1.);
  float rim=pow(1.-clamp(dot(n,v),0.,1.),3.);
  vec3 r=reflect(-v,n);
  vec3 env=textureLod(arcade,.5+r.xy*vec2(.42,.39),2.4).rgb;
  float detail=noise(uv*vec2(1210,515));
  bool plating=kind==3||kind==4||kind==6||kind==9||kind==13;
  float rough=kind==3?.39:(kind==4||kind==6?.31:(kind==9?.33:.73));
  float energy=(1.+fire*1.8)*falloff*(.19+.81*warmOpen);
  float bounce=clamp(.45*n.y+.5,0.,1.);
  vec3 diffuse=(vec3(.097,.092,.076)+moon*max(0.,dot(n,key))*.44*skyOpen+torch*(direct*energy*1.44+bounce*.29));
  vec3 metalSpec=min(vec3(.42),specular(n,v,l,rough,vec3(.15,.112,.085))*torch*.56*energy);
  metalSpec+=min(vec3(.42),specular(n,v,key,.46,vec3(.19))*moon*.54*skyOpen);
  vec3 lit=base*sqrt(diffuse);
  if(kind==31){
    float grit=noise(uv*vec2(127.,16.));
    float face=smoothstep(.13,.31,uv.y)*(1.-smoothstep(.45,.62,uv.y));
    vec3 sheen=roofReturn(r,.12,rim,skyOpen)+env*(.36+.28*rim);
    sheen+=min(vec3(.82),specular(n,v,l,.276,vec3(.34,.225,.124))*torch*energy);
    sheen+=moon*min(vec3(.62),specular(n,v,key,.31,vec3(.22)))*skyOpen;
    vec3 metal=lit*(.64+.37*face+.17*grit)+sheen*(.34+.78*base.r);
    result=vec4(finishSurface(shoulder(unify(metal,n,v,skyOpen,warmOpen,direct,1.))),1.);
    return;
  }
  if(kind==30){
    // Continuous enamel with a rolled lower lip, twin inset rails,
    // countersunk fasteners and tarnished copper revealed by chipped paint.
    vec2 q=vec2((uv.x-.5)*305.,uv.y*111.);
    float u=abs(q.x),t=q.y;
    // Each batch of enamel carries its own patina. Keeping the offset in
    // pigment space makes scratches follow a turning plate and avoids
    // duplicating the same rust pattern across all four robots.
    vec2 metal=q+base.rg*vec2(875.,591.);
    float roughness=noise(metal*.225);
    float pits=noise(metal*1.38);
    float scuff=noise(metal*vec2(.093,1.81));
    float oxide=noise(metal*.056);
    float scratch=abs(noise(metal*vec2(.21,.085))+.105*pits-.47);
    float crack=(1.-smoothstep(.009,.036,scratch))*smoothstep(.46,.76,scuff);
    float damage=smoothstep(.623,.785,pits*.44+roughness*.38+oxide*.18);
    float aa=clamp(.47*fwidth(t),.09,1.31);
    float side=u-45.+.0019*(t-42.)*(t-42.);
    bool scoutPlate=base.r>.75&&base.r<.81;
    bool vNeck=base.r>.82&&base.r<.88;
    bool copper=base.r<.73;
    float yoke=vNeck?t-26.+.51*u:t-(scoutPlate?15.:20.)+.0083*u*u;
    float bib=1.-smoothstep(-1.1,1.2,yoke);
    float bevel=min(abs(side),abs(yoke));
    float centre=u+.025*max(t-78.,0.);
    float line=min(min(bevel,abs(t-96.)),centre+(scoutPlate?-.42:.25));
    float channel=1.-smoothstep(.25,.78+aa,line);
    float inlay=(1.-smoothstep(.6,1.34+aa,abs(side-3.5)))*smoothstep(9.,20.,t);
    if(copper)inlay=max(inlay,1.-smoothstep(1.2,1.72+aa,centre));
    float edge=1.-smoothstep(.26,.96+aa,abs(line-1.24));
    float lip=1.-smoothstep(2.,4.,min(abs(t-99.),abs(t-3.)));
    float worn=clamp(damage+.54*crack+edge*smoothstep(.55,.91,pits),0.,1.);
    float recess=smoothstep(0.,14.,t)*(1.-.31*smoothstep(46.,66.,u));
    vec3 enamel=base*(.74+.245*roughness+.167*pits+.12*scuff);
    enamel*=1.-.35*smoothstep(.48,.78,.48*oxide+.52*roughness);
    enamel=mix(enamel,vec3(.375,.224,.119),max(inlay,lip));
    enamel=mix(enamel,vec3(.175,.118,.083)*(.54+.69*scuff),worn);
    vec3 panel=enamel*sqrt(diffuse)*(.54+.51*recess);
    float coat=.31+.17*roughness+.09*worn;
    float highlight=pow(max(0.,dot(n,normalize(l+v))),17.);
    panel+=roofReturn(r,.23+.48*roughness+.19*worn,rim,skyOpen);
    panel+=moon*(.21*rim+.101*max(-n.y,0.))*skyOpen;
    panel+=torch*(.18*highlight+.058*max(n.y,0.))*energy;
    panel+=min(vec3(.51),specular(n,v,l,coat,vec3(.083))*torch*.61*energy);
    panel+=env*(.14+.27*rim);
    panel*=.93+.083*scuff+.071*pits;
    panel+=edge*(.44+.64*roughness)*(moon*.136+torch*.117*direct);
    float rail=1.-smoothstep(.9,1.9+aa,abs(yoke+3.4));
    float lipEdge=1.-smoothstep(.21,.63+aa,abs(yoke+6.5));
    float throat=1.-smoothstep(.19,.82+aa,abs(yoke+9.));
    panel*=mix(vec3(1.),vec3(.354,.285,.21),bib);
    panel*=1.-.75*max(channel,throat);
    panel+=(lipEdge*.21+rail*.43)*vec3(.96,.614,.274)*(.62+.53*roughness);
    panel+=moon*.15*lipEdge*skyOpen;
    result=vec4(finishSurface(shoulder(unify(panel,n,v,skyOpen,warmOpen,direct,.63))),1.);
    return;
  }

  if(kind==29){
    // The shell has one longitudinal joint, recessed screws and lathe
    // wear in local coordinates. No other arm can be printed on it.
    vec2 st=uv*vec2(103.,77.);
    float wear=noise(st*.37),chip=noise(st*1.49);
    float seam=abs(abs(uv.x-.5)-.207);
    float aa=clamp(.65*fwidth(uv.x),.001,.03);
    float line=1.-smoothstep(.001,.004+aa,seam);
    vec2 fastener=vec2((seam-.032)*1.19,abs(uv.y-.5)-.22);
    float d=length(fastener);
    float hole=1.-smoothstep(.016,.019+aa,d);
    float recess=1.-smoothstep(.006,.011+aa,d);
    bool socket=base.r<.66;
    float dust=noise(st*.095+base.r*9.);
    float spot=.45*chip+.36*wear+.19*dust;
    float pitted=smoothstep(.632,.80,spot);
    float score=abs(noise(st*.21)+.12*chip-.412);
    float crazing=(1.-smoothstep(.013,.043,score))*smoothstep(.47,.73,dust);
    float ringDist=abs(uv.y-.5);
    float split=socket?abs(uv.y-.591):abs(ringDist-.205);
    float stripe=1.-smoothstep(.004,.012+aa,split);
    float gasket=socket?smoothstep(.575,.607,uv.y):0.;
    float inset=1.-smoothstep(.006,.023+aa,abs(split-.024));
    vec3 enamel=base*(.813+.171*wear+.103*detail)*(1.-.72*pitted);
    float occlusion=smoothstep(.01,.21,min(uv.y,1.-uv.y));
    vec3 panel=enamel*sqrt(diffuse)*(.73+.26*occlusion);
    panel+=env*(.17+.24*rim)+moon*(.054+.19*max(0.,-n.y))*skyOpen;
    panel+=min(vec3(.44),specular(n,v,l,.35,vec3(.095))*torch*.5*energy);
    panel+=moon*.31*skyOpen*pow(max(0.,dot(n,normalize(key+v))),38.);
    vec3 panes=roofReturn(r,.092+.52*wear+.3*pitted,rim,skyOpen);
    float softSpot=pow(max(0.,dot(n,normalize(l+v))),15.);
    float fleck=.63+.56*detail+.22*wear;
    panel*=.811+.22*wear+.163*chip;
    panel*=1.-.61*crazing-.33*gasket;
    panel+=(panes*(socket?1.62:1.23)+moon*.103*rim)*fleck;
    panel+=torch*(.08+.25*softSpot)*(.38+.7*direct)*fleck;
    panel+=env*(socket?.27:.123);
    panel*=1.-.78*max(stripe,line);
    panel+=inset*vec3(.16,.121,.076)*(.5+.6*wear);
    panel=mix(panel,vec3(.078,.054,.036)+.081*env,.84*pitted);
    panel=mix(panel,vec3(.081,.065,.049)+moon*.26*(1.-recess),hole);
    result=vec4(finishSurface(shoulder(unify(panel,n,v,skyOpen,warmOpen,direct,.68))),1.);
    return;
  }
  if(kind>=26){
    // The toe, the flexible arch and the heel have different roughness.
    // Profile coordinates run around and along the boot in bind space.
    float boot=uv.y;
    float under=cos(uv.x*6.2831853);
    float fleck=noise(uv*vec2(52.,94.));
    float polish=clamp(.27+.42*fleck+.31*detail,0.,1.);
    if(kind==26){
      float cap=smoothstep(.676,.69,boot),guard=smoothstep(.39,.6,base.r);
      float grooves=min(abs(boot-.685),abs(boot-.391));
      float fw=clamp(fwidth(boot),.002,.036);
      float seam=1.-smoothstep(.004,.006+fw,grooves);
      float fold=(.5+.5*cos(boot*147.))*(1.-smoothstep(.007,.036,fw));
      float arch=smoothstep(.397,.455,boot)*(1.-smoothstep(.612,.678,boot));
      vec3 upper=base*(.72+.32*polish+.08*cap)*(.795+.343*detail);
      float pitting=smoothstep(.69,.82,.52*fleck+.22*detail+.26*noise(uv*237.));
      upper*=1.-.82*pitting;
      upper=mix(upper,vec3(.091,.074,.064)*(.85+.52*fold),arch*.86);
      vec3 spec=min(vec3(.38),specular(n,v,l,.33+.19*arch,vec3(.094))*torch*energy);
      lit=upper*sqrt(diffuse)+(.19+.43*guard)*env*(.23+.62*rim)+spec;
      lit+=moon*(.17+.14*cap)*skyOpen*max(0.,-n.y);
      lit+=.15*upper*(.6+.7*max(-n.y,0.));
      float edge=abs(abs(uv.x-.5)-.263);
      float channel=1.-smoothstep(.002,.009+fwidth(edge),edge);
      float line=1.-smoothstep(.001,.008+fw,abs(boot-.828-.076*under));
      lit*=1.-.58*max(channel*cap,line*cap);
      vec2 stud=vec2(edge*90.,(boot-.754)*65.);
      lit=mix(lit,vec3(.112,.091,.069),1.-smoothstep(.64,1.02,length(stud)));
      lit+=bell(stud*1.7)*(.1+.49*energy)*vec3(.67,.57,.46);
      lit=mix(lit,vec3(.053,.044,.034),.9*seam);
      lit+=vec3(.13,.071,.028)*bell(vec2((grooves-.012)/(.004+fw),0.))*energy;
    }else if(kind==27){
      float ridges=1.-smoothstep(.07,.118+fwidth(boot)*11.,abs(fract(boot*16.)-.5));
      lit=base*(.67+.35*polish)*(.94-.57*ridges)*sqrt(diffuse)+metalSpec*.065;
    }else lit=base*sqrt(diffuse)*.76+env*.34+metalSpec;
    result=vec4(finishSurface(shoulder(unify(lit,n,v,skyOpen,warmOpen,direct,kind==27?.12:.66))),1.);
    return;
  }
  if(kind==23){
    // Lathe grooves and socket heads in axle space. Use actual footprint
    // to fade below a pixel instead of sparkling as the joint rotates.
    float radius=length(uv),angle=atan(uv.y,uv.x+.000001);
    float fw=max(.001,fwidth(radius));
    float fine=1.-smoothstep(.018,.073,fw);
    float lathe=1.+fine*.073*sin(radius*176.);
    float score=noise(uv*43.);
    float facet=mod(angle+.523599,1.047198)-.523599;
    vec2 hole=radius*vec2(cos(facet),sin(facet))-vec2(.696,0.);
    float d=length(hole),aa=max(.007,.51*fw);
    float recess=1.-smoothstep(.061-aa,.061+aa,d);
    float bolt=1.-smoothstep(.041-aa,.041+aa,d);
    float hex=max(abs(uv.y),abs(uv.x)*.866025+.5*abs(uv.y));
    float socket=1.-smoothstep(.158-aa,.158+aa,hex);
    float spun=.54+.28*cos(2.*angle-.84)+.124*cos(4.*angle+.71);
    float oxide=.59+.41*smoothstep(.07,.33,lum(base));
    float bar=bell((r.xy-vec2(-.42,-.16))/vec2(.082,.69));
    float band=bell((r.xy-vec2(.31,-.58))/vec2(.61,.16));
    vec3 wheel=base*(.14+.46*direct*energy+.52*spun+.133*score)*lathe;
    float oculus=pow(max(0.,cos(angle+2.18+r.x*.36)),13.);
    wheel+=moon*(.36*oculus+.038)*smoothstep(.31,.86,radius)*oxide;
    wheel+=torch*.43*pow(max(0.,cos(angle-.51)),10.)*oxide*(.77+fire);
    wheel*=mix(vec3(.94,.96,1.04),vec3(1.26,.82,.58),.42+.38*n.y);
    wheel+=(metalSpec*.84+env*(.17+.22*rim)+moon*(.22*band+.21*bar+.097*rim))*oxide;
    wheel+=torch*oxide*(.18+.92*fire)*smoothstep(.05,.97,n.y);
    wheel=mix(wheel,vec3(.047,.033,.021),recess);
    wheel+=bolt*(vec3(.28,.227,.182)+moon*.25*smoothstep(-.02,.031,-hole.y));
    wheel=mix(wheel,vec3(.026,.024,.021)+env*.056+torch*.053*max(0.,-uv.y*8.),socket);
    result=vec4(finishSurface(shoulder(unify(wheel,n,v,skyOpen,warmOpen,direct,1.))),1.);
    return;
  }
  if(kind==25){
    // Curved leg fairings under the hands. Split lines, chamfers and two
    // sunken fasteners use the plate's own coordinate frame.
    vec2 st=base.xy;
    vec3 grain=texture(tailor,uv,-.42).rgb;
    vec2 onPlate=vec2(st.x*2.,st.y);
    float pit=noise(onPlate*126.),fleck=noise(onPlate*57.);
    float tone=clamp(lum(grain)*1.49,.23,1.23);
    vec3 coat=base.z>.82?vec3(.66,.51,.35):vec3(.86,.745,.58);
    float turn=clamp(dot(n,l)*.69+.56,0.,1.);
    float seam=st.y-.48+.11*st.x-.11*smoothstep(.47,.74,st.x);
    float fw=clamp(fwidth(seam),.003,.09);
    float gap=1.-smoothstep(.009-fw,.009+fw,abs(seam));
    float bevel=1.-smoothstep(.011-fw,.011+fw,abs(seam-.018));
    vec2 q=vec2((st.x-.48)*1.67,st.y-.45);
    float contact=bell(q/vec2(.51,.335));
    vec2 head=vec2(abs(st.x-.463)*1.68-.431,seam+.08);
    float d=length(head);
    float hole=1.-smoothstep(.033-fw,.033+fw,d);
    float pin=1.-smoothstep(.019-fw,.019+fw,d);
    float oxide=smoothstep(.69,.898,pit*.57+fleck*.43);
    float cap=smoothstep(.15,.44,-n.y);
    vec3 c=coat*(.32+.82*tone)*(.4+.47*turn+.08*pit+.07*fleck);
    c*=vec3(1.14,.91,.691)+moon*(.23+.33*cap)+torch*direct*(.34+fire);
    c+=metalSpec*.71+env*(.08+.24*rim)+moon*(.075*cap+.125*rim);
    c*=1.-.56*oxide;
    c=mix(c,vec3(.061,.042,.023),gap*.91);
    c+=bevel*(moon*.126+torch*.091);
    c=mix(c,vec3(.064,.045,.026),hole);
    c+=pin*vec3(.29,.228,.173);
    c*=.875-.34*contact-.22*smoothstep(.48,1.,st.y);
    c+=moon*(.15*cap+.092*rim)+torch*.108*turn*(1.-.73*contact);
    result=vec4(finishSurface(shoulder(unify(c,n,v,skyOpen,warmOpen,direct,.81))),1.);
    return;
  }
  if(kind==24){
    // Segmented finger shells. This bevel and seal run along the finger,
    // independent of the neighbouring actor or a printed glove.
    float span=abs(uv.y-.5)*2.;
    float aa=min(.2,max(.012,.5*fwidth(span)));
    float shell=1.-smoothstep(.555-aa,.555+aa,span);
    float cut=smoothstep(.24-aa,.3+aa,span)*(1.-smoothstep(.32-aa,.39+aa,span));
    float turn=cos(uv.x*12.56637);
    float scratch=noise(uv*vec2(25.,85.));
    float sky=bell(vec2((r.y+.52)*5.5,(r.x+.23)*1.4));
    vec3 steel=base*(.203+.43*direct*energy+.215*max(-n.y,0.)+.14*scratch+.1*turn);
    steel+=moon*(.37*sky+.125*rim)+env*.21+metalSpec*.87;
    steel+=torch*(.057+.23*max(0.,n.y))*(.96+fire);
    vec3 silicon=vec3(.035,.032,.029)+moon*(.14*rim+.057*sky)+torch*.093*direct;
    lit=mix(silicon,steel,shell*(1.-.64*cut));
    result=vec4(finishSurface(shoulder(unify(lit,n,v,skyOpen,warmOpen,direct,(plating||kind==24)?.87:.16))),1.);
    return;
  }
  if(kind>=17&&kind<=19){
    // Convex coated glass. The light guide has a single smooth boundary
    // on each side, evaluated in lens space rather than screen space.
    float d=length(uv),fw=clamp(fwidth(d)*.55,.011,.27);
    float response=.92+.11*pulse+.023*sin(t*2.1);
    float azimuth=atan(uv.y,uv.x+.000001);
    vec3 hue=kind==17?vec3(.042,.965,.918):vec3(1.,.607,.125);
    // Lux carries a brass limbal ring around a recessed dark iris.
    // Rook's locator stays a solid beacon and the cyan guides are thinner.
    float aperture=kind==17?.53:kind==18?.574:.505;
    float lightGuide=kind==19?d-aperture:abs(d-aperture)-(kind==17?.081:.104);
    float led=1.-smoothstep(-fw,fw,lightGuide);
    float halo=exp(-max(0.,lightGuide)*8.);
    float blades=.5+.5*cos(12.*azimuth+d*6.);
    vec3 optic=vec3(.004,.012,.018)+vec3(.027,.049,.057)*blades*smoothstep(.19,.42,d);
    optic*=1.-.64*smoothstep(.76,1.,d);
    optic+=env*(.065+.162*rim);
    optic+=roofReturn(r,.014,rim,skyOpen)*(.53+.54*rim);
    optic+=min(vec3(.58),specular(n,v,l,.19,vec3(.096))*torch*energy);
    optic+=hue*((kind==17?.186:.32)*halo+led*response);
    if(kind==17){
      // Aperture blades sit behind the light guide. An unbroken dark
      // pupil and offset canopy reflections hold up as the gimbal moves.
      float iris=smoothstep(.19,.28,d)*(1.-smoothstep(.34,.43,d));
      optic+=vec3(.028,.073,.095)*iris*(.38+.62*blades);
      optic*=.62+.38*smoothstep(.13,.4,d);
      optic+=vec3(.031,.066,.102)*bell((uv-vec2(-.28,-.17))/vec2(.28,.12));
    }else if(kind==18){
      optic+=vec3(.104,.055,.018)*blades*smoothstep(.16,.3,d)*(1.-smoothstep(.49,.79,d));
      optic*=mix(.093,.86,smoothstep(.276,.531,d));
      // The ceramic brow shades the upper half of the recessed amber
      // lens. Cool window shapes skim the glass over the dark aperture.
      optic*=.72+.24*smoothstep(-.57,.26,uv.y);
      optic+=vec3(.94,.32,.064)*.17*halo;
      optic+=moon*.17*bell((uv-vec2(.21,-.2))/vec2(.23,.097));
    }else{
      optic+=hue*.127*pow(1.-d*.81,3.);
      optic+=vec3(.95,.24,.066)*(.21+.63*halo);
    }
    optic+=vec3(.48,.72,.77)*led*(kind==17?.16:kind==18?.135:.41);
    optic+=hue*.122*exp(-abs(d-.754)*49.)*(.62+.38*sin(azimuth*16.));
    vec2 specUV=uv+(kind==18?vec2(.08,.155):vec2(.19,.32))+v.xy*.21;
    float gleam=bell(specUV/(kind==18?vec2(.113,.117):vec2(.091,.069)))+.16*bell((specUV+vec2(.08,.088))/vec2(.25,.09));
    optic+=vec3(.86,.96,1.)*gleam*(kind==18?.51:1.);
    optic+=moon*.146*bell((uv-vec2(-.15,-.61))/vec2(.62,.145));
    optic+=hue*.085*blades*smoothstep(.25,.5,d)*(1.-smoothstep(.6,.87,d));
    optic+=torch*.29*bell((uv-vec2(.26,.63))/vec2(.17,.061));
    result=vec4(finishSurface(shoulder(optic)),1.);
    return;
  }
  if(kind==20||kind==21){
    // Local coordinates are continuous across moving joints. Anti-alias
    // the fine transverse folds against the actual pixel footprint.
    float across=base.g*2.-1.,along=base.b*5.-2.;
    vec2 pores=uv*vec2(4044.,1254.);
    float fleck=noise(pores*.93),grain=noise(pores*2.77);
    float digit=smoothstep(.32,.61,along);
    float width=max(.001,fwidth(along));
    // In bind space the roll of the wrist lies at -1.16, the four
    // metacarpals converge towards -0.8 and the knuckles lie at zero.
    float wrist=exp(-sq((along+1.15)*5.6));
    float handBand=smoothstep(-1.27,-.83,along)*(1.-smoothstep(-.23,.085,along));
    float forearm=1.-smoothstep(-1.51,-.84,along);
    float ridgePhase=(across*(1.84-.21*along)+.12*along+.053*fleck)*6.28318;
    float cord=cos(ridgePhase)*(1.-smoothstep(1.3,3.1,fwidth(ridgePhase)))*handBand;
    float skinLines=along+across*(.042+.016*across)+.011*(fleck-.5);
    float wristFold=(1.-smoothstep(.005,.022+.55*width,abs(skinLines+1.023)))
      +.56*(1.-smoothstep(.004,.016+.6*width,abs(skinLines+1.105)));
    wristFold*=wrist*(1.-smoothstep(.015,.067,width))*(1.-sq(across));
    float curve=along+.04*sq(across)+.014*(fleck-.5);
    float knuckle=min(abs(curve-1.015),abs(curve-2.014));
    float mainFold=1.-smoothstep(.005,.028+.51*width,knuckle);
    float crease=(mainFold+.61*(1.-smoothstep(.007,.025+.42*width,abs(knuckle-.061))))*
      (1.-smoothstep(.047,.23,width))*(1.-.87*sq(across))*digit;
    float tendon=exp(-sq(knuckle*4.33))*digit;
    float pad=smoothstep(2.32,2.81,along);
    float blush=clamp(.87*tendon+.48*pad+.45*exp(-sq(along*4.6)),0.,1.);
    vec3 skinTone=base.r*mix(vec3(1.,.62,.448),vec3(.99,.511,.373),blush);
    // Filter cloth and gaps out of the colour sample at the unwrapped
    // finger edges. Fine detail uses the same bind-space pore field.
    vec3 source=texture(tailor,uv,-.24).rgb,low=texture(tailor,uv,1.42).rgb;
    float clean=smoothstep(.189,.49,source.r)*smoothstep(.05,.167,source.r-source.g);
    vec3 relief=clamp(source-low,vec3(-.113),vec3(.10));
    vec3 flesh=mix(skinTone,clamp(source,skinTone*.54,skinTone*1.54),clean*(.26-.125*digit));
    flesh+=clean*relief*.29;
    // Keep knuckles ruddy. The subtle green component follows the
    // extensor tendons, never a screen-space grain layer.
    flesh*=1.+vec3(.034,.028,.019)*cord;
    flesh*=1.-vec3(.106,.19,.218)*wristFold;
    flesh*=1.-vec3(.031,.008,.003)*handBand*max(0.,-cord);
    flesh*=1.-vec3(.042,.073,.077)*max(0.,1.-8.*abs(along))*(.66+.34*fleck);
    vec3 halfDir=normalize(l+v);
    float wrap=clamp((dot(n,l)+.58)/1.58,0.,1.);
    float sun=pow(max(dot(n,halfDir),0.),31.);
    float thin=smoothstep(.07,.91,1.-abs(dot(v,n)));
    float edge=pow(max(0.,dot(n,normalize(key+v))),25.);
    float scatter=smoothstep(-.27,.73,-dot(l,n))*(.35+.65*thin);
    vec3 warm=mix(vec3(.49,.435,.441),vec3(.961,.87,.86),wrap);
    lit=flesh*(warm+.209*moon*max(0.,-n.y))*(.903+.116*grain+.076*fleck)*(1.-.41*rim);
    lit+=torch*(sun*.053+fire*.074+wrap*.012)+moon*(edge*.087+rim*.026);
    lit+=vec3(.071,.018,.008)*scatter*(.71+.49*digit);
    lit+=moon*.065*skyOpen*max(0.,-n.y);
    lit+=vec3(.069,.032,.014)*(.75+fire)*direct*warmOpen*min(.81,falloff);
    lit*=1.-vec3(.147,.232,.245)*crease;
    if(kind==21){
      // The plate is part of the distal surface, with a translucent bed,
      // a lighter free margin and a narrow wet highlight along its curve.
      float boundary=along-.083*sq(across);
      float lip=smoothstep(2.786,2.94,boundary);
      float bed=1.-smoothstep(2.18,2.36,along+.1*sq(across));
      lit=mix(lit,base.r*vec3(1.16,.799,.69)*(.58+.36*wrap),.40);
      lit+=vec3(.112,.104,.078)*(lip+.36*bed);
      lit+=vec3(.108,.092,.075)*pow(sun,2.12)*warmOpen+moon*.068*edge;
    }
    // Skin sees the red end of the hearth through its softer penumbra.
    // Apply the broad bounce after the direct visibility term so the
    // wrist can receive it even where the hand blocks the flame core.
    vec3 skin=unify(lit*vec3(.835,.857,.917),n,v,skyOpen,warmOpen,direct,.16);
    float indirect=(1.-smoothstep(.175,.60,lum(skin)))*(.54+.46*openness.x);
    float roll=.35+.65*clamp(.46+.42*dot(n,l)-.32*n.y,.0,1.);
    skin+=vec3(.166,.076,.036)*roll*indirect*(.26+.66*forearm+.16*handBand)
      *(.87+fire)*min(1.08,falloff)*(.82+.32*fleck);
    skin*=1.-vec3(.036,.052,.068)*crease;
    result=vec4(finishSurface(shoulder(skin)),1.);
    return;
  }
  if(kind<6||kind==22){
    vec3 woven=texture(tailor,uv,-.36).rgb;
    // Use a second mip to preserve local yarn, whisker and panel contrast
    // under minification. Limit the response to avoid fringes at silhouettes.
    vec3 mid=texture(tailor,uv,.88).rgb;
    woven+=clamp(woven-mid,vec3(-.083),vec3(.083))*.33;
    if(kind==0&&woven.r>woven.g*1.42&&woven.r>.54){
      // Where the speaker lifts his arm, keep the hidden tunic neutral.
      float cuff=bell((uv*vec2(4044.,1254.)-vec2(1609.,609.))/vec2(60.,68.));
      woven=mix(woven,woven*vec3(.44,.6,.48),cuff);
    }
    // Fixed bind-pose UVs preserve microdetail in the face and fabric. The
    // occluded reverse sides use a dyed material in the same light rig.
    float face=smoothstep(-.44,.072,front);
    vec3 c=woven*vec3(1.01,1.013,1.045);
    c*=1.+(direct*.77+.23)*fire*vec3(1.19,.88,.59);
    c+=torch*energy*(.015+.045*direct)*smoothstep(.06,.64,lum(c));
    c+=rim*moon*max(0.,-n.y)*.12;
    if(kind==1){
      float wrap=smoothstep(-.51,.84,dot(n,l));
      float sheen=pow(max(0.,dot(normalize(v+l),n)),27.);
      vec2 grainUV=uv*vec2(4044.,1254.);
      c=lidSurface(c,grainUV,wrap);
      float pores=noise(grainUV*1.351)*.52+noise(grainUV*.64)*.48;
      float coolKey=max(0.,dot(key,n));
      float sss=max(0.,dot(-n,l));
      c*=(.889+.128*wrap+.083*pores);
      c+=moon*(.074*coolKey+.061*rim);
      c+=vec3(.057,.015,.006)*sss*rim;
      c+=moon*pow(max(0.,dot(normalize(v+key),n)),34.)*.056;
      c+=vec3(.036,.012,.007)*max(0.,dot(-n,l))*(.4+.6*rim);
      c+=torch*sheen*.053*energy;
    }
    if(kind==22){
      c*=(base.r<.30?.43:.61)+.31*direct+.19*max(-n.y,0.);
      c+=base*(.041+.085*detail);
    }
    if(kind==0||kind==22){
      vec2 threads=uv*vec2(3560.,1210.);
      float weave=sin(threads.x*2.8)*sin((threads.y+sin(threads.x*.13))*2.95);
      float footprint=max(length(dFdx(threads)),length(dFdy(threads)));
      c*=.956+.087*detail+.097*weave*(1.-smoothstep(.44,1.12,footprint));
      c+=vec3(.062,.052,.033)*rim*(.42+detail);
    }
    if(kind==2)c+=moon*rim*detail*.1+torch*pow(max(dot(n,normalize(l+v)),0.),38.)*.066;
    if(plating){
      vec2 scratches=uv*vec2(4044.,1254.);
      float polish=noise(scratches*vec2(.87,.039));
      float coat=clamp((lum(woven)-.09)*2.8,0.,1.);
      c+=((.41+.27*polish)*metalSpec+env*(rim*.21+.061))*smoothstep(.035,.30,lum(c));
      c+=moon*(.047*rim+.17*pow(max(0.,dot(n,normalize(key+v))),49.))*coat;
      // Fine relief modulates the clear coat, not the silhouette.
      float height=lum(woven-mid);
      vec3 enamelN=normalize(n+vec3(dFdx(height),dFdy(height),0.)*.55);
      float gloss=pow(max(0.,dot(enamelN,normalize(key+v))),82.);
      float skyBand=bell(vec2((r.y+.5)*8.,(r.z-.21)*1.23));
      c*=.954+.061*polish;
      c+=moon*(.17*gloss+.095*skyBand+.037*rim)*(.31+.69*coat);
    }
    lit=mix(lit*.78,c,face);
    if(kind<=1){
      // An ellipsoid attached to the jaw casts a soft, continuous contact
      // shadow across the neck, the lapel and the exposed shirt beneath it.
      vec3 q=world-jawCentre;
      vec3 d=(q-vec3(-10.,1.8,18.))/vec3(21.,14.,26.);
      float occlusion=exp(-dot(d,d))*smoothstep(-2.,10.,q.z);
      lit*=1.-occlusion*vec3(.65,.72,.77);
    }
  }else{
    lit*=.94+.12*detail;
    if(kind==7||kind==14){
      lit+=env*.21+metalSpec*.26;
      if(kind==7){
        // Graphite knuckles and gimbals pick up a soft window edge and
        // a copper return from below, especially at the joint envelope.
        float sky=bell(vec2((r.y+.38)*3.5,(r.x+.36)*1.7));
        float sheen=pow(max(0.,dot(n,normalize(v+key))),15.);
        lit+=moon*(.21*sky+.172*sheen+.126*rim);
        lit+=torch*(.013+.113*smoothstep(.18,.91,n.y))*(.71+.37*energy);
      }
      if(abs(world.x-46.)<40.&&abs(world.y-48.)<55.){
        lit*=vec3(.53,.71,.84);
        lit+=moon*(.14*rim+.057*smoothstep(.27,.82,-n.y));
      }
    }
    if(plating){
      lit+=env*(.15+.56*rim)+metalSpec;
      lit+=vec3(.12,.15,.16)*rim;
    }
    if(kind==9){
      // Enamel catches the cool oculus above and a narrow warm bounce below.
      float dome=smoothstep(-.35,.85,-n.y);
      vec3 skyFill=mix(vec3(.065,.086,.12),vec3(.55,.68,.75),dome);
      lit=base*(skyFill+torch*(.102+.52*direct)*(.79+fire)*smoothstep(-.43,.9,n.y));
      lit+=metalSpec*.44+env*(.21+rim*.65);
      lit+=vec3(.37,.4,.43)*pow(max(0.,dot(n,normalize(vec3(-.44,-.9,-.42)))),13.);
      lit+=moon*.43*rim;
      // The scout's shell has no photographic eyes or reflections. This
      // weathering stays fixed to the enamel as the optical head turns.
      vec2 enamel=uv*vec2(4044.,1254.);
      float pitting=noise(enamel*.61), abrasion=noise(enamel*.127);
      float scuff=smoothstep(.68,.97,pitting)*smoothstep(.38,.91,abrasion);
      lit*=1.-.47*scuff-.04*abrasion;
      lit+=moon*(.06+.11*dome)*smoothstep(.23,.83,abrasion);
      lit+=torch*.068*max(0.,n.y)*energy;
      lit+=blue*.21*bell(vec2((r.y+.21)*12.,(r.x-.54)*1.4));
      lit+=moon*.18*bell(vec2((r.y+.67)*5.,(r.z+.75)*1.4));
      lit+=env*.21+vec3(.87,.92,1.)*pow(max(0.,dot(n,normalize(vec3(-.16,-.82,-.56)))),38.)*.42;
    }
    if(kind==13){
      float machining=noise(uv*vec2(479.,2150.));
      float strip=bell(vec2((r.y+.4)*7.,r.x*.93));
      lit=base*sqrt(diffuse)*(.54+.16*machining)+metalSpec*.69+env*(.23+rim*.44);
      lit+=moon*(.143*rim+.124*strip);
    }
    if(kind==6){
      lit=base*sqrt(diffuse)*.68+metalSpec*.59+env*(.155+.26*rim);
      lit+=moon*rim*.12;
    }
    if(kind==15){
      float silk=pow(max(0.,dot(normalize(key+v),n)),16.);
      lit=base*(.39+.28*energy*direct)+moon*rim*.075+moon*.28*silk;
    }
    if(kind==16){
      float reflection=pow(max(0.,dot(n,normalize(vec3(-.29,-.39,-.88)))),42.);
      lit=base*.35+env*(.22+rim*.63)+moon*max(0.,-n.y)*.044+moon*rim*.14;
      lit+=moon*reflection*.41+torch*metalSpec*.35;
      lit+=moon*.13*pow(max(0.,dot(n,normalize(vec3(-.044,-.484,-.873)))),18.);
    }
    if(kind==10||kind==12)lit=base*(.91+.5*pulse+.21*max(dot(n,v),.0))+vec3(.041);
  }
  vec2 p=shot(world);
  lit+=bell((p-vec2(954,838))/vec2(150,105))*torch*(.059+fire*.14);
  result=vec4(finishSurface(shoulder(unify(lit,n,v,skyOpen,warmOpen,direct,(plating||kind==24)?.87:.16))),1.);
}
`;
// The valley blend and the main shaft vary over hundreds of design
// pixels. Evaluate them once per atmosphere texel. Distant terrain still
// samples its colour at full resolution, with its own perspective UVs.
const horizonMask=`
float bankWeight(vec2 p){
  return smoothstep(440.,499.,p.x)*(1.-smoothstep(1433.,1496.,p.x))*smoothstep(557.,636.,p.y);
}
float gorgeWeight(vec2 p){
  return smoothstep(250.,440.,p.y)*smoothstep(645.,816.,p.x)*(1.-smoothstep(1169.,1327.,p.x));
}
`;
// A warped mineral vein in object space. Branches start near the parent
// seam and die away independently. The pale lip is offset to one side.
const fractures=`
vec2 schist(vec2 p,float fine,float rough){
  vec2 warped=p*.0179+vec2(.64*rough,.26*fine);
  float fork=noise(warped*2.61+12.4);
  float band=noise(warped+vec2(.26*fork,.14*rough))-.493;
  float vein=band+.041*(fine-.5)+.075*(fork-.5);
  float gate=smoothstep(.34,.68,noise(p*.00837+61.));
  float branch=(fork-.51)*.64+.41*band+.046*(fine-.5);
  float inset=abs(branch)<abs(vein)&&abs(band)<.097&&rough>.47?branch:vein;
  float w=clamp(fwidth(vein)*.54,.004,.069);
  float edge=smoothstep(.005+w,.016+w,abs(inset));
  float lip=1.-smoothstep(.002,.014+w,abs(inset-.018-w));
  return vec2(1.-edge,lip*edge)*gate*min(1.,.020/w);
}
`;
export const vaultFragment=common+inputs+horizonMask+fractures+`
in vec3 jointRange;
void main(){
  vec2 coord=(kind==27||kind==28)?shot(world)/frame:uv;
  // At the close review lens, continue the distant scenery across ridge
  // silhouettes along the same world-space sight line. Keep the normal
  // desktop lens entirely in the authored UVs.
  if(camera.z>22.){
    vec3 eye=vec3(0.,camera.z*.128-40.,camera.z-2380.);
    eye.yz=mat2(lens.z,-lens.w,lens.w,lens.z)*eye.yz;
    eye.xz=mat2(lens.x,-lens.y,lens.y,lens.x)*eye.xz;
    eye+=vec3(0.,40.,2380.);
    if(reflected>0.)eye.y=482.-eye.y;
    vec3 ray=(world-eye)/(world.z-eye.z);
    const float depth=5140.;
    vec2 projected=shot(eye+ray*(depth-eye.z))/frame;
    coord=mix(coord,projected,smoothstep(22.,365.,camera.z));
  }
  coord=1.-abs(1.-abs(coord));
  vec2 p=coord*frame;
  vec3 n=normalize(N);
  if(mode>1.5){result=vec4(.16+.38*abs(dot(n,vec3(-.33,-.64,-.67)))*vec3(.7,.82,.89),1.);return;}
  vec3 c=texture(arcade,coord,-.43).rgb;
  // The two distant ridges have their own continuous forest material.
  // Blend over the transition from the portal into the lower tree line.
  vec4 air=texture(atmosphere,coord);
  float fade=air.g;
  if(kind!=20&&kind!=25&&kind!=27&&kind!=28&&camera.z<365.){
    fade=p.y>557.?bankWeight(p):0.;
    if(camera.z>22.)fade=max(fade,.66*smoothstep(22.,365.,camera.z)*gorgeWeight(p));
  }
  if(fade>.0001){
    vec2 valleyUV=vec2((p.x-963.)/1051.+.564,(p.y-506.)/806.+.62);
    valleyUV.x=.961-abs(valleyUV.x-.961);
    vec3 valleyColour=textureLod(valley,valleyUV,.47).rgb;
    c=mix(c,valleyColour*vec3(.66,.71,.738),fade);
  }
  float cool=smoothstep(-.013,.121,c.b-c.r);
  c*=mix(vec3(1.04,1.,.981),vec3(.875,1.044,1.14),cool);
  c+=air.x*vec3(.035,.092,.146);
  c+=air.a*vec3(.01,.107,.183)+air.b*vec3(.092,.043,.013);
  // Match exposure across overlapping ridges and the upper glass.
  // The portal falloff excludes the bright inlays and side sconces.
  float portal=1.-smoothstep(327.,716.,abs(p.x-960.));
  c*=mix(vec3(1.),vec3(.792,.758,.757),cool*portal);
  if(kind==27||kind==28){
    vec3 v=observer();
    float foam=0.,glint=0.;
    if(kind==27){
      float lane=uv.x*3.2,flight=uv.y-t;
      float curl=noise(vec2(lane*.86,flight*6.3));
      float stream=noise(vec2(lane*1.69+.59*curl,flight*12.7+.93*curl));
      float froth=noise(vec2(lane*3.3-.52*stream,flight*32.3));
      float wave=.43*curl+.39*stream+.18*froth;
      foam=smoothstep(.21,.85,wave)*(.61+.39*abs(dot(n,v)));
      glint=pow(max(0.,dot(reflect(-v,n),opening)),9.);
    }else{
      float age=fract(t*(1.76+.94*uv.x)+uv.y);
      foam=sin(age*3.14159)*.87;
    }
    // Resolve the transmitted valley through the sheet. Narrow the
    // aerated core and dissolve the spray into the forest at the pool.
    float h=jointRange.z;
    float lip=smoothstep(0.,.13,h);
    float edge=smoothstep(.03,.86,abs(dot(n,v)));
    float mist=1.-smoothstep(.69+.08*foam,1.,h);
    float coverage=kind==28?.37:lip*mist*(.22+.78*edge);
    if(p.x<1000.&&p.y>542.)coverage*=smoothstep(.119,.209,c.b);
    vec3 water=mix(c,vec3(.059,.158,.241),.29)+foam*vec3(.105,.152,.19)+moon*glint*.081;
    c=mix(c,water,coverage);
    result=vec4(finishSurface(shoulder(c)),1.);return;
  }
  if(kind==21||kind==22){
    vec3 v=observer();
    if(dot(n,v)<0.)n=-n;
    vec3 l=normalize(hearth-world);
    float near=1.-smoothstep(2750.,3600.,world.z);
    float activeArch=clamp((p.y-140.)/540.,0.,1.);
    if(near>.001){
      // Grooves run along the trunk. The ribs use shorter, mineral pits.
      // Water beads on raised edges catch the neighbouring cyan channel.
      vec2 wall=vec2(world.x+.32*world.z,world.y);
      vec2 scale=kind==22?vec2(.137,.012):vec2(.097,.073);
      float grooves=noise(wall*scale+.24*noise(wall*.047));
      float split=noise(wall*scale*4.17);
      float moss=noise(wall*.0168);
      if(kind==21){
        vec2 seam=schist(wall,split,grooves);
        c=c*(1.-seam.x*.56)+seam.y*(moon*.078+torch*.037)*near;
      }
      vec3 normal=normalize(n+near*vec3(.31*(grooves-.5),.226*(split-.5),0.));
      vec3 lamp=normalize(vec3(sign(world.x)*820.,world.y-165.,2215.)-world);
      float glint=pow(max(0.,dot(normal,normalize(v+lamp))),28.);
      float water=smoothstep(.27,.93,.57*split+.43*grooves);
      float shade=skyVisibility(world,normal);
      c*=1.+near*(.124*(grooves-.5)+.087*(split-.5)-.255*(1.-shade));
      c+=near*(blue*(.22*glint+.041*max(0.,dot(normal,lamp)))*water+
            glancingLight(c,normal,v,.46)*activeArch);
      c+=near*vec3(.018,.029,.008)*smoothstep(.53,.82,moss)*(.54+water);
    }
    c*=.952+.067*abs(dot(n,l));
    c+=torch*(.009+fire*.033)*activeArch*abs(n.x);
  }
  if(kind==23){
    vec2 pane=world.xy+vec2(.61,-.23)*world.z;
    float flaw=noise(pane*.069),grain=noise(pane*.311);
    vec2 chip=schist(pane*.83,grain,flaw);
    vec3 v=observer();
    vec3 r=reflect(-v,normalize(n+vec3(.016*grain,.028*flaw,.013*grain)));
    float sheen=.16+.84*pow(1.-abs(dot(v,n)),3.);
    float streak=pow(max(0.,dot(normalize(vec3(.54,-.81,.22)),vec3(abs(r.x),r.yz))),12.);
    c=c*(1.-chip.x*.35)+moon*(.071*sheen+.126*streak+.124*chip.y);
  }
  if(kind==24){
    float strength=smoothstep(.035,.28,min(c.g,c.b)-c.r);
    float seam=.71+.29*smoothstep(.04,.13,abs(sin(p.y*.17+p.x*.03)));
    c+=vec3(.037,.165,.254)*seam*(.04+.96*strength);
  }
  float inlay=smoothstep(.095,.44,min(c.g,c.b)-c.r);
  c+=inlay*vec3(.012,.052,.098)*(.95+.053*sin(p.y*.012+p.x*.008-t*.62));
  result=vec4(finishSurface(shoulder(c)),1.);
}
`;
export const quadVertex=common+`
out vec2 uv;
void main(){
  uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}
`;
export const airFragment=common+horizonMask+`
in vec2 uv;
out vec4 result;
void main(){
  vec2 p=uv*frame;
  float scatter=0.;
  for(int i=0;i<6;i++){
    float z=float(i)*.2;
    vec2 ray=(p-origin)*(.51+z*.33)+origin;
    float shaft=ray.x+.36*ray.y+z*51.;
    float gaps=noise(vec2(shaft*.014,12.+z*.9+t*.019))*noise(vec2(shaft*.037,33.+t*.022));
    scatter+=(.31+1.65*gaps)*(.22+noise(ray*.006+vec2(.095*t,-z*1.5)))/6.;
  }
  float haze=scatter*(.64*bell((p-vec2(1050,380))/vec2(477,370))+.45*bell((p-vec2(970,565))/vec2(460,118)));
  vec3 near=textureLod(arcade,uv,5.1).rgb,wide=textureLod(arcade,uv,6.75).rgb;
  float blueLight=max(near.b-near.r,0.)*.7+max(wide.g-wide.r,0.)*.51;
  float gold=max(near.r-near.b,0.)*.77+max(wide.r-wide.b,0.)*.4;
  float falloff=.27+.95*bell((p-vec2(992,413))/vec2(371,556));
  result=vec4(haze*falloff,max(bankWeight(p),.66*gorgeWeight(p)),gold,blueLight);
}
`;


// Textured stone and metal. Micro-normal variation follows world coordinates
// so detail stays attached to a paver as the eye moves.
export const courtFragment=common+inputs+fractures+`
in vec3 jointRange;
uniform highp sampler3D turbulence;
float charcoal(vec3 p){return textureLod(turbulence,(p+.5)/64.,0.).r;}
void main(){
  vec3 n=normalize(N),v=observer();
  if(dot(n,v)<0.)n=-n;
  if(mode>1.5){result=vec4(.19+.32*max(0.,dot(n,vec3(-.4,-.77,-.48)))*vec3(1.),1.);return;}
  if(kind==39){
    // The bed exposed in deep joints must fade with the stones above it.
    vec3 bed=vec3(.039,.028,.021);
    result=vec4(pageGrade>0.?finishSurface(bed):bed,1.);return;
  }
  vec2 pos=world.xz-vec2(0,2280);
  float r=length(pos);
  vec2 st=world.xz+world.y*vec2(.47,.86);
  float grain1=noise(st*.89),grain2=noise(st*.23);
  float coarse=noise(st*.069),silica=noise(st*2.1);
  vec2 rough=vec2(grain1*.6+grain2*.4,grain2*.48+silica*.52)-.5;
  vec3 luminaire=hearth+vec3(fire*46.,-fire*84.,0.);
  vec3 diff=luminaire-world,l=normalize(diff);
  bool wet=kind==31, cap=kind==34||kind==37;
  n=normalize(n+vec3(rough.x,rough.x*.6+rough.y*.5,rough.y)*(wet?.125:cap?.18:.47));
  float exposure=clamp(dot(n,l),.0,1.);
  float falloff=1./(.47+dot(diff,diff)*.000009);
  float energy=falloff*(.87+1.65*fire);
  float grit=.46+grain1*.29+grain2*.22+coarse*.29+silica*.19;
  bool timber=kind==35||kind==40||kind==41;
  float tile=timber?3.:(kind==36?4.:(wet?0.:(kind==32?2.:1.)));
  // Each block owns one continuous surface chart. Choosing a projection
  // with the perturbed normal would introduce discontinuities inside the
  // derivative quad and bleed adjacent atlas rows onto the stone.
  vec2 mapping=wet?pos*.0043+jointRange.z*vec2(3.71,5.33):uv*.519;
  if(timber)mapping=uv;
  if(kind==36)mapping=(world.xz+world.y*vec2(.32,.82))*.009;
  if(kind==32)mapping=world.xz*.014;
  const vec2 cell=vec2(.2,1./3.);
  vec2 coord=(clamp(fract(mapping),.006,.994)+vec2(tile,0.))*cell;
  vec2 dx=dFdx(mapping)*cell,dy=dFdy(mapping)*cell;
  vec3 pigment=textureGrad(stoneMap,coord,dx,dy).rgb;
  vec2 bump=textureGrad(stoneMap,coord+vec2(0.,.333333),dx,dy).rg*2.-1.;
  vec2 orm=textureGrad(stoneMap,coord+vec2(0.,.666667),dx,dy).rg;
  if(kind==32){
    // Blend three orthogonal rock scans on the rounded, moss-covered ends.
    vec3 weights=N*N;
    weights*=weights;weights/=max(.00001,dot(weights,vec3(1.)));
    vec2 a=world.xy*.014,b=world.zy*.014;
    vec2 mapA=(clamp(fract(a),.007,.993)+vec2(2.,0.))*cell;
    vec2 mapB=(clamp(fract(b),.007,.993)+vec2(2.,0.))*cell;
    vec2 off=vec2(0.,1./3.);
    vec2 ax=dFdx(a)*cell,ay=dFdy(a)*cell,bx=dFdx(b)*cell,by=dFdy(b)*cell;
    pigment=pigment*weights.y+weights.z*textureGrad(stoneMap,mapA,ax,ay).rgb+weights.x*textureGrad(stoneMap,mapB,bx,by).rgb;
    bump=bump*weights.y+weights.z*(2.*textureGrad(stoneMap,mapA+off,ax,ay).rg-1.)+weights.x*(2.*textureGrad(stoneMap,mapB+off,bx,by).rg-1.);
    orm=orm*weights.y+weights.z*textureGrad(stoneMap,mapA+2.*off,ax,ay).rg+weights.x*textureGrad(stoneMap,mapB+2.*off,bx,by).rg;
  }
  vec3 changed=vec3(bump.x,bump.y*(1.-abs(n.y)),bump.y);
  if(kind==30||cap){
    vec3 side=normalize(vec3(pos.y,0.,-pos.x));
    vec3 transverse=cross(side,n);
    transverse*=inversesqrt(max(1.e-5,dot(transverse,transverse)));
    changed=bump.x*side-bump.y*transverse;
  }
  n=normalize(n+changed*(wet?.34:timber?.47:.81));
  exposure=max(0.,dot(n,l));
  if(kind==33){
    float line=.58+.36*max(0.,dot(n,v));
    float glaze=.796+.16*grain2+.044*sin(world.x*.01+t*.72);
    vec3 enamel=vec3(.184,.832,1.04)*line*glaze*(.79+.21*orm.r);
    result=vec4(finishSurface(shoulder(enamel)),1.);return;
  }
  if(timber||kind==36){
    // A solid grain field runs through the wood, the collapsed bed and
    // the irregular chunks. A fracture stays put as the fire breathes.
    vec3 p=world-hearth;
    if(kind==40||kind==41)p=vec3(uv*vec2(55.,62.),17.*float(kind-40));
    float pocket=charcoal(p*.098);
    float flake=charcoal(p*.382+vec3(pocket,-pocket,.36));
    float pores=charcoal(p*1.23);
    float chips=.43*flake+.34*pores+.23*silica;
    float nearFlame=1.-smoothstep(35.,125.,r);
    float draft=.5+.5*sin(t*1.68+world.x*.13+world.z*.052+pocket*4.);
    float feed=.18*nearFlame+.14*exposure+.25*fire+.12*draft;
    // Use an attenuated fine band at grazing angles and at a distance.
    float detail=1.-smoothstep(.38,1.4,length(fwidth(p)));
    float vein=pocket*.65+flake*.35+(pores-.5)*.124*detail;
    float deposit=.42*chips+.28*orm.x+.19*lum(pigment)+.11*grain1;
    float split,heat,shell;
    if(timber){
      // Longitudinal splits and short cross-grain breaks. Keep separate
      // wood fibres visible even where the flame washes over the bark.
      float fibre=noise(uv*vec2(51.,17.)+vec2(.38*chips,.32*flake));
      float growth=noise(uv*vec2(19.,5.)+vec2(.46*fibre,.28*pocket));
      float seam=abs(.46*growth+.21*fibre+.33*vein-.453);
      split=(1.-smoothstep(.004,.063,seam))*smoothstep(.28,.69,vein+.11*flake);
      split=max(split,.61*(1.-smoothstep(.006,.043,abs(vein-.585))));
      heat=feed+.13*nearFlame+.23*pocket+.153*fibre+.18*split;
      shell=.51*fibre+.27*growth+.22*pores;
    }else{
      float cell=abs(vein-.478);
      float fork=abs(.73*flake+.27*pores-.59);
      split=max(1.-smoothstep(.009,.089,cell),
        .72*(1.-smoothstep(.003,.054,fork))*smoothstep(.41,.65,pocket));
      heat=feed+.27*pocket+.28*chips+.14*(base.r-.3)+.175*split;
      shell=chips;
    }
    split*=smoothstep(.29,.71,.45*pores+.35*flake+.2*silica);
    float ash=smoothstep(.402,.64,deposit+.18*(pores-.5))*(1.-.87*split);
    float ember=smoothstep(.27,.85,heat+.165*split-.224*ash);
    vec3 hot=mix(vec3(.48,.021,.002),vec3(1.39,.237,.022),smoothstep(.35,.77,heat));
    hot=mix(hot,vec3(1.82,.95,.24),smoothstep(.77,1.1,heat));
    vec3 carbon=vec3(.089,.058,.047)*(.24+1.28*shell);
    carbon+=vec3(.303,.28,.25)*ash*(.24+.96*orm.r);
    vec3 body=carbon*(.53+.77*exposure+.35*max(0.,-n.y));
    body+=torch*(.094+.22*nearFlame)*exposure*(.32+1.09*shell);
    body+=torch*min(vec3(.17),specular(n,v,l,.63,vec3(.046)))*(.55+.7*ash);
    vec3 delta=world-fracture.xyz;
    body+=fracture.w*exp(-.0027*dot(delta,delta))*vec3(1.25,.54,.092);
    if(kind==40||kind==41){
      float splitFace=smoothstep(.93,1.,uv.y);
      float rupture=exp(-abs(breakAge)*2.36);
      body+=vec3(1.,.263,.025)*splitFace*(.16+rupture*.82)*(.42+.82*flake);
    }
    body+=hot*ember*(.091+.17*shell+.74*split+.24*nearFlame+.17*smoothstep(.48,.73,flake));
    result=vec4(finishSurface(shoulder(body)),1.);return;
  }
  vec3 albedo=base*grit*mix(vec3(.71),vec3(lum(pigment)*1.92),.84)*(.56+.44*orm.r);
  if(kind==32){
    albedo*=vec3(.85,1.14,.74);
    float cover=smoothstep(.49,.723,coarse*.49+grain2*.24+grain1*.21+max(0.,r-405.)*.00062-.067*n.y);
    vec3 lichen=mix(vec3(.065,.092,.029),vec3(.25,.292,.082),smoothstep(.18,.81,orm.r+.136*bump.x));
    vec2 face=world.xy+vec2(.41,.31)*world.z;
    float streaks=noise(face*vec2(.103,.023)+.12*grain2);
    float colony=smoothstep(.31,.68,.59*streaks+.35*cover+.24*grain2-.07*n.y);
    albedo=mix(albedo,lichen*grit*vec3(.82,1.05,.78),.13+.78*colony);
  }
  vec3 bounce=mix(vec3(.046,.041,.033),vec3(.145,.18,.197),clamp(-n.y,0.,1.));
  float ao=1.-.53*bell(vec2((r-373.)/73.,(world.y-233.)/19.));
  ao*=1.-.53*bell(vec2((r-263.)/22.,(world.y-239.)/9.));
  float warmOpen=fireVisibility(diff,normalize(N));
  float skyOpen=skyVisibility(world,normalize(N));
  energy*=.16+.84*warmOpen;
  ao*=.72+.28*warmOpen;
  bounce*=(.38+.62*skyOpen)*(.36+.64*openness.y);
  vec3 c=albedo*sqrt((bounce+torch*energy*(.19+exposure*1.45))*ao);
  vec3 h=reflect(-v,n);
  float rim=pow(1.-max(0.,dot(n,v)),3.);
  vec3 env=textureLod(arcade,vec2(.5,.36)+vec2(h.x*.4,h.y*.23),2.2).rgb;
  if(wet||cap){
    c*=.79;
    c+=env*(wet?.265: .14)*(.45+rim)*(1.29-.71*orm.g);
    float shine=pow(max(0.,dot(reflect(-l,n),v)),wet?106.:42.);
    float banding=exp(-sq(pos.x/(68.+.064*abs(pos.y))));
    if(wet){
      float firePath=banding*smoothstep(152.,335.,-pos.y);
      c+=vec3(1.,.50,.184)*firePath*(.38+fire*1.9)*(.47+grain1*.5+grain2*.42);
      vec2 reflectedUV=(shot(viewAt(world))-vec2(0.,755.))/vec2(1920.,478.);
      reflectedUV.y=1.-reflectedUV.y;
      reflectedUV+=vec2(rough.x*.013+bump.x*.017,rough.y*.038+bump.y*.052);
      vec3 mirror=texture(mirrorMap,reflectedUV).rgb;
      c+=mirror*(.23+.48*rim)*smoothstep(.12,.84,orm.r+.31-orm.g*.41);
      // Broken highlights along the polished aggregate. The camera and
      // disturbed normal choose each glint, with no per-frame random salt.
      float glitter=smoothstep(.655,.889,grain1*.47+grain2*.34+silica*.19+.12*bump.y);
      float pool=clamp(.32+rim*.84-orm.g*.46,0.,1.);
      float trace=exp(-sq((abs(pos.x)-326.)/111.));
      c+=pool*(.095+.67*glitter)*mix(vec3(.16,.27,.39),vec3(1.,.58,.24),.21+.72*trace);
      c+=vec3(.63,.78,.93)*smoothstep(.84,.98,grain1)*.19;
      c+=torch*firePath*glitter*(.33+exposure*.87);
    }
    c+=torch*shine*(.44+1.5*fire);
    c+=min(vec3(.52),specular(n,v,l,.315,vec3(.09))*torch*.28);
    float cyan=exp(-abs(r-558.)*.102)+exp(-abs(r-878.)*.097)+exp(-abs(r-264.)*.13);
    c+=cyan*blue*.31;
  }else{
    c+=min(vec3(.29),specular(n,v,l,.58,vec3(.068))*torch*.36*energy);
  }
  if(wet){
    // A level water film within a slab breaks at its bevel. Rougher
    // neighbours scatter the same reflected flame into a broader patch.
    // Water retreats from exposed ridges. The lower faces retain a
    // rough mineral bloom, in the same chart as the slate normal map.
    float hollow=.50*coarse+.18*grain2+.32*(1.-orm.r);
    float bloom=smoothstep(.41,.69,hollow+.12*(.5-jointRange.z));
    float damp=.696+.54*jointRange.z;
    c*=damp*mix(vec3(.856,.915,.985),vec3(1.083,1.017,.898),jointRange.z);
    c*=1.-.26*bloom;
    c+=albedo*(.23*bloom+.043*silica)*(.32+skyOpen*.53+energy*.15);
  }
  if(kind==38)c*=.71;
  if(kind==32){
    float mineral=smoothstep(.24,.61,pigment.r+.12*grain2);
    float cavities=smoothstep(.29,.79,orm.r+.195*bump.y);
    c+=mix(vec3(.031,.054,.019),vec3(.174,.155,.107),mineral)*grit*cavities;
    c+=moon*pow(max(0.,-n.y),4.)*(.051+.22*cavities);
    c+=vec3(.249,.208,.158)*smoothstep(.694,.906,grain1*.61+grain2*.39)*cavities;
    c*=.535+.46*cavities;
    // Moss belongs only to the two end returns, outside the seating run.
    float tuft=smoothstep(.31,.72,.47*coarse+.32*grain1+.21*silica-.112*n.y);
    float fissure=noise(st*vec2(.14,.033)+.36*coarse);
    float colony=smoothstep(.24,.69,fissure*.76+tuft*.49-.082*n.y);
    c*=mix(vec3(1.06,.91,.97),vec3(.57,.82,.38),colony);
    c+=vec3(.045,.068,.018)*tuft*cavities*(.47+skyOpen);
    c*=.68+.39*smoothstep(.21,.49,fissure+.15*silica);
  }
  if(kind==30||kind==38){
    float wear=.12*silica+.54*grain1+.28*coarse;
    c*=.69+.59*wear;
    // Pale chipped high points and damp crevices pick up the oculus
    // between fire pulses. Keep the break-up anchored in the stone.
    float pits=smoothstep(.12,.72,orm.r+.11*bump.y);
    float chips=smoothstep(.62,.91,silica*.22+grain1*.46+grain2*.32);
    float flecks=smoothstep(.41,.72,lum(pigment)+.14*bump.x);
    c*=.68+.39*pits;
    c+=vec3(.234,.189,.116)*chips*pits*(.52+.92*energy);
    c+=moon*(.032+.141*flecks)*pits*(.45+.55*max(-n.y,0.));
  }
  {
    c*=mix(vec3(.47,.51,.59),vec3(1.),skyOpen);
    c+=moon*skyOpen*max(0.,dot(n,opening))*(.024+.067*lum(c));
    c*=mix(.65,1.,openness.x);
    c+=glancingLight(c,n,v,(wet||cap)?.78:.21)*(.59+.41*openness.x);
    if(world.y>143.&&world.y<208.&&r>252.&&r<510.){
      vec2 seatUV=.5+(pos-vec2(0.,160.))/vec2(896.,608.);
      float seat=texture(footprint,seatUV).g;
      float gap=(world.y-169.)/19.;
      c*=1.-.86*seat*exp(-gap*gap);
    }
    if(world.y>211.&&r<487.){
      float shoes=texture(footprint,.5+pos/vec2(896.,608.)).r;
      c*=1.-.93*shoes*smoothstep(211.,223.,world.y);
    }
  }
  if(wet||kind==30){
    // End distances are interpolated on the actual voussoirs. Filter the
    // two edges independently at grazing angles and retain dark mortar
    // through the reflected highlights instead of painting a grid on top.
    float end=min(jointRange.x,jointRange.y);
    float bed=wet?min(uv.x,uv.y):100.;
    float d=min(end,bed);
    float width=clamp(fwidth(d)*.43,.21,1.82);
    // Broken corners and occasional longer chips interrupt the cut lip.
    // All terms reuse the mineral samples from this piece of masonry.
    float pocket=smoothstep(.52,.82,.59*coarse+.31*grain2+.10*grain1);
    float corner=1.-smoothstep(.75,5.2,max(end,bed));
    float cut=pocket*(wet?1.36:.95)+corner*(.68+.74*grain1);
    float fracture=.24+.56*(coarse-.5)+.62*(grain1-.5)+.22*(silica-.5);
    float recess=d-cut;
    float open=smoothstep(fracture-width,fracture+.88+width,recess);
    float lip=smoothstep(.66-width,1.33+width,recess)*(1.-smoothstep(1.5-width,2.99+width,recess));
    float crest=.26+.65*grain1+.35*grain2+.33*silica;
    vec3 edgeLight=moon*.148*skyOpen+torch*(.112+.34*exposure)*(.54+energy)*warmOpen;
    vec3 mortar=vec3(.054,.045,.039)*(.64+.55*grain2)+min(c*.106,vec3(.086));
    float gritBed=smoothstep(.345,.78,.44*grain1+.32*silica+.24*orm.r);
    mortar+=vec3(.066,.052,.035)*gritBed*(.51+.49*skyOpen);
    float moss=smoothstep(.606,.832,.62*coarse+.32*grain2+.06*silica)
      *smoothstep(312.,595.,r);
    mortar+=moss*vec3(.046,.067,.019)*(.33+.67*skyOpen);
    c=mix(mortar,c,open)+lip*edgeLight*crest*(wet?1.17:.73);
    vec2 fissure=schist(st,grain1,coarse);
    c*=1.-fissure.x*open*(wet?.59:.49);
    c+=edgeLight*fissure.y*open*(.19+.47*grain2);
    c+=lip*pocket*albedo*(.18+.73*silica);
  }
  result=vec4(finishSurface(shoulder(c)),1.);
}
`;


// Front-to-back integration through burning gas over the split logs. Each
// sample moves through a 3D noise field advected upward at a varying speed.
// A compact local depth pass resolves the near surface of the actual
// fuel pile in the same perspective as the flame. The screen-space origin
// of the whole scene does not enter this projection.
const fuelProjection=`
const vec2 fuelOrigin=vec2(0.,168.),fuelExtent=vec2(164.,82.);
`;
export const fuelVertex=common+fuelProjection+oakMotion+`
layout(location=0) in vec3 position;
layout(location=4) in vec4 skin;
out float surfaceZ;
void main(){
  vec3 fuel=position,n=vec3(0.);
  settle(fuel,n,int(skin.w));
  surfaceZ=(fuel.z-2120.)/320.;
  vec3 ray=fuel-flameEye;
  vec2 coord=flameEye.xy+ray.xy*((2156.-flameEye.z)/ray.z);
  gl_Position=vec4((coord-fuelOrigin)/fuelExtent,surfaceZ*2.-1.,1.)*ray.z;
}
`;
export const fuelFragment=common+`
in float surfaceZ;
out vec4 result;
void main(){result=vec4(surfaceZ,0.,0.,1.);}
`;
export const flameVertex=common+`
out vec3 plane;
void main(){
  vec2 uv=vec2(gl_VertexID&1,gl_VertexID>>1);
  plane=vec3((uv.x-.5)*438.,-88.+uv.y*309.,2156.);
  gl_Position=project(plane);
}
`;
export const flameFragment=common+fuelProjection+`
uniform highp sampler2D fuelDepth;
in vec3 plane;
out vec4 result;
uniform highp sampler3D turbulence;
float gaseous(vec3 p){
  return textureLod(turbulence,(p+.5)/64.,0.).r;
}
void main(){
  if(mode>1.5)discard;
  vec3 eye=flameEye;
  if(reflected>0.)eye.y=482.-eye.y;
  vec3 dir=(plane-eye)/(plane.z-eye.z);
  vec3 p=plane+dir*124.;
  float height=205.-p.y;
  float h=max(0.,height);
  vec2 path=vec2(p.x*.044-h*.003,h*.032-t*2.89);
  float lift=noise(path+vec2(6.1,t*.317));
  float pull=noise(path*.54+vec2(37.73,t*.91));
  float curl=sin(h*.071-t*4.7)*.36+sin(h*.119-t*6.2+p.x*.084)*.34;
  float air=1.;
  vec3 colour=vec3(0.);
  float dist=length(vec2(p.x,h*.47));
  // Stop the integral at the first visible log, coal or lip. Filter the
  // termination across one slice at the moving wood/flame intersection.
  float stopZ=160.;
  if(reflected<.5&&height<82.&&abs(p.x)<158.){
    vec2 lookup=.5+.5*(plane.xy-fuelOrigin)/fuelExtent;
    stopZ=320.*textureLod(fuelDepth,lookup,0.).r-160.;
  }
  if(height> -17.&&dist<151.&&height<180.){
    // Unequal ignition sites phase independently and shed their hot gas
    // into the updraft. Sample in advected time so jets bend as they rise.
    float lag=t-h*.0086;
    vec3 jetsAt=vec3(-44.,4.,51.)+sin(vec3(5.04,3.19,4.13)*lag+vec3(.1,1.92,4.6))*vec3(6.,8.,7.);
    vec3 strengthAt=.52+.48*sin(vec3(4.08,6.29,3.57)*lag+vec3(.42,2.81,5.39)+.67*sin(2.08*lag));
    vec3 advect=vec3(t*.39,-t*4.08,16.5+t*.47);
    float dx=(lift-.5)*min(21.,h*.33+8.)+curl*h*.081+2.3*sin(t*5.+h*.142);
    float strength=clamp(1.-h/146.,0.,1.);
    float stem=10.+h*.023;
    // Integrate burning sheets along the ray. Advect the small eddies with
    // the plume so their curls travel up into the thin orange fringe.
    vec3 drift=vec3(.63,-4.25,.47)*t;
    // Double the optical interval in the small mirrored view. The main
    // march keeps all 25 slices and integrates the fine curl field.
    int stepSize=reflected>.5?2:1;
    // Intersect the ray with the elliptical fuel cone before marching.
    // For q = p + dir*z, decay <= 1.32 is |a + b*z| <= r + k*z.
    // Keep the original depth lattice (even indices in the mirror) so
    // movement of the cone cannot slide samples along the ray or pop.
    vec2 a=vec2((p.x+dx)*.89,(pull-.5)*18.56);
    vec2 b=vec2(dir.x*.89,1.16);
    float r=98.*(1.32-(208.-p.y)*.0078),k=98.*.0078*dir.y;
    float qa=dot(b,b)-k*k,qb=dot(a,b)-r*k,qc=dot(a,a)-r*r;
    float disc=qb*qb-qa*qc;
    float halfSpan=sqrt(max(0.,disc));
    float low=(-qb-halfSpan)/qa,high=(-qb+halfSpan)/qa;
    int first=int(clamp(ceil((low+96.-.01)/(8.*float(stepSize))),0.,25.))*stepSize;
    int last=disc<0.?-1:int(clamp(floor((min(high,stopZ+4.)+96.+.01)/8.),-1.,24.));
    for(int i=first;i<=last;i+=stepSize){
      float z=-96.+8.*float(i);
      vec3 q=p+dir*z;
      float altitude=208.-q.y;
      vec2 ground=vec2(q.x+dx,z+(pull-.5)*16.);
      float radial=length(ground*vec2(.89,1.16));
      float decay=radial/98.+altitude*.0078;
      if(decay>1.32||altitude<0.)continue;
      vec3 point=vec3(ground.x,altitude,ground.y);
      vec3 flow=point*vec3(.081,.038,.044)+advect;
      flow.x+=.54*lift+.097*sin(altitude*.154+z*.047-t*7.3);
      float f1=gaseous(flow);
      vec3 twist=vec3(.95,-.46,.31)*(f1-.5);
      float f2=gaseous(flow*2.09+twist+drift*.22);
      float f3=gaseous(flow*4.31+twist*2.+(f2-.5)-drift*.28);
      float f4=reflected>.5?f3:gaseous(flow*8.9+twist*3.3+f3-drift*.92);
      float f=.42*f1+.32*f2+.17*f3+.09*f4;
      float ridge=1.-abs(f2*2.-1.);
      float fissure=sin(.179*ground.x+.046*altitude+3.7*f1+.031*z);
      float hot=.604-decay+(f-.527)*2.16+fire*.46+.12*fissure+.092*ridge;
      // Short jets around the outer ring of coals alternate with taller
      // plumes between the radially stacked wood. Move the height field
      // upward with the gas, leaving each ignition point on the bed.
      float rootHeat=1.-smoothstep(12.,61.,altitude);
      float jets=exp(-sq((radial-85.)/23.))*(.5+.5*sin(.186*ground.x+.07*z+3.1*f1));
      hot+=(.108+.426*jets)*rootHeat;
      // Keep ignition on the coals and pull the upper tongues inward
      // with the hot central updraft, away from the seating arc.
      hot-=.62*smoothstep(80.,113.,length(vec2(q.x,z)));
      hot-=.61*smoothstep(62.,119.,altitude)*smoothstep(11.,45.,abs(q.x));
      // Finer filaments survive the falloff in the outer layer of gas.
      hot+=.134*sin(ground.x*.40+7.6*f1+3.2*f2+altitude*.096);
      hot-=.076*abs(z)*.015;
      vec3 span=(vec3(ground.x)-jetsAt*(1.-.0024*altitude))/vec3(stem,13.,10.);
      vec3 local=(vec3(z)-vec3(-18.,7.,-26.))*.027;
      vec3 tongues=exp(-span*span-local*local);
      hot+=dot(tongues,vec3(.14,.184,.13)+strengthAt*vec3(.37,.39,.34));
      hot+=.165*exp(-sq((ground.x-5.)/19.))*(.25+.75*strength);
      hot+=.13*exp(-sq((ground.x+3.)/7.5))*smoothstep(40.,86.,altitude);
      hot-=.053*(1.-max(max(tongues.x,tongues.y),tongues.z));
      // Resolve the thin reaction fronts in the rising fuel without
      // another volume lookup or a noisy screen-space overlay.
      float front=1.-smoothstep(.025,.21,abs(f3+.44*f4-.692));
      hot+=.105*(front-.38)+.089*(f4-.5);
      float filament=1.-smoothstep(.034,.27,abs(hot-.328));
      float gas=smoothstep(.132,.297,hot)*(.167+.121*front+.072*filament);
      gas*=.72+.38*smoothstep(.17,.86,f2+.17*f3);
      gas*=smoothstep(1.,12.,altitude)*(.49+.65*ridge);
      gas*=smoothstep(-4.,4.,stopZ-z);
      // The outer bed has cooler, separated wisps. Clear gaps between
      // tongues reveal the ember crust and the split ends of the logs.
      float bed=smoothstep(4.,32.,altitude);
      gas*=mix(.21+.83*smoothstep(.19,.82,f2),1.,bed);
      if(stepSize==2)gas*=2.-gas;
      vec3 energy=mix(vec3(1.26,.40,.036),vec3(1.68,1.12,.307),smoothstep(.144,.415,hot));
      energy=mix(energy,vec3(1.59,1.395,.947),smoothstep(.27,.675,hot+.124*front));
      // Keep luminous threads distinct from the duller soot-rich gas.
      float sheet=filament*front;
      energy*=1.-vec3(.023,.11,.156)*(1.-ridge)*(.69+.31*bed);
      energy+=vec3(.27,.188,.092)*sheet;
      colour+=air*energy*gas;
      air*=1.-gas;
      if(air<.025)break;
    }
  }
  // Map the hot front before blending into the stone and wood. A hard
  // clamp otherwise merges adjacent yellow sheets into a flat white patch.
  vec2 excess=max(vec2(0.),colour.gb-vec2(.71,.67));
  colour.gb-=excess*excess/(vec2(.44,.46)+excess);
  float plumeHeight=clamp(h/275.,0.,1.);
  float plumeX=p.x+(sin(t*.73+h*.024)*19.+28.*sin(.41*t)+29.)*plumeHeight;
  vec2 plumeUV=vec2(plumeX*.018,h*.016-t*.83);
  float soot=.62*noise(plumeUV+.76*noise(plumeUV*2.1))+.38*noise(plumeUV*3.+vec2(t*.23,-t*.34));
  float smoke=bell(vec2(plumeX/(21.+65.*plumeHeight),(plumeHeight-.51)*2.99))*
    smoothstep(.27,.82,soot)*smoothstep(.06,.33,plumeHeight)*.47;
  float wisps=noise(plumeUV*5.21+vec2(soot*2.,-t*.33));
  smoke*=.68+.56*wisps;
  float heat=bell(vec2(p.x/85.,(height-69.)/77.))*(.175+fire*.32);
  float intensity=bell(vec2(p.x/133.,(height-33.)/124.))*(.097+fire*.29);
  float edge=1.-smoothstep(155.,217.,abs(plane.x));
  edge*=smoothstep(-87.,-47.,plane.y)*(1.-smoothstep(195.,220.,plane.y));
  colour+=air*(heat*vec3(1.28,.712,.186)+intensity*vec3(1.11,.633,.238)+smoke*mix(vec3(.58,.39,.26),vec3(.28,.36,.425),plumeHeight));
  result=vec4(colour*edge,(1.-air*(1.-smoke))*edge);
}
`;
export const moteVertex=common+`
layout(location=0) in vec4 point;
layout(location=1) in vec4 colour;
out vec2 coord;
out vec4 tint;
void main(){
  vec2 corner=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  coord=corner*2.-1.;
  float q=point.z;
  // Fireflies use inverse depth. Cinders carry the actual depth of
  // their trajectory and a projected velocity in design pixels/second.
  bool spark=q>100.;
  float z=spark?q:clamp(2880./q,1024.,4310.);
  vec3 pos=vec3((point.xy-origin)*z/f,z);
  vec3 view=viewAt(pos);
  vec2 extent=coord*(point.w*.5);
  tint=colour;
  if(spark){
    float speed=length(colour.zw);
    vec2 dir=speed>.01?colour.zw/speed:vec2(0.,-1.);
    // Integrate approximately a 1/105 s exposure along the image-plane
    // motion. Bound the trail so the fastest impulse stays a hot fleck.
    float stretch=sqrt(1.+sq(min(2.65,speed*.066/point.w)));
    extent=extent.x*vec2(dir.y,-dir.x)+extent.y*dir*stretch;
    tint=vec4(colour.x*vec3(1.,colour.y,.013+.46*sq(colour.y)),-stretch);
  }
  view.xy+=extent*z/f;
  gl_Position=screen(view);
}
`;
export const moteFragment=common+`
in vec2 coord;
in vec4 tint;
out vec4 result;
void main(){
  float r2=dot(coord,coord);
  if(r2>1.||mode>1.5)discard;
  if(tint.w<0.){
    float stretch=-tint.w;
    // A short cooler wake trails the incandescent core. Keep the outer
    // air glow round and spread core energy across the exposure.
    float head=exp(-r2*86.);
    float tail=exp(-104.*sq(coord.x)-54.*sq(coord.y+.089));
    float halo=exp(-8.*(sq(coord.x)+sq(coord.y*stretch)));
    vec3 hot=vec3(1.19,1.36,1.22)*tint.rgb+vec3(.39,.27,.116)*tint.r;
    vec3 glow=tint.rgb*(.155*halo+vec3(.41,.24,.13)*tail);
    result=vec4(glow+hot*head*inversesqrt(stretch),0.);
    return;
  }
  float glow=exp(-r2*6.)*.185+exp(-r2*28.)*.307;
  float core=exp(-r2*tint.w);
  vec3 col=tint.rgb*(glow+core*1.21)+vec3(.52,.42,.27)*core*max(tint.r,tint.g);
  result=vec4(col,0.);
}
`;

const leafMotion=`
vec3 windPosition(out int species){
  vec3 p=position;
  float a=t*.84+skin.x+position.x*.012;
  float group=floor(skin.y*.25),sway=skin.y-group*4.;
  p.x+=sway*(sin(a)+.43*sin(t*1.71+position.z*.011));
  p.y+=sway*.57*cos(t*1.15+skin.x*.54+position.x*.017);
  p.z+=sway*.81*sin(t*1.32+skin.x*.7);
  species=40+int(group);
  return p;
}
`;
export const topVertex=common+attribs+skinning+`
void main(){
  vec3 p,n;transform(p,n);
  gl_Position=vec4(skyCoord(p)*2.-1.,1.);
}
`;
export const stoneDepthVertex=common+attribs+oakMotion+`
void main(){
  vec3 p=position,n=normal;
  settle(p,n,int(skin.w));
  gl_Position=vec4(skyCoord(p)*2.-1.,1.);
}
`;
export const gardenDepthVertex=common+attribs+leafMotion+`
void main(){
  vec3 p=windPosition(kind);
  uv=coords;
  gl_Position=vec4(skyCoord(p)*2.-1.,1.);
}
`;
export const gardenDepthFragment=common+`
in vec2 uv;
flat in int kind;
void main(){
  if(kind==40||kind==41){
    vec2 st=uv*.5+vec2(kind==41?.5:0.,0.);
    if(texture(frondMap,st).a<.41)discard;
  }
}
`;
export const leafVertex=common+attribs+leafMotion+sampleStrips+`
void main(){
  world=windPosition(kind);uv=coords;
  // Inverse transpose of the wind field at this vertex. A wet highlight
  // must rotate with the blade, including when the camera is still.
  float sway=mod(skin.y,4.);
  float dx=1.+.012*sway*cos(t*.84+skin.x+position.x*.012);
  float dy=-.00969*sway*sin(t*1.15+skin.x*.54+position.x*.017);
  float dz=.00473*sway*cos(t*1.71+position.z*.011);
  float nx=(normal.x-dy*normal.y)/dx;
  N=normalize(vec3(nx,normal.y,normal.z-dz*nx));
  channel=stripSample(world);
  base=albedo.rgb*2.;openness=vec2(1.);
  gl_Position=project(world);
}
`;
// Use the same wind, atlas tile and mip bias for colour and coverage.
// Prefill only the interior, well inside the fully opaque threshold (.66).
// This leaves a guard band for mip interpolation on slanting blades.
const bladeAtlas=`
vec4 bladeSample(vec2 atlasUV){return texture(frondMap,atlasUV,-.37);}
vec2 bladeUV(vec2 st,int species){return .5*st+vec2(species==41?.5:0.,0.);}
`;
// Compile the alpha tests into their respective programs. Solid branches
// use early Z and never sample the silhouette atlas.
const foliage=(solid,pass="mixed")=>common+inputs+stripResponse+bladeAtlas+`
uniform highp samplerCube roofLight;
uniform bool coreOnly;
void main(){
  vec3 v=observer(),n=normalize(N);
  if(dot(v,n)<0.)n=-n;
  vec3 leaf=base;
  float coverage=1.,dew=0.,cuticle=0.;
  if(${solid?"false":"true"}){
    vec2 atlasUV=bladeUV(uv,kind);
    vec4 leafMap=bladeSample(atlasUV);
    ${pass==="body"?"if(coreOnly){if(leafMap.a<.91)discard;return;}":""}
    vec3 relief=texture(frondMap,atlasUV+vec2(0.,.5),-.26).rgb*2.-1.;
    coverage=smoothstep(.135,.66,leafMap.a);
    if(${pass==="body"?"coverage<1.":pass==="edge"?"coverage<.06||coverage>=1.":"coverage<.06"})discard;
    // The normal map follows the bending ribbon in its own tangent frame.
    vec3 qx=dFdx(world),qy=dFdy(world);
    vec2 sx=dFdx(uv),sy=dFdy(uv);
    vec3 tr=qx*sy.y-qy*sx.y;
    vec3 T=tr*inversesqrt(max(1.e-16,dot(tr,tr)))*sign(sx.x*sy.y-sx.y*sy.x);
    vec3 br=qy*sx.x-qx*sy.x;
    vec3 B=br*inversesqrt(max(1.e-16,dot(br,br)))*sign(sx.x*sy.y-sx.y*sy.x);
    n=normalize(n+(T*relief.x+B*relief.y)*.77);
    leaf*=leafMap.rgb*vec3(.93,1.05,1.19);
    leaf*=.77+.27*noise(world.xz*.02+world.y*.013);
    if(kind==41){
      // The four source leaves have different midribs. Use local atlas
      // coordinates for the wax layer so it never slips in the wind.
      vec2 blade=fract(uv*2.);
      float centre=mix(.47,.38,step(.5,uv.x))+(blade.y-.5)*(.08+.131*step(.5,uv.x));
      float rib=blade.x-centre;
      float side=sign(rib);
      float angle=blade.y*29.1-abs(rib)*14.4+1.12*sq(rib)+.61*side;
      float micro=angle*5.+.23*sin(13.*angle);
      float aa=1.-smoothstep(.14,.6,fwidth(micro));
      float stria=.5+.5*cos(6.28318*micro);
      float ridge=exp(-abs(rib)*113.);
      cuticle=noise(blade*vec2(84.,147.))*.68+.32*noise(blade*34.);
      float tissue=1.-.27*ridge+.14*(cuticle-.52)+.061*aa*(stria-.5);
      n=normalize(n+T*(.14*ridge*side+.061*aa*(stria-.5))+B*(cuticle-.51)*.097);
      leaf=mix(leaf,vec3(lum(leaf))*.8,.25)*tissue+vec3(.023,.045,.016)*ridge;
      vec2 cell=blade*vec2(24.,33.);
      float drop=noise(floor(cell)+.5);
      vec2 centreD=vec2(.24+.47*noise(floor(cell)+vec2(13.5,4.5)),.29+.36*noise(floor(cell)+vec2(2.5,12.5)));
      vec2 bead=(fract(cell)-centreD)*vec2(1.,1.14);
      float radius=.06+.14*drop;
      float density=smoothstep(.78,.94,drop)*(1.-smoothstep(.12,.53,max(fwidth(cell.x),fwidth(cell.y))));
      dew=density*(1.-smoothstep(radius*.49,radius,length(bead)));
      n=normalize(n+dew*(T*bead.x+B*bead.y)*7.);
      leaf*=1.-dew*.36;
    }
  }else if(kind==46){
    float lateral=uv.x*2.-1.,arm=abs(lateral),blade=uv.y*9.;
    float branch=blade-.5+.061*sin(arm*4.+.37*blade);
    float dist=abs(fract(branch+.5)-.5);
    float rib=exp(-arm*62.);
    float veins=exp(-dist*24.)*smoothstep(.01,.17,arm);
    float angle=(branch*5.8+arm*3.4+.38*sin(arm*4.5+branch*3.))*6.283;
    float folds=cos(angle)*(1.-smoothstep(.7,3.5,fwidth(angle)));
    vec2 st=vec2(uv.x,uv.y*2.);
    float grain=noise(st*92.);
    cuticle=.28*noise(st*19.)+.52*grain+.2*noise(st*171.);
    float variegation=.62+.52*cuticle+.061*folds+.51*veins+.71*rib;
    leaf=leaf*variegation+vec3(.115,.115,.031)*(rib+.41*veins);
    // The fine venation forks from each secondary rib. Integrate down
    // to the pixel footprint so the network dissolves cleanly at distance.
    float vascular=arm*21.-dist*4.8+.38*sin(12.*branch+arm*23.)+.53*grain;
    float aa=max(.018,fwidth(vascular));
    float filaments=(1.-smoothstep(.021,.054+aa*.57,abs(fract(vascular)-.5)))
      *(1.-smoothstep(.18,.62,aa))*smoothstep(.055,.37,arm);
    leaf+=vec3(.022,.052,.011)*(filaments+.97*veins);
    float net=noise(st*vec2(111.,159.)+1.16*grain);
    leaf*=.89+.19*net;
    n=normalize(n+vec3(.058*sign(lateral),-.051,.014)*(net-.5));
    leaf*=.86+.21*grain+.09*cuticle;
    vec2 dropCell=st*vec2(19.,15.);
    float seed=noise(floor(dropCell)+.5);
    vec2 bead=fract(dropCell)-vec2(.27+.42*seed,.49+.23*sin(seed*36.));
    float radius=.029+.083*seed;
    float aaDrop=max(.004,fwidth(bead.x)+fwidth(bead.y));
    float distance=length(bead*vec2(1.12,.915));
    float presence=smoothstep(.64,.93,seed)*(1.-smoothstep(.11,.31,aaDrop));
    dew=presence*(1.-smoothstep(radius*.72,radius+.27*aaDrop,distance));
    float glint=length(bead+vec2(.28,.36)*radius);
    float catchlight=1.-smoothstep(.09*radius,.36*radius+.23*aaDrop,glint);
    leaf*=1.-.48*dew;
    leaf+=dew*vec3(.58,.81,.94)*catchlight;
    n=normalize(n+vec3(.016*folds+.087*sign(lateral)*rib,.013*folds+.058*veins,0.)
      +vec3(.103,.068,.03)*(cuticle-.5)+vec3(bead*dew*5.,0.)+vec3(.016*filaments,.01*filaments,0.));
  }else if(kind==45){
    float rib=exp(-abs(uv.x-.5)*24.);
    float duct=uv.y*64.-abs(uv.x-.5)*7.;
    float veins=pow(max(0.,cos(duct)),6.)*(1.-smoothstep(1.4,4.1,fwidth(duct)));
    float speck=noise(uv*vec2(17.,79.));
    leaf*=(.55+.43*uv.y+.21*veins+.41*rib+.21*speck);
    n=normalize(n+vec3((uv.x-.5)*.12,(speck-.5)*.094+.07*veins,.017));
  }else if(kind>=43){
    leaf*=.68+.33*uv.y;
  }else{
    float a=abs(uv.x-.5)*2.;
    float vein=pow(max(0.,cos(uv.y*116.-a*7.)),9.);
    float mottled=noise(uv*vec2(14,27)+world.xy*.064);
    float rib=1.-smoothstep(0.,.081,a);
    leaf*=.65+vein*.28+rib*.99+mottled*.47;
    n=normalize(n+vec3((uv.x-.5)*.28,vein*.045,0.));
  }
  if(mode>1.5){result=vec4(vec3(.2+.32*abs(n.x)),1.);return;}
  vec3 diff=hearth+vec3(fire*46.,fire*-84.,0.)-world;
  vec3 l=normalize(diff),s=opening;
  float lightWind=skyVisibility(world,normalize(N));
  float warmOpen=fireVisibility(diff,normalize(N));
  // The leaf has a translucent pigment layer and a clear wax layer. Keep
  // the specular colour independent of chlorophyll and front/back lighting.
  float nl=dot(n,l),ns=dot(n,s);
  float front=max(0.,nl),sky=max(0.,ns),through=max(0.,-ns);
  float facing=clamp(dot(n,v),0.,1.),edge=1.-facing;
  float near=1.-smoothstep(1400.,2650.,world.z);
  float wet=noise(world.xz*.23);
  float wick=1.-smoothstep(300.,1110.,abs(world.z-2280.));
  float heat=warmOpen/(.71+dot(diff,diff)*.0000028);
  float dappling=noise(world.xz*.019+world.y*vec2(.023,.015));
  float canopy=smoothstep(.27,.78,dappling*.82+wet*.18);
  vec3 lamps=vec3(sign(world.x)*706.,-25.,2210.)-world;
  float sconce=(.89+fire*.67)/(1.+dot(lamps,lamps)*.000006);
  vec3 colour=leaf*(.29+moon*sky*1.03+torch*(front*.97+.16)*(.86+wick*.31+fire)*heat);
  colour+=leaf*(through*(vec3(.43,.69,.31)+wet*vec3(.15,.245,.12))+.36*torch*max(0.,-nl));
  colour+=leaf*vec3(.196,.249,.049)*sq(sq(max(dot(l,-v),0.)));
  colour*=mix(vec3(.565,.60,.663),vec3(1.12,1.074,1.08),canopy);
  colour*=mix(vec3(.39,.445,.52),vec3(.935,.974,1.),lightWind)*(.89+.20*wet);
  colour+=leaf*vec3(.58,.82,.31)*lightWind*through*through*(.43-near*.19);
  colour+=vec3(1.,.64,.26)*sconce*(.36*leaf+.065*edge*edge);
  vec3 c=colour*mix(vec3(1.),vec3(.715,.66,.784),near);
  // Filter the probe at the larger of the material roughness and the
  // pixel footprint. A receding wet leaflet should not sparkle on and off.
  vec3 R=reflect(-v,n);
  float wax=.45+.36*wet+.16*cuticle;
  float micro=clamp(.38+.19*(1.-wax)-.28*dew,.07,.61);
  float mip=clamp(2.93-1.97*wax-1.54*dew,0.,3.);
  float footprint=max(dot(dFdx(R),dFdx(R)),dot(dFdy(R),dFdy(R)));
  float roughness=clamp(.5*log2(1.+footprint*384.),0.,2.55);
  vec3 glass=textureLod(roofLight,R,max(mip,roughness)).rgb*7.96875;
  float grazing=edge*edge*edge*edge*edge;
  float reflectance=.106+.346*grazing+.026*cuticle;
  float aperture=.38+.62*lightWind;
  c+=glass*reflectance*(.66+1.16*near+1.24*dew)*aperture;
  c+=vec3(.8,.89,.95)*dew*(.047+.43*glass.b);
  if(kind==46){
    c+=leaf*vec3(.078,.087,.023)*(.7+cuticle);
    c+=vec3(.28,.31,.09)*sq(edge)*through*canopy;
  }
  c+=min(vec3(.42),specular(n,v,l,micro,vec3(.058)))*torch*(.9+.3*wick+fire);
  vec3 warm=normalize(v+normalize(lamps));
  float polish=pow(max(dot(n,warm),0.),32.);
  c+=vec3(1.,.66,.28)*sconce*polish*(.32+.41*cuticle+.85*dew);
  float glint=pow(max(dot(n,normalize(v+l)),0.),19.);
  c+=vec3(1.,.61,.24)*near*(.47+fire)*glint*(.42+wet);
  c+=moon*(.093*edge*edge+.106*max(0.,-n.y))*near;
  c+=glancingLight(c,n,v,.68);
  c+=channelGlint(n,v,.78,.85)*(.82+.78*cuticle+.55*dew);
  // Moving wax specular in the aperture and warm reflected strip lights.
  float crown=pow(max(0.,dot(n,normalize(v+opening))),mix(37.,94.,wax));
  c+=vec3(.75,.89,1.)*crown*aperture*(.14+.42*cuticle+.31*dew);
  c=mix(c,vec3(.039,.096,.128),.26*smoothstep(2470.,3510.,world.z));
  if(kind==46||kind==45||kind==42||kind==40||kind==41){
    float close=1.-smoothstep(1310.,1820.,world.z);
    // Cool wet peaks remain nearly colourless above the deep green body.
    float pigment=1.-smoothstep(.077,.35,lum(c));
    c*=mix(vec3(1.),vec3(.58,.832,.49),close*pigment);
  }
  if(kind==46)c=c/(1.+.43*max(vec3(0.),c-.29));
  result=vec4(finishSurface(c),coverage);
}
`;

export const leafFragment=foliage(false);
export const bladeBodyFragment=foliage(false,"body");
export const bladeEdgeFragment=foliage(false,"edge");
export const solidFragment=foliage(true);

// A wide paraboloid at the flame covers the seating arc, including the
// performers beside the fire. The depth sample stores radial distance.
export const shadowVertex=common+attribs+skinning+`
void main(){
  vec3 p,n;transform(p,n);
  vec3 d=p-(hearth+vec3(46.*fire,-84.*fire,0.));
  float range=length(d)/940.;
  d=normalize(d);
  gl_Position=vec4(d.xy*vec2(.61,1.38)/(1.+d.z),range*2.-1.,1.);
}
`;
export const shadowFragment=common+`
void main(){}
`;

// Low frequency light gather. The threshold deliberately leaves the white
// ceramic shells and most of the blue architecture below the bloom knee.
export const glowFragment=common+`
uniform sampler2D sceneColour;
in vec2 uv;
out vec4 result;
void main(){
  vec2 texel=1./vec2(textureSize(sceneColour,0));
  vec3 c=vec3(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    vec3 a=texture(sceneColour,uv+vec2(i,j)*texel*3.47).rgb;
    c+=a*smoothstep(.47,.98,max(a.r,max(a.g,a.b)))*(.36+.64*lum(a));
  }
  result=vec4(c/9.,1.);
}
`;
export const finishFragment=common+`
uniform sampler2D sceneColour,softLight;
in vec2 uv;
out vec4 result;
void main(){
  vec2 texel=1./vec2(textureSize(sceneColour,0));
  vec3 rgb=texture(sceneColour,uv).rgb;
  vec3 a=texture(sceneColour,uv+texel*vec2(-.63,.63)).rgb;
  vec3 b=texture(sceneColour,uv+texel*.63).rgb;
  vec3 c=texture(sceneColour,uv-texel*.63).rgb;
  vec3 d=texture(sceneColour,uv+texel*vec2(.63,-.63)).rgb;
  float l=lum(rgb),nw=lum(a),ne=lum(b),sw=lum(c),se=lum(d);
  float low=min(l,min(min(nw,ne),min(sw,se)));
  float high=max(l,max(max(nw,ne),max(sw,se)));
  float contrast=high-low;
  if(contrast>max(.07,high*.16)){
    vec2 tangent=vec2(sw+se-nw-ne,nw+sw-ne-se);
    tangent=texel*clamp(tangent/(min(abs(tangent.x),abs(tangent.y))+.051),-4.,4.);
    vec3 smoothPair=(texture(sceneColour,uv+tangent*.235).rgb+texture(sceneColour,uv-tangent*.235).rgb)*.5;
    rgb=mix(rgb,smoothPair,.51)+((a+b+c+d)*.25-rgb)*.11;
  }
  if(mode<1.5){
    vec3 soft=texture(softLight,uv).rgb;
    vec2 g=vec2(.004,.007);
    soft=soft*.36+.16*(texture(softLight,uv+g).rgb+texture(softLight,uv-g).rgb+
      texture(softLight,uv+vec2(-g.x,g.y)).rgb+texture(softLight,uv+vec2(g.x,-g.y)).rgb);
    rgb+=soft*.21;
    float vignette=dot(uv-.5,uv-.5);
    rgb*=1.038-.285*vignette;
    rgb=rgb*vec3(1.025,1.008,.986)+vec3(-.004,.0005,.004);
  }
  result=vec4(rgb,1.);
}
`;
