const {meta,implantSection,implantBend}=require('./model.cjs');

// Independent closed-body tetrahedra, not the calculator's open-patch flux.
function enclosed(p) {
  const ids=meta.indices;
  let sum=0;
  for (let i=0;i<ids.length;i+=3) {
    const a=3*ids[i],b=3*ids[i+1],c=3*ids[i+2];
    sum+=p[a]*(p[b+1]*p[c+2]-p[b+2]*p[c+1])
        +p[a+1]*(p[b+2]*p[c]-p[b]*p[c+2])
        +p[a+2]*(p[b]*p[c+1]-p[b+1]*p[c]);
  }
  return sum*1e6/6;
}
function increase({buffer}) {
  return enclosed(new Float32Array(buffer,0,meta.vertices*3))-enclosed(new Float32Array(buffer,meta.vertices*12));
}

// Independent midpoint quadrature of horizontal rows. The 9% rear term
// is an elliptical half-section. The remaining depth is the upright front.
function shellVolume(m) {
  let across=0,vol=0;
  const n=720;
  for (let j=0;j<n;j++) {
    const a=(j+.5)*Math.PI/n;
    across+=Math.sin(a)**(2*m.exponent+1)*Math.PI/n;
  }
  for (let j=0;j<n;j++) {
    const b=(j+.5)*Math.PI/n;
    const r=implantSection(m,Math.cos(b));
    vol+=r.width*(.91*r.front*across+.09*r.rear*Math.PI/2)*Math.sin(b)*Math.PI/n;
  }
  return vol*m.width*m.height*m.projection/4000;
}

// Independent ray/triangle check. Project torso triangles into the implant
// frame and rasterize barycentric depth, using twice as many samples in each
// direction as the production section sweep. All distances are millimetres.
const torso=new Set(meta.torsoEdges.flat());
const faces=[], fixedFaces=[];
const mobile=new Set([...meta.patches.left[0],...meta.patches.right[0]]);
for (let i=0;i<meta.indices.length;i+=3) {
  const a=meta.indices[i],b=meta.indices[i+1],c=meta.indices[i+2];
  if (!torso.has(a) || !torso.has(b) || !torso.has(c)) continue;
  faces.push(a,b,c);
  if (!mobile.has(a) && !mobile.has(b) && !mobile.has(c) &&
      meta.template[3*a+1]>=1.05 && meta.template[3*a+2]>=-.03) fixedFaces.push(a,b,c);
}
// A witness on a triangle outside BOTH editable patches rules out a fit
// under this pose and the first-exit rule. A missing witness proves nothing.
function obstruction(result,region,includeRim=true,density=1,rimWidth=2) {
  const skin=new Float32Array(result.buffer,3*meta.vertices*4);
  return rayCheck({skin,faces:fixedFaces,region,witness:includeRim?'rim':'shell',density,rimWidth});
}
function clearance(buffer,region) {
  return rayCheck({skin:new Float32Array(buffer,0,3*meta.vertices),faces,region,checkRim:true});
}
// This pure numerical kernel is also executed against the browser's final
// subdivided surface, where the criterion is no intersection with the shell.
function rayCheck({skin,faces,region,side,witness=false,density=2,rimWidth=2,checkRim=false}) {
  if (side) {
    const mesh=current.solid.geometry;
    skin=mesh.attributes.position.array;
    faces=mesh.index.array;
    region=anatomy[side];
  }
  const {implant:m,sign}=region;
  if (!m.projection) return {covered:false,gap:null};
  const local=new Float64Array(skin.length);
  const c=Math.cos(m.yaw),s=Math.sin(m.yaw),up=Math.cos(m.pitch),tilt=Math.sin(m.pitch);
  for (let i=0;i<skin.length;i+=3) {
    const x=1000*(skin[i]-m.x),y=1000*(skin[i+1]-m.y),z=1000*(skin[i+2]-m.z);
    const h=x*s+z*c;
    local[i]=x*c-z*s;
    local[i+1]=up*y+tilt*h;
    local[i+2]=up*h-tilt*y;
  }
  const ny=40*density,nx=56*density;
  const rays=Array.from({length:ny+1},(_,i)=>{
    const v=Math.cos(Math.PI*i/ny);
    const row=implantSection(m,v);
    return {y:v*m.height/2,row,list:[]};
  });
  const half=m.width/2, extent=half+(witness||checkRim?rimWidth:0);
  for (let i=0;i<faces.length;i+=3) {
    const a=3*faces[i],b=3*faces[i+1],d=3*faces[i+2];
    const x=local[a],y=local[a+1],z=local[a+2];
    if (Math.min(x,local[b],local[d])>extent || Math.max(x,local[b],local[d])<-extent) continue;
    const lo=Math.min(y,local[b+1],local[d+1]), hi=Math.max(y,local[b+1],local[d+1]);
    if (hi<-m.height/2 || lo>m.height/2) continue;
    const bx=local[b]-x,by=local[b+1]-y,dx=local[d]-x,dy=local[d+1]-y;
    const det=bx*dy-by*dx;
    if (det<=0) continue;
    const face={offset:i,x,y,z,bx,by,dx,dy,bz:local[b+2]-z,dz:local[d+2]-z,det};
    const first=Math.max(0,Math.floor(Math.acos(Math.min(1,hi*2/m.height))*ny/Math.PI));
    for (let j=first;j<=ny && rays[j].y>=lo;j++) if (rays[j].y<=hi) rays[j].list.push(face);
  }
  let gap=Infinity, sampled=Infinity, strip=Infinity, hit=null;
  for (const [i,{row,y,list}] of rays.entries()) {
    for (let j=0;j<(row.width?nx+1:1);j++) {
      const u=Math.cos(j*Math.PI/nx),x=u*row.width*half;
      const z=m.projection*(.09+.91*row.front*(1-u*u)**m.exponent)-implantBend(m,x,y);
      if (!witness && sign*(m.x*1000+c*x+s*(tilt*y+up*z))<=0) return {covered:false,gap:null};
      let min=Infinity,edge=Infinity;
      // Reproduce the editor's 2 mm lateral edge stencil for fixed hits.
      const coarse=!(i%density || j%density);
      const rim=(witness==='rim' || checkRim && coarse) && sign*x>.3*m.width;
      for (let k=0;k<=(rim?1:0);k++) for (const t of list) {
        const offset=k*sign*rimWidth;
        const rx=x+offset-t.x,ry=y-t.y;
        const b=rx*t.dy-ry*t.dx;
        if (b<0 || b>t.det) continue;
        const d=t.bx*ry-t.by*rx;
        if (d<0 || b+d>t.det) continue;
        const depth=t.z+(b*t.bz+d*t.dz)/t.det;
        if (witness && z+4-depth>(hit?.deficit??0)) {
          hit={face:faces.slice(t.offset,t.offset+3),ray:[i/density,j/density],offset,x:x+offset,y,z,depth,deficit:z+4-depth};
        }
        if (k) edge=Math.min(edge,depth);
        else min=Math.min(min,depth);
      }
      if (witness) continue;
      if (!Number.isFinite(min) || rim && !Number.isFinite(edge)) return {covered:false,gap:null};
      gap=Math.min(gap,min-z);
      if (coarse) sampled=Math.min(sampled,min-z);
      if (rim) strip=Math.min(strip,edge-z);
    }
  }
  if (witness) return hit;
  // The editor uses Float32 positions. Permit 1 micrometre for rounding
  // on its exact 41 x 57 stencil. Check separation between samples as well.
  const covered=gap>0 && (!!side || sampled>=3.999 && (!checkRim || strip>=3.999));
  return checkRim?{covered,gap,sampled,strip}:{covered,gap,sampled};
}
module.exports={increase,shellVolume,clearance,rayCheck,obstruction,enclosed};
