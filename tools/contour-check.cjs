// Project the actual subdivided mesh in the application's perspective camera.
// Work in a fixed viewport so that a browser's pixel ratio, antialiasing,
// arm occlusion and lighting cannot change the measured chest contour.
function contours({paired=false,wide=false}) {
  const view=paired?reference:current;
  if (view.pending || !view.solid.visible) throw Error('待测曲面尚未细分');
  const mesh=view.solid.geometry;
  const pos=mesh.attributes.position.array,tri=mesh.index.array;
  // Derive the region from the original patches, not from the rendering
  // mask. Its extra refinement strip extends down to the abdomen, which
  // can occlude the sternal section when looking up from below.
  const mask=new Uint8Array(pos.length/3);
  for (const [vertices,weights] of Object.values(meta.patches))
    for (let i=0;i<vertices.length;i++) if (weights[i]>0) mask[vertices[i]]=1;
  let next=meta.vertices;
  for (const {edges} of refinement) for (let i=0;i<edges.length;i+=4)
    mask[next++]=mask[edges[i]]|mask[edges[i+1]];
  if (next!==mask.length) throw Error('胸部取样范围与细分曲面不一致');
  const edges=[],ids=[];
  for (let i=0;i<mask.length;i++) if (mask[i]) ids.push(i);
  for (let l=0;l<tri.length;l+=3) for (let k=0;k<3;k++) {
    const i=tri[l+k],j=tri[l+(k+1)%3];
    if (mask[i] && mask[j] && i<j) edges.push(i,j);
  }
  const w=460,h=365,v=new THREE.Vector3(),x=new Float64Array(mask.length),y=x.slice();
  if (wide) orbit.target.set(0,1.419,.139);
  else orbit.target.set(0,1.225,.137);
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
  // Intersect each column (bottom) or row (oblique) with mesh edges.
  function trace(yaw,pitch) {
    const bottom=yaw===0;
    viewAngle(yaw,wide ? .84 : .625,Math.tan(pitch*Math.PI/180));
    camera.updateMatrixWorld();
    for (const id of ids) {
      v.fromArray(pos,3*id).project(camera);
      x[id]=bottom?(1-v.y)*h/2:(1+Math.sign(yaw)*v.x)*w/2;
      y[id]=bottom?(1+v.x)*w/2:(1-v.y)*h/2;
    }
    const n=bottom?w:h;
    const line=new Float64Array(n).fill(Infinity),source=new Float64Array(n*3);
    for (let k=0;k<edges.length;k+=2) {
      let i=edges[k],j=edges[k+1];
      if (y[i]>y[j]) [i,j]=[j,i];
      for (let r=Math.max(0,Math.ceil(y[i]));r<Math.min(n,y[j]);r++) {
        const t=(r-y[i])/(y[j]-y[i]),u=x[i]+(x[j]-x[i])*t;
        if (u>=line[r]) continue;
        line[r]=u;
        for (let a=0;a<3;a++)
          source[3*r+a]=1000*(pos[3*i+a]+(pos[3*j+a]-pos[3*i+a])*t);
      }
    }
    if (bottom) return [-1,1].map(sign=>{
      const profile=Array.from({length:128},(_,i)=>line[w/2]-line[w/2+sign*i]);
      const peak=Math.max(...profile),at=profile.indexOf(peak);
      return {pitch,sign,peak,at,profile};
    });
    let count=0,max=0,where=0;
    const d=6;
    // The marked shoulder and medial arc span these rows. The top of
    // the frame also includes the separate shoulder/arm of the torso.
    for (let r=105;r<=190;r++) {
      if (!Number.isFinite(line[r-d]+line[r]+line[r+d])) continue;
      // Reject changes between distinct occluding surfaces. Compare both
      // endpoints in physical coordinates, not their screen distance.
      const span=[0,1,2].map(k=>source[3*(r-d)+k]-source[3*(r+d)+k]);
      if (Math.hypot(...span)>=23) continue;
      const a=line[r]-line[r-d],b=line[r+d]-line[r];
      const change=Math.abs(Math.atan2(b,d)-Math.atan2(a,d))*180/Math.PI;
      const turn=change*2*d/(Math.hypot(d,a)+Math.hypot(d,b));
      if (turn>max) {max=turn;where=r;}
      count++;
    }
    return {yaw,pitch,max,where,count};
  }
  const medial=[-88,-85,-82].flatMap(pitch=>trace(0,pitch));
  const oblique=[];
  for (const sign of [-1,1]) for (const [yaw,pitch] of [[42,-20],[39,-20],[45,-20],[42,-15],[42,-25]])
    oblique.push(trace(sign*yaw,pitch));
  return {medial,oblique,stamp:implantReview.checksum(pos,1e6),
    cage:implantReview.checksum(view.geometry.attributes.position.array,1e6)};
}

// Use exactly the screenshot camera in addition to the coarser spherical
// sweep. A corner at 42° / -25° can fall between two sampled directions.
// Fixed pixel positions apply to the original fixtures only. The catalogue
// independently checks position and curvature relative to the actual width
// in shape-check.cjs, including the differently scaled wide phantom.
function projectionFailures(report,{wide=false,fixture=false}={}) {
  const problems=[];
  if (report?.medial?.length!==6 || report?.oblique?.length!==10) return ['sampling'];
  for (const {sign,pitch,peak,at,profile:p} of report.medial) {
    const label=pitch+'° '+sign;
    if (p.length!==128 || !p.every(Number.isFinite) || !Number.isFinite(peak) ||
        !(peak>(wide?0:34) && at>0 && at<p.length-1) || fixture && !(at>80 && at<118)) {
      problems.push(label+' 中线或弧顶异常');
      continue;
    }
    // Pixel intervals below are calibrated for the 625 mm orbit.
    if (wide) continue;
    if (!(p[75]-p[40]>.10*peak)) problems.push(label+' 内侧平台');
    for (let i=20;i<at-4;i++) if (p[i+4]<p[i]-.1) {
      problems.push(label+' 弧顶内侧双峰');
      break;
    }
  }
  for (const {yaw,pitch,max,count} of report.oblique) {
    if (!(count>=30 && max>0 && max<15))
      problems.push(yaw+'° / '+pitch+'° 轮廓转角 '+max+'°');
  }
  return problems;
}

module.exports={contours,projectionFailures};
