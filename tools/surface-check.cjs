// Bump when a shader or shading change requires fresh images even if
// position stamps still match the earlier surface.
const renderRevision=8;

// Executed in the app's page, after the static Loop mesh has finished.
// Keep these checks identical for the regression suite and the SKU audit.
function measureSurface({name,centerY=1230,centerZ=120}) {
  const mesh=current.solid.geometry;
  const p=mesh.attributes.position.array, mask=mesh.attributes.chest.array;
  const tri=mesh.index.array;
  if (!p.every(Number.isFinite) || !mesh.attributes.normal.array.every(Number.isFinite))
    throw Error('Non-finite mesh');
  const ids=[],edges=[],neighbors=new Map();
  // The full chest surface also includes areas hidden in silhouette.
  // Check oriented edge pairs and the angle between actual face normals,
  // independently of shader lighting and of the camera sweep.
  let minDot=1;
  const a0=new THREE.Vector3(), b0=new THREE.Vector3(), c0=new THREE.Vector3();
  for (let i=0;i<mask.length;i++) if (mask[i]>0) ids.push(i);
  for (let i=0;i<tri.length;i+=3) {
    if (!mask[tri[i]] && !mask[tri[i+1]] && !mask[tri[i+2]]) continue;
    a0.fromArray(p,3*tri[i]);
    b0.fromArray(p,3*tri[i+1]).sub(a0);
    c0.fromArray(p,3*tri[i+2]).sub(a0);
    const normal=b0.cross(c0).normalize().clone();
    if (!normal.lengthSq()) throw Error('Degenerate face: '+i/3);
    for (let k=0;k<3;k++) {
      const a=tri[i+k], b=tri[i+(k+1)%3];
      if (!mask[a] && !mask[b]) continue;
      const reverse=b*mask.length+a;
      if (!neighbors.has(reverse)) neighbors.set(a*mask.length+b,normal);
      else {
        minDot=Math.min(minDot,normal.dot(neighbors.get(reverse)));
        neighbors.delete(reverse);
        if (mask[a] && mask[b]) edges.push(a,b);
      }
    }
  }
  if (neighbors.size) throw Error('Open seam on subdivided chest');
  // Project both silhouettes at 1 mm spacing. Skip occlusion boundaries
  // where adjacent screen samples come from different layers of skin.
  const x=new Float64Array(mask.length), y=x.slice(), z=x.slice();
  const N=600, contour=new Float64Array(N*2), depth=contour.slice(), source=new Uint32Array(N*2);
  const d=4, eye=950;
  const peaks={outer:{turn:0},hollow:{turn:0},fold:{turn:0}};
  let count=0, views=0;
  for (const pitch of [-80,-60,-40,-20,0,20,40,60,80]) for (let yaw=0;yaw<360;yaw+=5) {
    views++;
    const c=Math.cos(yaw*Math.PI/180), s=Math.sin(yaw*Math.PI/180);
    const up=Math.cos(pitch*Math.PI/180), tilt=Math.sin(pitch*Math.PI/180);
    for (const id of ids) {
      const u=p[3*id]*1000, v=p[3*id+1]*1000-centerY, w=p[3*id+2]*1000-centerZ;
      const h=s*u+c*w;
      z[id]=up*h+tilt*v;
      const scale=eye/(eye-z[id]);
      x[id]=(c*u-s*w)*scale;
      y[id]=N/2+(up*v-tilt*h)*scale;
    }
    contour.fill(-Infinity);
    for (let j=0;j<edges.length;j+=2) {
      const a=edges[j],b=edges[j+1];
      const lo=Math.max(0,Math.ceil(Math.min(y[a],y[b]))), hi=Math.min(N,Math.ceil(Math.max(y[a],y[b])));
      for(let k=lo;k<hi;k++) {
        const t=(k-y[a])/(y[b]-y[a]), h=x[a]+t*(x[b]-x[a]);
        for(let i=k;i<2*N;i+=N) {
          const v=i<N?h:-h;
          if (v<=contour[i]) continue;
          contour[i]=v;
          depth[i]=z[a]+t*(z[b]-z[a]);
          source[i]=t<.5?a:b;
        }
      }
    }
    for (let i=d;i<2*N-d;i++) {
      if (i%N<d || i%N>=N-d || !Number.isFinite(contour[i-d]+contour[i+d]+contour[i])) continue;
      const a=source[i];
      if (mask[a]<.35 || p[3*source[i-d]]*p[3*source[i+d]]<0) continue;
      const l=depth[i-d]-depth[i], r=depth[i+d]-depth[i];
      if (Math.max(Math.abs(l),Math.abs(r))>10 || Math.abs(l+r)>6) continue;
      const u=contour[i]-contour[i-d], v=contour[i+d]-contour[i];
      // Normalize for arc length so a steep tangent does not count twice.
      const signed=(Math.atan2(u,d)-Math.atan2(v,d))*180/Math.PI*2*d/(Math.hypot(d,u)+Math.hypot(d,v));
      const turn=Math.abs(signed);
      const part=signed>0 ? 'outer' : Math.abs(p[3*a+1]-tapePaths[1].points[0][1])<.02 ? 'fold' : 'hollow';
      count++;
      if (turn>peaks[part].turn) peaks[part]={turn,yaw,pitch,at:[0,1,2].map(k=>Math.round(1000*p[3*a+k]))};
    }
  }
  return {name,count,views,peaks,visualStamp:implantReview.checksum(p,1e6),dihedral:Math.acos(minDot)*180/Math.PI,faces:tri.length/3,measured:girths[0]};
}

// These are software limits for graphical continuity, not physiological ranges.
function surfaceFailures({count,faces,views,dihedral,peaks}) {
  const errors=[];
  if (count<10000 || faces<=659040 || views!==648) errors.push('sampling');
  if (dihedral>20) errors.push('dihedral');
  if (peaks.outer.turn>15) errors.push('outer');
  if (peaks.hollow.turn>20) errors.push('hollow');
  if (peaks.fold.turn>30) errors.push('fold');
  return errors;
}

module.exports={measureSurface,surfaceFailures,renderRevision};
