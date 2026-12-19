// Offline short-range hemispherical visibility. No renderer or network
// dependencies. Run through bake-occlusion.mjs, which supplies the same
// packed geometry and frond coverage used by each runtime detail tier.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <cstdint>
using namespace std;
struct V {
  float x,y,z;
  float operator[](int a)const{return a==0?x:a==1?y:z;}
  V operator+(V a)const{return {x+a.x,y+a.y,z+a.z};}
  V operator-(V a)const{return {x-a.x,y-a.y,z-a.z};}
  V operator*(float f)const{return {x*f,y*f,z*f};}
  V operator*(V a)const{return {x*a.x,y*a.y,z*a.z};}
};
float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
V cross(V a,V b){return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
V unit(V a){return a*(1.f/sqrtf(max(1e-15f,dot(a,a))));}
V lower(V a,V b){return {min(a.x,b.x),min(a.y,b.y),min(a.z,b.z)};}
V upper(V a,V b){return {max(a.x,b.x),max(a.y,b.y),max(a.z,b.z)};}
struct Vertex {V p,n;float u,v,rest[6],kind;};
static_assert(sizeof(Vertex)==60);
struct Face {V a,e,f,mid;uint32_t ia,ib,ic;};
struct Box {
  V lo{1.e8f,1.e8f,1.e8f},hi{-1.e8f,-1.e8f,-1.e8f};
  int start,end,left=-1,right=-1,axis=0;
  void include(V v){lo=lower(lo,v);hi=upper(hi,v);}
};
vector<Vertex> verts;
vector<Face> faces;
vector<Box> nodes;
vector<unsigned char> mask(1024*1024);
int split(int start,int end){
  Box b,centres;
  b.start=start;b.end=end;
  int id=nodes.size();nodes.emplace_back();
  for(int i=start;i<end;i++){
    auto &t=faces[i];b.include(t.a);b.include(t.a+t.e);b.include(t.a+t.f);centres.include(t.mid);
  }
  if(end-start>6){
    V l=centres.hi-centres.lo;
    int axis=l.y>l.x?1:0;if(l.z>l[axis])axis=2;
    const int half=(start+end)/2;
    nth_element(faces.begin()+start,faces.begin()+half,faces.begin()+end,
      [=](const Face &a,const Face &c){return a.mid[axis]<c.mid[axis];});
    b.axis=axis;b.left=split(start,half);b.right=split(half,end);
  }
  nodes[id]=b;return id;
}
bool visibleLeaf(const Face &f,float u,float v){
  const auto &a=verts[f.ia],&b=verts[f.ib],&c=verts[f.ic];
  if(a.kind!=40.f&&a.kind!=41.f)return true;
  const int x=int((a.u*(1-u-v)+b.u*u+c.u*v)*512)+(a.kind==41.f?512:0);
  const int y=int((a.v*(1-u-v)+b.v*u+c.v*v)*512);
  return mask[clamp(y,0,511)*1024+clamp(x,0,1023)]>=104;
}
float cast(V origin,V dir,float limit){
  auto inverse=[](float v){return 1.f/(fabsf(v)<1.e-9f?1.e-9f:v);};
  V inv{inverse(dir.x),inverse(dir.y),inverse(dir.z)};
  int stack[48]={0},n=1;
  while(n){
    const Box &b=nodes[stack[--n]];
    V t=(b.lo-origin)*inv,u=(b.hi-origin)*inv;
    V p=lower(t,u),q=upper(t,u);
    if(max(max(p.x,p.y),max(p.z,0.f))>min(min(q.x,q.y),min(q.z,limit)))continue;
    if(b.left>=0){
      bool flipped=dir[b.axis]<0;
      stack[n++]=flipped?b.left:b.right;
      stack[n++]=flipped?b.right:b.left;
      continue;
    }
    for(int j=b.start;j<b.end;j++){
      const auto &f=faces[j];
      V h=cross(dir,f.f),s=origin-f.a;
      float det=dot(f.e,h);
      if(fabsf(det)<1e-8f)continue;
      float a=dot(s,h)/det;
      if(a<0||a>1)continue;
      V q=cross(s,f.e);
      float c=dot(dir,q)/det;
      if(c<0||a+c>1)continue;
      float d=dot(f.f,q)/det;
      if(d>.065f&&d<limit&&visibleLeaf(f,a,c))limit=d;
    }
  }
  return limit;
}
void readBytes(void *data,size_t bytes){
  if(fread(data,1,bytes,stdin)!=bytes){fprintf(stderr,"Incomplete scene data\n");exit(2);}
}
int main(){
  readBytes(mask.data(),mask.size());
  array<int,5> offsets{};
  for(int mesh=0;mesh<4;mesh++){
    uint32_t header[2];readBytes(header,sizeof(header));
    unsigned int start=verts.size();
    verts.resize(start+header[0]);
    readBytes(verts.data()+start,header[0]*sizeof(Vertex));
    vector<uint32_t> idx(header[1]);readBytes(idx.data(),idx.size()*4);
    for(size_t i=0;i<idx.size();i+=3){
      uint32_t ai=idx[i]+start,bi=idx[i+1]+start,ci=idx[i+2]+start;
      V a=verts[ai].p,b=verts[bi].p,c=verts[ci].p;
      // The breaking billet moves in the depth and shadow passes. Do
      // not bake its raised pose into the coals, or apply leaf alpha to it.
      if(verts[ai].kind==39.f||(mesh==2&&verts[ai].kind>=40.f))continue;
      V normal=cross(b-a,c-a);
      if(dot(normal,normal)>1.e-10f)faces.push_back({a,b-a,c-a,(a+b+c)*(1.f/3),ai,bi,ci});
    }
    offsets[mesh+1]=verts.size();
  }
  split(0,int(faces.size()));
  vector<unsigned char> result(verts.size());
  for(int m=0;m<4;m++){
    const int rays=m==3?48:128;
    const float dist=m==0?43.f:m==1?22.f:m==2?57.f:41.f;
    const float bias=m<2?.27f:m==2?.81f:.56f;
    const V skylight=unit(V{-.37f,-.84f,.41f});
    const auto quant=[](float a){return clamp(int(.5f+15.f*sqrtf(clamp(a,0.f,1.f))),0,15);};
    #pragma omp parallel for schedule(dynamic,128)
    for(int i=offsets[m];i<offsets[m+1];i++){
      auto &v=verts[i];
      V n=unit(v.n);
      if(dot(n,n)<.5f){result[i]=255;continue;}
      // Sample both sides of thin leaves and use the dominant side of a
      // solid. Do not bake a shadow from the hovering drone into a seat.
      V tangent=unit(cross(n,fabsf(n.y)>.91f?V{1,0,0}:V{0,1,0})),bitan=cross(n,tangent);
      float env=0,sky=0,weight=0;
      for(int j=0;j<rays;j++){
        float r2=(j+.5f)/rays,phi=j*2.39996323f;
        float side=(m==3&&(j&1))?-1.f:1.f;
        V d=n*(sqrtf(1-r2)*side)+(tangent*cosf(phi)+bitan*sinf(phi))*sqrtf(r2);
        float hit=cast(v.p+n*(side*bias),d,dist);
        float open=hit/dist;
        open=1.f-(1.f-open)*(1.f-open);
        float w=.095f+max(0.f,dot(d,skylight));
        env+=open;sky+=w*open;weight+=w;
      }
      result[i]=uint8_t(quant(env/rays)+16*quant(sky/weight));
    }
    fprintf(stderr,"Group %d, %d vertices at %d rays\n",m,offsets[m+1]-offsets[m],rays);
  }
  return fwrite(result.data(),1,result.size(),stdout)==result.size()?0:1;
}
