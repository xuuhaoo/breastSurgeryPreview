const assert=require('node:assert/strict');

// Intersect a front-view ray with the actual triangles, independently of the
// editor's tape, support estimate and implant-local clearance checks.
function frontAt(meta,v,x,y) {
  let z=-Infinity;
  for (let i=0;i<meta.indices.length;i+=3) {
    const a=3*meta.indices[i], b=3*meta.indices[i+1], c=3*meta.indices[i+2];
    const dx=x-v[a], dy=y-v[a+1];
    const ux=v[b]-v[a], uy=v[b+1]-v[a+1], vx=v[c]-v[a], vy=v[c+1]-v[a+1];
    const det=ux*vy-uy*vx;
    if (det<=0) continue;
    const u=(dx*vy-dy*vx)/det, w=(ux*dy-uy*dx)/det;
    if (u<0 || w<0 || u+w>1) continue;
    z=Math.max(z,(1-u-w)*v[a+2]+u*v[b+2]+w*v[c+2]);
  }
  assert.ok(Number.isFinite(z));
  return z;
}

module.exports={frontAt};
