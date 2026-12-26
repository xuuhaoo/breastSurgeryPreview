// Pure geometric checks. Run the same measurements on the control cage and
// the actual solid, before lighting, from physical coordinates in millimetres.
function measureShape({wide=false,unilateral=false,p,rest,tri,mask,samples}) {
  if (!p && !samples) {
    if (current.pending) throw Error('显示网格未就绪');
    if (reference.pending) buildSurface(reference,false);
    const mesh=current.solid.geometry;
    p=mesh.attributes.position.array;
    rest=reference.solid.geometry.attributes.position.array;
    tri=mesh.index.array;
    mask=mesh.attributes.chest.array;
  }
  if (unilateral) {
    const sign=unilateral==='left' ? 1 : -1;
    for (let i=0;i<rest.length;i+=3) {
      if (sign*rest[i]>0) continue;
      if (p[i]!==rest[i] || p[i+1]!==rest[i+1] || p[i+2]!==rest[i+2])
        throw Error('未植入侧偏离术前位置，顶点 '+i/3);
    }
  }
  const cy=wide?1419:1230;
  // Rasterize the frontmost intersections at nine identical heights in the
  // two meshes. A narrow dark seam in the shader need not be a real valley.
  function sections(v) {
    const rows=Array.from({length:9},()=>new Float64Array(81).fill(-Infinity));
    for (let l=0;l<tri.length;l+=3) {
      const a=3*tri[l],b=3*tri[l+1],c=3*tri[l+2];
      if (Math.abs(v[a])>.095 || v[a+2]<.04 || Math.abs(v[a+1]*1000-cy)>100) continue;
      const x=v[a]*1000,y=v[a+1]*1000;
      const u=v[b]*1000-x,w=v[b+1]*1000-y,s=v[c]*1000-x,t=v[c+1]*1000-y;
      const area=u*t-w*s;
      if (area<=0) continue;
      const x0=Math.max(-40,Math.ceil(x+Math.min(0,u,s))),x1=Math.min(40,Math.floor(x+Math.max(0,u,s)));
      const y0=Math.max(-4,Math.ceil((y+Math.min(0,w,t)-cy)/10)),y1=Math.min(4,Math.floor((y+Math.max(0,w,t)-cy)/10));
      for (let j=y0;j<=y1;j++) {
        const dy=cy+10*j-y,line=rows[j+4];
        for (let i=x0;i<=x1;i++) {
          const dx=i-x,m=(dx*t-dy*s)/area,n=(u*dy-w*dx)/area;
          if (m<0 || n<0 || m+n>1) continue;
          line[40+i]=Math.max(line[40+i],1000*((1-m-n)*v[a+2]+m*v[b+2]+n*v[c+2]));
        }
      }
    }
    if (!rows.every(row=>row.every(Number.isFinite))) throw Error('胸骨截面采样不完整');
    return rows;
  }
  const before=samples?null:sections(rest),after=samples?[]:sections(p);
  let lift=0,valley=0,slope=0,span=Infinity;
  for (const [j,line] of after.entries()) {
    const z=line[40];
    lift=Math.max(lift,Math.abs(z-before[j][40]));
    valley=Math.max(valley,z-Math.min(...line.subarray(32,49)));
    let width=0;
    for (const sign of [-1,1]) {
      let k=1;
      while (k<=40 && line[40+sign*k]<z+8) k++;
      width+=k>40?40:k-1+(z+8-line[40+sign*(k-1)])/(line[40+sign*k]-line[40+sign*(k-1)]);
      for (let i=0;i<30;i++)
        slope=Math.max(slope,Math.abs(line[40+sign*i]-line[40+sign*(i+1)]));
    }
    span=Math.min(span,width);
  }
  const result=samples ? {} : {lift,valley,span,slope};
  // Support distances are independent of vertex numbering and tessellation.
  // Compare mirrored directions, never copy vertices or average the breasts.
  const sides=samples ? samples.points.map(side=>side.flat()) : [[],[]],rad=Math.PI/180;
  for (let i=0;i<(mask?.length??0);i++) {
    if (!mask[i]) continue;
    const x=p[3*i]*1000,y=p[3*i+1]*1000-cy,z=p[3*i+2]*1000;
    if (Math.abs(x)<10 || Math.abs(y)>120 || z<(wide?155:90)) continue;
    sides[x<0?1:0].push(Math.abs(x),y,z);
  }
  const pair=sides.map((v,i)=>{
    if (unilateral && unilateral!==['left','right'][i]) return null;
    function support(x,y,z) {
      let max=-Infinity;
      for (let i=0;i<v.length;i+=3) max=Math.max(max,x*v[i]+y*v[i+1]+z*v[i+2]);
      return max;
    }
    // Estimate the centre of the cap from opposite tangents at 15 degrees.
    // This avoids jumping between individual vertices of a broad apex.
    const s=Math.sin(15*rad),c=Math.cos(15*rad);
    const peakX=(support(s,0,c)-support(-s,0,c))/(2*s);
    const peakY=(support(0,s,c)-support(0,-s,c))/(2*s);
    // Recreate the caudal view where both a flat roof and a sharp cone can
    // pass the usual angle limits. Work in projected millimetres at the
    // orbit target. Support distances are exact on a triangle projection.
    const tilt=Math.sin(-85*rad),up=Math.cos(-85*rad),screen=[];
    const base=samples ? samples.base : before[4][40];
    for (let i=0;i<v.length;i+=3) {
      const y=v[i+1]+5,z=v[i+2]-base;
      const scale=625/(625-up*z-tilt*y);
      screen.push(v[i]*scale,(up*y-tilt*z)*scale);
    }
    function tangent(angle) {
      const nx=Math.sin(angle*rad),nz=Math.cos(angle*rad);
      let value=-Infinity;
      for (let i=0;i<screen.length;i+=2) value=Math.max(value,nx*screen[i]+nz*screen[i+1]);
      return value;
    }
    const top=tangent(0),width=tangent(75)/c;
    const cap=(tangent(15)-tangent(-15))/(2*s);
    // Radius of the circle tangent at the crown and to two opposing
    // oblique support lines. Normalise by width to compare across sizes.
    function radius(angle) {
      const d=Math.cos(angle*rad);
      return (tangent(angle)+tangent(-angle)-2*d*top)/(2*(1-d)*width);
    }
    // The average can hide a very tight outer arc facing a long straight
    // medial slope. Measure the two flanks about the same tangent centre.
    function flank(angle) {
      const d=Math.cos(angle*rad);
      return (tangent(angle)-cap*Math.sin(angle*rad)-d*top)/((1-d)*width);
    }
    const crown={aspect:top/width,position:cap/width,tip:radius(15),
      roundness:radius(30),dome:radius(45),inside:flank(-45),outside:flank(45)};
    if (samples) return {crown};
    const arc=[];
    for (let a=0;a<360;a+=15) for (let b=15;b<=(a>=135&&a<=225?45:75);b+=15)
      arc.push(support(Math.sin(a*rad)*Math.sin(b*rad),-Math.cos(a*rad)*Math.sin(b*rad),Math.cos(b*rad)));
    return {projection:support(0,0,1),peakX,peakY,lower:support(0,-c,s),outer:support(c,0,s),arc,crown};
  });
  const active=pair.filter(Boolean);
  for (const key of Object.keys(active[0].crown)) {
    const values=active.map(side=>side.crown[key]);
    result[key]=Math.min(...values);
    result[key+'Max']=Math.max(...values);
  }
  if (unilateral || samples) return result;
  for (const key of ['projection','peakX','peakY','lower','outer'])
    result[key]=Math.abs(pair[0][key]-pair[1][key]);
  const differences=pair[0].arc.map((x,i)=>Math.abs(x-pair[1].arc[i]));
  result.worst=Math.max(...differences);
  result.rms=Math.sqrt(differences.reduce((s,x)=>s+x*x,0)/differences.length);
  return result;
}
function controlShape(meta,{buffer},wide=false,unilateral=false) {
  const p=new Float32Array(buffer,0,3*meta.vertices);
  const rest=new Float32Array(buffer,12*meta.vertices);
  const mask=new Uint8Array(meta.vertices);
  for (const [ids] of Object.values(meta.patches)) for (const id of ids) mask[id]=1;
  return measureShape({p,rest,tri:meta.indices,mask,wide,unilateral});
}
// Engineering tolerances for these two reference meshes only. A deliberately
// asymmetric or single-sided plan must not be graded as a symmetric pair.
function shapeFailures(m,{wide=false,unilateral=false,asymmetric=false,control=false}={}) {
  const paired=!unilateral&&!asymmetric;
  const values=['lift','valley','span','slope','aspect','position','tip','roundness',
    'dome','inside','outside','positionMax','roundnessMax','domeMax'];
  if (paired) values.push('projection','peakX','peakY','lower','outer','worst','rms');
  if (values.some(key=>!Number.isFinite(m?.[key]))) return ['sampling'];
  const failures=[];
  if (m.lift>3 || m.valley>(control?3:.75) || m.span<(control?6:8) || m.slope>3.5)
    failures.push('medial');
  if (paired && (m.projection>(wide?8:4) || m.peakX>(wide?13:8) ||
      m.peakY>(wide?14:7) || m.outer>4 || m.lower>3 || m.worst>(wide?10:7) ||
      m.rms>(wide?5:3))) failures.push('asymmetry');
  // A coarse cage is not differentiable at a vertex. Check its 30° and
  // 45° supports, then check the smaller 15° arc on the smooth solid.
  if (m.position<.42 || m.aspect<(wide ? .20 : .27) || m.roundnessMax>(wide?1.05:.68) ||
      m.domeMax>(wide ? .8 : .58)) failures.push('flat');
  if (m.roundness<.34 || m.dome<.39 || m.outside<.28 || m.inside<.30 ||
      m.positionMax>.65 || !control && m.tip<.28) failures.push('pointed');
  return failures;
}
module.exports={measureShape,controlShape,shapeFailures};
