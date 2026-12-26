// A modelling assumption for unsampled tissue, independent of the measured
// ultrasound layers. All thickness inputs and FEBio coordinates use mm.
const defaultTissueThickness=20;

// The same unloaded reference surface is used to mesh the offline model
// and to transfer its contact deformation onto a shallow chest.
function tissueSurface(depth,radius,x,y) {
  const edge=Math.min(10,.7*depth);
  const r2=(x/(.92*radius))**2+(y/(y>0 ? radius : .9*radius))**2;
  return edge+(depth-edge)*Math.max(0,1-r2)**1.55;
}

// One upright profile for the surface response, clearance and X-ray mesh.
// Invert y = t - drop*(1-t²) for the depth distribution. In a round
// implant only the fullness settles. Its footprint stays circular.
function implantSection({shape, drop, exponent}, y) {
  if (Math.abs(y) >= 1) return {width:0, front:0, rear:0};
  const t = 2*(y+drop)/(1+Math.sqrt(1+4*drop*(y+drop)));
  const r = Math.sqrt(Math.max(0, 1-t*t));
  const upper = drop * Math.max(0,t)**2 * Math.min(1,exponent/.46);
  const width = shape==='round' ? Math.sqrt(1-y*y) : r**Math.min(1,.65+exponent) * (1-upper);
  return {width, front:r**(2*exponent)*(1-2.2*upper), rear:r};
}

// Axial shear of the entire shell, in its local frame (mm). Each anterior
// and posterior pair receives the same offset. The Jacobian determinant
// is one, so neither the sealed volume nor the local thickness changes.
function implantBend(model,x,y) {
  const curve=model.curve;
  if (!curve) return 0;
  const u=2*x/model.width,v=2*y/model.height;
  return (model.x*u<0?curve.inner:curve.outer)*u*u+curve.top*Math.max(0,v)**2;
}

// Integrate horizontal sections of the closed shell. The volume separates
// into the normalized depth across each row and the area down its height.
// Fit each catalogue entry once, independently of the patient's surface.
function implantProfile(group, [,cc,width,height,projection]) {
  const shape=group.shape;
  // Illustrative profiles only, not measured gel or patient properties.
  const drop = group.shape==='anatomic' ? .28 : group.name.includes('Ergonomix') ? .17 : .14;
  const exponent=fitImplantExponent({cc,width,height,projection,shape,drop},15);
  return {cc,width,height,projection,shape,drop,exponent};
}

// Keep the same quadrature for the offline reference and for the patient-
// dependent upright profile. Only the latter uses the adjusted settling.
function fitImplantExponent({cc,width,height,projection,shape,drop},passes) {
  const target=4000*cc/(width*height*projection);
  let lo=.06, hi=1.5;
  for (let pass=0; pass<passes; pass++) {
    const exponent=(lo+hi)/2;
    const profile={shape,drop,exponent};
    let across=0, front=0, rear=0;
    for (let i=0; i<=80; i++) {
      const angle=Math.PI*i/80;
      const y=Math.cos(angle), r=Math.sin(angle);
      const row=implantSection(profile,y);
      across+=r**(2*exponent+1);
      front+=row.width*row.front*r;
      rear+=row.width*row.rear*r;
    }
    const area=(.91*across*Math.PI/80*front + .09*Math.PI/2*rear)*Math.PI/80;
    if (area>target) lo=exponent;
    else hi=exponent;
  }
  return (lo+hi)/2;
}

// Evaluate the exported GNM Body bind pose. Coordinates are in metres.
function createGeometryEditor(meta,{replayOriginal=false,legacyTransfer=false}={}) {
  const {template, fields, patches, torsoEdges, torsoStrength, rim} = meta;
  const atlas=meta.febio;
  if (!atlas?.fields) throw Error('缺少 FEBio 离线形变数据，请重新加载完整页面');
  const recipes=standingMechanics.recipes(meta.catalog,meta.implantTuning);
  const size = meta.vertices * 3;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const smooth = x => {
    const t = clamp(x, 0, 1);
    return t * t * (3 - 2 * t);
  };

  // Each FEBio solution is a lattice on the material surface, in mm.
  // Block zero is upright gravity. Every other block is an insertion
  // increment from that same loaded state, with the exact catalogue tool.
  function displacementField(block,depth,support) {
    const {depths,moduli,fields,resolution}=atlas;
    let d=0;
    while (d<depths.length-2 && depth>depths[d+1]) d++;
    const t=clamp((depth-depths[d])/(depths[d+1]-depths[d]),0,1);
    const u=clamp(support/100,0,1)*(moduli.length-1);
    // The slider spans the sampled moduli. Interpolate the response in
    // compliance (1/E), which better follows the gravity-only solutions.
    const e=Math.min(Math.floor(u),moduli.length-2);
    const modulus=moduli[e]+(u-e)*(moduli[e+1]-moduli[e]);
    const f=(u-e)*moduli[e+1]/modulus;
    const i=(block*depths.length+d)*moduli.length+e;
    const a=fields[i],b=fields[i+1],c=fields[i+moduli.length],h=fields[i+moduli.length+1];
    const out=new Float32Array(a.length);
    for (let k=0;k<out.length;k++) {
      out[k]=resolution*((1-t)*(a[k]+f*(b[k]-a[k]))+t*(c[k]+f*(h[k]-c[k])));
    }
    return out;
  }

  // Reflect the half mesh about its symmetry plane. Only the transverse
  // component changes sign. Fade into the fixed tissue at the outer ring.
  function sampleField(field,x,y) {
    const {n,radius}=atlas;
    const u=Math.abs(x)*n/radius,v=n+y*n/radius;
    if (u>=n || v<=0 || v>=2*n) return [0,0,0];
    const i=Math.floor(u),j=Math.floor(v),s=u-i,t=v-j;
    const a=3*(j*(n+1)+i),b=a+3*(n+1);
    const gain=smooth(Math.min(n-u,v,2*n-v));
    const delta=[];
    for (let k=0;k<3;k++) {
      const lo=field[a+k]*(1-s)+field[a+k+3]*s;
      const hi=field[b+k]*(1-s)+field[b+k+3]*s;
      delta.push((k===0 ? Math.sign(x) : 1)*gain*(lo+(hi-lo)*t));
    }
    return delta;
  }

  // The two exported body modes can turn the thoracic groove into a ridge.
  // Build a corrective field in bind-pose coordinates so that changes to
  // spine length and torso edits carry it with the same vertices.
  const back=[], longitudinal=[];
  for(let i=0;i<torsoStrength.length;i++) {
    const p=3*i, x=Math.abs(template[p]), y=template[p+1], z=template[p+2];
    if (!torsoStrength[i] || y<1.065 || y>1.425 || z>.068 || x>.19) continue;
    const rear=smooth((-z-.010)/.055);
    const midline=.6*Math.exp(-((x/.039)**2))+.4*Math.exp(-((x/.022)**2));
    const groove=rear*midline*smooth((y-1.106)/.086)*smooth((1.33-y)/.064);
    // Keep the two oblique scapular contours separate and let the flanks
    // transition gradually into the waist below the posterior axillary fold.
    const blade=rear*Math.exp(-(((x-.094-.29*(y-1.31))/.036)**2+((y-1.31)/.064)**2));
    const paraspinal=rear*Math.exp(-(((x-.037)/.022)**2+((y-1.224)/.089)**2));
    const side=smooth((x-.086)/.061)*smooth((.068-z)/.055)*Math.sign(template[p]);
    const flank=side*(Math.exp(-(((y-1.171)/.042)**2))-.39*Math.exp(-(((y-1.22)/.045)**2)));
    const w=torsoStrength[i]/1000;
    back.push([p,w*groove,w*(blade+.59*paraspinal),w*flank]);
  }

  // Fit depth along the back over a taller than wide neighborhood. A local
  // linear fit preserves slopes despite irregular spacing on the torso.
  for (const [p] of back) {
    const x=template[p], y=template[p+1], z=template[p+2];
    const blend=smooth((-z-.04)/.04)*smooth((.122-Math.abs(x))/.068)
      *smooth((y-1.112)/.078)*smooth((1.393-y)/.075);
    if (!blend) continue;
    const samples=[];
    let u=0,v=0,uu=0,uv=0,vv=0;
    for (const [q] of back) {
      const dx=(template[q]-x)/.036, dy=(template[q+1]-y)/.128;
      const t=1-dx*dx-dy*dy;
      if (t<=0 || Math.abs(template[q+2]-z)>.065) continue;
      const w=t*t*t;
      samples.push([q+2,w,dx,dy]);
      u+=w*dx; v+=w*dy; uu+=w*dx*dx; uv+=w*dx*dy; vv+=w*dy*dy;
    }
    const det=uu*vv-uv*uv;
    if (det<1e-8) continue;
    const a=(u*vv-v*uv)/det,b=(v*uu-u*uv)/det;
    let total=0;
    for (const item of samples) {
      item[1]*=1-a*item[2]-b*item[3];
      total+=item[1];
    }
    if (total>0) longitudinal.push([p+2,blend/total,samples]);
  }

  // Horizontal cut through the torso, excluding arms. The two convex hull
  // chains follow a taut tape over the outer contour.
  function circumference(vertices, y, scale, trace) {
    const [a, b] = torsoEdges;
    const points = [];
    for (let i = 0; i < a.length; i++) {
      const p = 3*a[i], q = 3*b[i];
      if ((vertices[p+1] >= y) === (vertices[q+1] >= y)) continue;
      const t = (y - vertices[p+1]) / (vertices[q+1] - vertices[p+1]);
      points.push([vertices[p] + t * (vertices[q] - vertices[p]),
                   vertices[p+2] + t * (vertices[q+2] - vertices[p+2])]);
    }
    if (points.length < 3) throw new Error('躯干截面无效，请减小形变');

    points.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    function chainLength() {
      const chain = [];
      for (const p of points) {
        while (chain.length > 1) {
          const a = chain[chain.length-2], b = chain[chain.length-1];
          if ((b[0]-a[0]) * (p[1]-a[1]) > (b[1]-a[1]) * (p[0]-a[0])) break;
          chain.pop();
        }
        chain.push(p);
      }
      if (trace) {
        for (const [x,z] of chain.slice(1)) trace.points.push([x*scale,y*scale,z*scale]);
      }
      let length = 0;
      for (let i = 1; i < chain.length; i++) {
        length += Math.hypot(chain[i][0]-chain[i-1][0], chain[i][1]-chain[i-1][1]);
      }
      return length;
    }
    if (trace) {
      const depths=points.map(p=>p[1]);
      const back=Math.min(...depths), front=Math.max(...depths);
      trace.width=(points.at(-1)[0]-points[0][0])*scale*100;
      trace.depth=(front-back)*scale*100;
      trace.centerZ=(front+back)/2;
    }
    const lower = chainLength();
    points.reverse();
    return (lower + chainLength()) * scale * 100;
  }

  // A very lean global preset can be narrower than even the largest
  // permitted stretch of the ribcage. Recover part of the native torso
  // mode locally before applying the residual tape fit. Keep y, the arms
  // and the chosen global body outside this band intact.
  function balanceThorax(vertices, original, values, scale, fold) {
    const available=-(values.body_000??0);
    if (available<=0 || replayOriginal) return false;
    const section={points:[]}, start=circumference(original,fold,scale,section);
    const ratio=values.under/start, onset=1.20;
    const target=start+(values.under/onset-start)*smooth((ratio-onset)/.14);
    if (target<=start+.0001) return false;
    const [ids,delta]=fields.body_000, band=[];
    for (let i=0;i<ids.length;i++) {
      const p=3*ids[i], h=template[p+1]-meta.under[0];
      const w=torsoStrength[ids[i]]*smooth((h+.28)/.32)*smooth((.232-h)/.127);
      if (w) band.push([p,w*delta[3*i],w*delta[3*i+2],w]);
    }
    let lo=0, hi=available;
    for (let step=0;step<18;step++) {
      const amount=step ? (lo+hi)/2 : hi;
      for (const [p,x,z] of band) {
        vertices[p]=original[p]+amount*x;
        vertices[p+2]=original[p+2]+amount*z;
      }
      const length=circumference(vertices,fold,scale);
      if (Math.abs(length-target)<.0001 || (!step && length<target)) break;
      if (length<target) lo=amount;
      else hi=amount;
    }
    // The global mode also translates the torso. Keep the original
    // anterior/posterior centre so the correction fades into the abdomen.
    const adjusted={points:[]};
    circumference(vertices,fold,scale,adjusted);
    const shift=adjusted.centerZ-section.centerZ;
    for (const [p,,,w] of band) vertices[p+2]-=w*shift;
    return true;
  }

  // Calibrate the ribcage from the lower tape only. The upper target never
  // scales the back, axilla or sides. Preserve the preset's asymmetry.
  function fitThorax(vertices, original, values, scale, fold) {
    const {under, chestWidth, chestDepth}=values;
    const section={points:[]};
    const initial=circumference(vertices,fold,scale,section);
    const {width,depth,centerZ}=section;
    const both=chestWidth!=null && chestDepth!=null;
    const band=[];
    for (let i=0;i<torsoStrength.length;i++) {
      if (!torsoStrength[i]) continue;
      const p=3*i, y=template[p+1];
      // Full weight at the tape, fading out towards the waist and axilla.
      const h=original[p+1]-fold;
      const weight=torsoStrength[i]*smooth((y-.96)/.17)*smooth((.20-h)/.102);
      if (!weight) continue;
      const x=original[p], z=original[p+2]-centerZ;
      const upper=smooth((h-.018)/.055);
      // When both diameters are supplied, vary the rounding between the
      // four extrema. Leave the cardinal points and upper chest in place.
      const corner=both ? (1-upper)*smooth(1-(200*scale*x/width)**2)
        *smooth(1-(200*scale*z/depth)**2) : 0;
      // Ease the flank and back towards the axilla. Scaling the original
      // upper flare at full strength produces a second bulge above the tape.
      const lateral=.15*(1-(1-clamp((h-.015)/.19,0,1))**3);
      band.push([p,x,z,weight,corner,lateral]);
    }
    // Bound the change relative to the chosen preset even for contradictory
    // inputs. The caller remeasures the mesh after the triangle checks.
    const span=.35;
    const bound=s=>clamp(s,1-span,1+span);
    let sx=bound(under/initial), sz=sx;
    let rounding=0;
    function shape() {
      for (const [p,x,z,w,corner,lateral] of band) {
        const factor=1+rounding*corner;
        vertices[p]=original[p]+w*x*(sx*factor*(1-lateral)-1);
        vertices[p+2]=original[p+2]+w*z*(sz*factor*(1-lateral*smooth(-z/.045))-1);
      }
    }
    if (chestWidth!=null || chestDepth!=null) {
      // Solve the free diameter (or rounding when both are known) first.
      // Beyond its bounds, gradually relax the supplied dimensions to keep
      // the tape length continuous even for incompatible measurements.
      const x=chestWidth==null ? 1 : bound(chestWidth/width);
      const z=chestDepth==null ? 1 : bound(chestDepth/depth);
      const range=both ? .25 : span;
      let hi=range+2*span, lo=-hi;
      for (let step=0;step<16;step++) {
        const t=(lo+hi)/2;
        const free=clamp(t,-range,range), extra=t-free;
        if (both) rounding=free;
        sx=bound(x+(chestWidth==null ? t : extra));
        sz=bound(z+(chestDepth==null ? t : extra));
        shape();
        const length=circumference(vertices,fold,scale);
        if (Math.abs(length-under)<.002) break;
        if (length<under) lo=t;
        else hi=t;
      }
    } else shape();
    return limitEdits(vertices,original);
  }

  function patchCenter(vertices, [ids, weights]) {
    const center = [0, 0, 0];
    let total = 0;
    for (let i = 0; i < ids.length; i++) {
      const w = weights[i] ** 10;
      total += w;
      for (let k = 0; k < 3; k++) center[k] += w * vertices[3*ids[i]+k];
    }
    return center.map(x => x / total);
  }

  const chestNeighbors = new Map(), patchFaces = new Map();
  for (const patch of Object.values(patches)) {
    const [ids] = patch;
    for (const id of ids) chestNeighbors.set(3*id, []);
    // Include the stationary ring next to the patch. The two surfaces share
    // its boundary, so their signed volume difference needs no artificial cap.
    const members = new Set(ids), faces = [];
    for (let i = 0; i < meta.indices.length; i += 3) {
      const a = meta.indices[i], b = meta.indices[i+1], c = meta.indices[i+2];
      if (members.has(a) || members.has(b) || members.has(c)) faces.push(3*a, 3*b, 3*c);
    }
    patchFaces.set(patch, faces);
  }
  for (let i=0; i<meta.edges.length; i+=2) {
    const a=3*meta.edges[i], b=3*meta.edges[i+1];
    chestNeighbors.get(a)?.push(b);
    chestNeighbors.get(b)?.push(a);
  }

  // A weighted peak follows projection and settling without jumping
  // between individual vertices. Offsets are relative to the same tissue
  // centre, outward and up in mm, before and after insertion.
  function crest(vertices,ids,{point:[cx,cy,cz],active},mm,x,y,fullness) {
    let mx=0,my=0,total=0;
    const sign=Math.sign(cx);
    for (let i=0;i<ids.length;i++) {
      if (!active[i]) continue;
      const p=3*ids[i], dx=sign*(vertices[p]-cx)*mm, dy=(vertices[p+1]-cy)*mm;
      const r2=(dx-x)**2+(dy-y)**2;
      if (r2>=55**2) continue;
      const score=fullness*((vertices[p+2]-cz)*mm+.16*dx)-r2/(84+116*fullness);
      const w=active[i]*smooth((55-Math.sqrt(r2))/22)*Math.exp(score/2.5);
      mx+=w*dx; my+=w*dy; total+=w;
    }
    return total ? [clamp(mx/total,-30,50),clamp(my/total,-30,30)] : [0,0];
  }

  // Fit once per edit in material coordinates. Each ray represents the
  // same point throughout the tape search, even on a folded lower pole.
  function shapeOffsets(side, values, active) {
    const controls=['poleBalance','roundness','lateralBias','lowerLength']
      .map(k=>clamp((values[side+'_'+k]??0)/100,-1,1));
    if (!controls.some(Boolean)) return;
    if (!meta.shape) throw Error('缺少乳房形态数据，请重新加载完整页面');
    const {mapping,basis,layers}=meta.shape;
    const detail=clamp((values[side+'_shapeDetail']??100)/100,0,1);
    const code=mapping.map(row=>row.reduce((sum,w,j)=>sum+w*controls[j],0));
    const weights=basis[0].map((_,j)=>basis.reduce((sum,row,k)=>sum+row[j]*code[k],0));
    const patch=patches[side], ids=patch[0];
    const [cx,cy]=patchCenter(template,patch);
    const result=new Float32Array(3*ids.length);
    const input=[0,0,0,...code], hidden=layers.map(rows=>new Float64Array(rows.length));
    for (let i=0;i<ids.length;i++) {
      if (!active[i]) continue;
      const p=3*ids[i];
      // Inverse stereographic chart, mirrored so positive x is lateral.
      const u=.84*(template[p]/cx-1), v=.84*(template[p+1]-cy)/(cy-meta.under[0]);
      const t=2/(1+u*u+v*v), x=u*t, y=v*t, z=t-1;
      if (z<=0) continue;
      const terms=[1,x,y,z,x*z,y*z,z*z,y*y,y*y*y];
      const base=terms.reduce((sum,w,j)=>sum+w*weights[j],0);
      // The field is r - 1 - PCA(direction) - residual(point,code).
      // Start at the PCA surface, then refine its zero along the same ray.
      let delta=base;
      if (detail) for (let pass=0;pass<2;pass++) {
        input[0]=x*(1+delta); input[1]=y*(1+delta); input[2]=z*(1+delta);
        let prev=input;
        for (let j=0;j<layers.length;j++) {
          const rows=layers[j], next=hidden[j];
          for (let k=0;k<rows.length;k++) {
            const row=rows[k];
            let sum=row[prev.length];
            for (let n=0;n<prev.length;n++) sum+=prev[n]*row[n];
            next[k]=j===layers.length-1 ? sum : Math.tanh(sum);
          }
          prev=next;
        }
        delta=base+.05*code.reduce((sum,w,j)=>sum+w*prev[j],0);
      }
      const gain=active[i]*smooth((Math.abs(template[p])-.02)/.034)*smooth(z/.38)*(base+detail*(delta-base));
      result[3*i]=Math.sign(cx)*x*gain;
      result[3*i+1]=y*gain;
      result[3*i+2]=z*gain;
    }
    return result;
  }

  // Both the tape fit and the implant transfer can stretch the lower
  // arc. Each edge carries its rest limit and the mobility of its ends.
  function relaxStretch(vertices,edges,passes) {
    for (let pass=0; pass<passes; pass++) {
      let changed=false;
      for (const [a,b,max,u,v] of edges) {
        const x=vertices[a]-vertices[b], y=vertices[a+1]-vertices[b+1], z=vertices[a+2]-vertices[b+2];
        const d2=x*x+y*y+z*z;
        if (d2<=max*max) continue;
        const rate=.45*(1-max/Math.sqrt(d2));
        if (rate>.0005) changed=true;
        for (let axis=0; axis<3; axis++) {
          const move=rate*(axis===0 ? x : axis===1 ? y : z);
          vertices[a+axis]-=u*move;
          vertices[b+axis]+=v*move;
        }
      }
      if (!changed) break;
    }
  }

  // Integrate z dAxy over a triangle patch. A shared stationary ring
  // cancels the open boundary when subtracting two states.
  function volume(v, faces) {
    let sum = 0;
    for (let i=0; i<faces.length; i+=3) {
      const a=faces[i], b=faces[i+1], c=faces[i+2];
      const area2=(v[b]-v[a])*(v[c+1]-v[a+1]) - (v[c]-v[a])*(v[b+1]-v[a+1]);
      sum+=area2*(v[a+2]+v[b+2]+v[c+2]);
    }
    return sum/6;
  }

  // Fit the absolute upper tape using both front patches together while
  // preserving the already fitted underbust section.
  function fitBust(vertices, original, scale, levels, target, values, fit, fixed) {
    const [peak,fold]=levels, mm=scale*1000;
    const section=frontContour(original,fold),high=frontContour(original,peak+.09);
    for (const side of ['left','right']) {
      const a=fit[side], [x,y,z]=a.point;
      const lo=surfaceZ(section,x),hi=surfaceZ(high,x);
      a.wall=Number.isFinite(lo+hi) ? lo+(hi-lo)*(y-fold)/(peak+.09-fold) : z;
      a.support=values[side+'_support']??50;
      // A double skinfold in cm supplies a rough visual preset in mm.
      // Keep it separate from single-layer ultrasound measurements.
      const foldCm=values[side+'_selfFold'];
      a.tissueThickness=values[side+'_tissueThickness']??(foldCm==null ? defaultTissueThickness
        : clamp(foldCm*5,atlas.depths[0],atlas.depths.at(-1)));
      const [ids,weights]=patches[side];
      a.active=Float32Array.from(ids,(id,i)=>{
        const p=3*id;
        if (fixed.has(p) || original[p+1]<=fold) return 0;
        return smooth(weights[i]/.6)*smooth((original[p+1]-fold)/.043)*smooth((original[p+2]/z-.36)/.41);
      });
      a.shape=shapeOffsets(side,values,a.active);
      // The free lower pole can extend in front of its attachment even
      // when their heights coincide. Only the material row at the wall
      // stays fixed. Store the local wall depth for the gravity response.
      a.lower=ids.map((id,i)=>{
        const p=3*id, above=original[p+1]-fold;
        if (!a.active[i] || above>=.043) return;
        const wall=surfaceZ(section,original[p]);
        if (!Number.isFinite(wall)) return;
        const mobile=smooth(weights[i]/.6)*smooth((original[p+2]/z-.36)/.41)
          *smooth((Math.abs(original[p])-.016)/.036)*smooth(above/.017);
        return {wall,above,mobile};
      });
      // The GNM starting pose is already standing. Subtract the estimated
      // gravity field of that pose before applying the field at this size.
      a.rest=displacementField(0,Math.max(defaultTissueThickness,a.baseline??(z-a.wall)*mm),50);
    }
    function stand(reduction=0) {
      let tape=0;
      for (const side of ['left','right']) {
        const a=fit[side], [cx,cy]=a.point, sign=Math.sign(cx);
        const [ids,weights]=patches[side];
        if (a.shape) {
          // Scale down smoothly on shallow chests. The attachment and the
          // fixed underbust edges were excluded when building the offsets.
          const depth=(patchCenter(vertices,patches[side])[2]-a.wall)*mm;
          // At the minimum reachable tape the relaxed surface must still
          // be attainable, including with several extreme controls at once.
          const radius=(20+28*smooth(depth/55))*smooth((1-reduction)/.1)/mm;
          for (let i=0;i<ids.length;i++) {
            const p=3*ids[i];
            for (let k=0;k<3;k++) vertices[p+k]+=radius*a.shape[3*i+k];
          }
        }
        a.depth=Math.max(0,(patchCenter(vertices,patches[side])[2]-a.wall)*mm);
        const change=displacementField(0,Math.max(a.depth,a.tissueThickness),a.support);
        for (let i=0;i<change.length;i++) change[i]-=a.rest[i];
        const shift=sampleField(change,0,0)[1];
        const settling=smooth((-shift-.25)/3);
        // A nearly flat patch has no single stable peak. Give the shifted
        // material centre more weight there, and soften the crest itself.
        const fullness=smooth((a.depth-5)/30);
        const smaller=smooth((reduction-.15)/.85);
        const anchorX=4+5*fullness-18*smaller;
        const anchorY=shift-.41*(cy-fold)*mm*smaller;
        for (let i=0;i<ids.length;i++) {
          if (!a.active[i]) continue;
          const p=3*ids[i];
          const delta=sampleField(change,(vertices[p]-cx)*mm,(vertices[p+1]-cy)*mm);
          let vertical=a.active[i];
          if (settling && a.lower[i]) {
            const {wall,above,mobile}=a.lower[i];
            const free=mobile*smooth(Math.hypot(above,Math.max(0,vertices[p+2]-wall))/.043);
            vertical+=settling*Math.max(0,free-vertical);
          }
          const taper=a.shape?smooth((Math.abs(original[p])-.02)/.03):1;
          for (let k=0;k<3;k++) vertices[p+k]+=(k===1?vertical:a.active[i])*delta[k]/mm*taper;
        }
        a.auto=crest(vertices,ids,a,mm,anchorX,anchorY,fullness);
        // Fit the neutral cap first. Changing the landmark must not
        // refit the other side or leave a second cap at the old position.
        const x=cx+sign*a.auto[0]/mm;
        const y=cy+a.auto[1]/mm;
        a.nipple=[x*scale,y*scale];
        tape+=cy+a.auto[1]/mm;
        // The smooth crest remains part of the mesh when markers are hidden.
        const cap=[];
        let tip=-Infinity;
        for (let i=0;i<ids.length;i++) {
          const p=3*ids[i];
          if (fixed.has(p)) continue;
          const r2=((vertices[p]-x)**2+(vertices[p+1]-y)**2)*scale**2;
          if (r2>=.040**2) continue;
          tip=Math.max(tip,vertices[p+2]*scale-r2/.16);
          cap.push([p,r2,smooth(weights[i]/.65)]);
        }
        for (const [p,r2,w] of cap) {
          const rise=tip+.001+.0025*fullness-r2/(.15-.05*fullness)-vertices[p+2]*scale;
          const blend=1-smooth((Math.sqrt(r2)-.015)/.025);
          vertices[p+2]+=w*blend*clamp(rise,-.003,.009)/scale;
        }
      }
      levels[0]=tape/2;
    }
    stand();
    if (target==null) return;
    const initial=circumference(vertices,levels[0],scale);
    if (Math.abs(target-initial)<.005) return;
    const expanding = target > initial;
    // Use added geometric volume to widen the return arc of the lower
    // pole independently of the gravity field.
    const offsets = [], nodes = [], loads = [];
    for (const name of ['left','right']) {
      const patch=patches[name];
      const [ids,weights]=patch;
      const [cx,cy,cz]=fit[name].point;
      const span = cy - fold;
      if (span < .02 || Math.abs(cx) < .02 || cz < .02) return;
      const start = offsets.length;
      // With more projection the lower pole carries more of the width.
      const fullness=smooth(((target-initial)/(scale*100*span)-1)/1.6);
      for (let i = 0; i < ids.length; i++) {
        const p = 3*ids[i];
        if (fixed.has(p)) continue;
        const s=original[p]/cx, above=original[p+1]-fold;
        const h=above/span-1, u=s-1;
        // The lateral breast can project beyond the torso in front view,
        // but the attachment behind it stays on the calibrated ribcage.
        const frontWeight=smooth((original[p+2]/cz-.36)/.41)*smooth((1.54-h)/.70);
        if (!frontWeight || above<=0) continue;
        if (expanding) {
          const front = smooth((h+1)/.80)*weights[i]**.65*smooth((s+.035)/.84)
            * Math.exp(-.88*u*u - (h>.125 ? 1.44 : .68)*(h-.125)**2)
            * (1-.42*fullness*smooth((h-.02)/.9));
          const side = smooth((h+1)/.47)*smooth((1.22-h)/(.78+.32*fullness))*smooth(weights[i]/.42)
            * Math.exp(-.73*(h+.08+.11*fullness)**2);
          const slide = smooth(weights[i]/.91)*smooth((s-.09)/.66)*Math.exp(-2.7*(u-.03)**2)
            * smooth((.54-h)/1.56)*smooth((h+1.01)/.39);
          const outer=smooth((u+.35)/1.13);
          const dx = Math.sign(cx)*(.70*outer-.11*Math.exp(-(((u+.44)/.30)**2))*smooth(s/.6))*side;
          const dy = (.52*front+.35*side*outer)*h*(1-.85*fullness*smooth(h/.45));
          const dz = front + .30*outer*side - .16*slide*smooth((-h-.30)/.43);
          const bend = .66*smooth(slide/.35)*smooth((-.04-h)/.88);
          offsets.push([p, dx*frontWeight, dy*frontWeight, dz*frontWeight,
            slide*(1+.15*smooth(u/.5))*frontWeight, bend*frontWeight]);
        } else {
          const w = smooth((above-.007)/.026)*smooth((peak+.097-original[p+1])/.039);
          if (!w) continue;
          nodes.push([p,.74*w*frontWeight,chestNeighbors.get(p),w*frontWeight,cx,span]);
        }
      }
      if (expanding) {
        const faces = patchFaces.get(patch);
        const wall = surfaceZ(section,cx);
        const lever = Number.isFinite(wall) ? smooth((cz-wall+.33*span)/(.83*span)) : 0;
        loads.push({start,end:offsets.length,faces,span,lever,rest:volume(original,faces),
          area:Math.PI*.87*Math.abs(cx)*span});
      }
    }
    if (!expanding) {
      // Relax the entire front surface toward a smooth target. Interpolate
      // only up to this target even when the requested difference is smaller.
      let surface = original.slice(), next = original.slice();
      function relax(steps) {
        for (let step=0; step<steps; step++) {
          for (const [p,rate,neighbors] of nodes) {
            for (let k=0; k<3; k++) {
              let sum=0;
              for (const q of neighbors) sum+=surface[q+k];
              next[p+k]=surface[p+k]+rate*(sum/neighbors.length-surface[p+k]);
            }
          }
          [surface,next]=[next,surface];
        }
      }
      relax(38);
      // Keep a small, low crest even at the minimum. Bringing just the
      // middle rows back to a straight wall leaves a second peak above.
      const upperY=peak+.099, top=frontContour(original,upperY);
      for (const node of nodes) {
        const [p,,,weight,cx,span]=node;
        const x=surface[p], y=surface[p+1], z=surface[p+2];
        const a=surfaceZ(section,x), b=surfaceZ(top,x);
        const t=clamp((y-fold)/(upperY-fold),0,1);
        const u=(x/cx-.80)/.48, v=((y-fold)/span-.62)/.49;
        const mound=.21*span*Math.exp(-u*u-v*v);
        if (Number.isFinite(a+b)) surface[p+2]+=weight*(a+(b-a)*t*(.30+.70*t)+mound-z);
        // Smooth the axillary transition more than the shallow lower pole.
        node[1]*=.085+.915*smooth((original[p+1]-peak+.01)/.048);
      }
      relax(60);
      for (const [p] of nodes) {
        const blend=1-.185*smooth((original[p+1]-peak-.008)/.078);
        offsets.push([p,surface[p]-original[p],surface[p+1]-original[p+1],blend*(surface[p+2]-original[p+2])]);
      }
    }

    const edges = [], mobile = new Set();
    if (expanding) {
      for (const [p] of offsets) mobile.add(p);
      for (const {faces} of loads) {
        for (let i=0; i<faces.length; i+=3) {
          for (let j=0; j<3; j++) {
            const a=faces[i+j], b=faces[i+(j+1)%3];
            if (a>b || !(mobile.has(a) || mobile.has(b))) continue;
            const length = Math.hypot(original[a]-original[b], original[a+1]-original[b+1],
              original[a+2]-original[b+2]);
            edges.push([a,b,1.79*length,+mobile.has(a),+mobile.has(b)]);
          }
        }
      }
    }
    const correction = expanding ? new Float32Array(3*offsets.length) : null;
    function settle(amount) {
      for (const {start,end,faces,span,lever,rest,area} of loads) {
        const depth = (volume(vertices,faces)-rest)/area;
        const extension = .66*span*smooth(depth/(.54*span))*lever;
        for (let i=start; i<end; i++) {
          const [p,,,,slide] = offsets[i];
          if (!slide) continue;
          const wall = surfaceZ(section,vertices[p]);
          const free = Number.isFinite(wall) ? smooth((vertices[p+2]-wall+.002)/.037) : 0;
          vertices[p+1] -= extension*slide*free;
        }
      }
      // Relax the whole return arc, including its junction with the wall.
      // Retain part of the initial curvature and fade in from zero load.
      const mix = smooth(amount/.025);
      for (let pass=0; pass<4; pass++) {
        let k=0;
        for (const [p,,,,,bend] of offsets) {
          const neighbors=chestNeighbors.get(p);
          for (let axis=0; axis<3; axis++) {
            let sum=0;
            for (const q of neighbors) sum+=vertices[q+axis]-.32*original[q+axis];
            correction[k++]=mix*bend*(sum/neighbors.length-vertices[p+axis]+.32*original[p+axis]);
          }
        }
        k=0;
        for (const [p] of offsets) for (let axis=0; axis<3; axis++) vertices[p+axis]+=correction[k++];
      }
      // Round the return into the fixed fold. Permit overhang gradually
      // as the projection grows, without clipping a row to a flat plane.
      for (const {start,end,span} of loads) {
        const bottom=fold-.38*span*smooth((amount/span-.43)/.53);
        for (let i=start;i<end;i++) {
          const p=offsets[i][0]+1;
          const gap=vertices[p]-bottom;
          if (gap<.003) vertices[p]=bottom+.003**2/(.006-gap);
        }
      }
      stand();
      relaxStretch(vertices,edges,24);
    }

    // Bracket the target using the settled mesh. Start every trial from
    // the same reference, including when the requested tape is unreachable.
    let lo=0, hi=expanding ? .093 : 1, lowTape=initial, highTape, amount=hi;
    for (let pass = 0; pass < 10; pass++) {
      vertices.set(original);
      for (const [p, dx, dy, dz] of offsets) {
        vertices[p] = original[p] + amount*dx;
        vertices[p+1] = original[p+1] + amount*dy;
        vertices[p+2] = original[p+2] + amount*dz;
      }
      if (expanding) settle(amount);
      else stand(amount);
      const measured = circumference(vertices, levels[0], scale);
      if (Math.abs(measured-target)<.004) break;
      if ((measured<target)===expanding) {
        if (amount===hi) break;
        lo=amount;
        lowTape=measured;
      } else {
        hi=amount;
        highTape=measured;
      }
      amount=lo+(hi-lo)*clamp((target-lowTape)/(highTape-lowTape),.02,.98);
    }
  }

  // The outer chest can cross the same (x,y) several times. Keep each
  // triangle's two intersections paired so we never join skin to the back.
  const chestFaces=[];
  const torso=new Uint8Array(meta.vertices);
  for (const row of torsoEdges) for (const id of row) torso[id]=1;
  for (let i=0;i<meta.indices.length;i+=3) {
    const a=meta.indices[i], b=meta.indices[i+1], c=meta.indices[i+2];
    if (!torso[a] || !torso[b] || !torso[c]) continue;
    if (template[3*a+1]<1.05 || template[3*a+2]<-.03) continue;
    chestFaces.push(3*a,3*b,3*c);
  }

  const chestVertices=new Set(chestFaces);
  const torsoNeighbors=new Map();
  for (const p of chestVertices) torsoNeighbors.set(p,[]);
  for (let i=0;i<meta.edges.length;i+=2) {
    const p=3*meta.edges[i],q=3*meta.edges[i+1];
    if (!chestVertices.has(p) || !chestVertices.has(q)) continue;
    torsoNeighbors.get(p).push(q);
    torsoNeighbors.get(q).push(p);
  }

  function frontContour(vertices, y, side=0) {
    const segments=[];
    for (let i=0; i<chestFaces.length; i+=3) {
      let a=chestFaces[i], b=chestFaces[i+1], c=chestFaces[i+2];
      const above=vertices[a+1]>=y;
      if (above===(vertices[b+1]>=y)) {
        if (above===(vertices[c+1]>=y)) continue;
        [a,b,c]=[c,a,b];
      } else if (above===(vertices[c+1]>=y)) [a,b,c]=[b,c,a];
      if (side && side*vertices[a]<0 && side*vertices[b]<0 && side*vertices[c]<0) continue;
      const nz=(vertices[b]-vertices[a])*(vertices[c+1]-vertices[a+1])
        -(vertices[b+1]-vertices[a+1])*(vertices[c]-vertices[a]);
      if (nz<=0) continue;
      const t=(y-vertices[a+1])/(vertices[b+1]-vertices[a+1]);
      const u=(y-vertices[a+1])/(vertices[c+1]-vertices[a+1]);
      const x=vertices[a], z=vertices[a+2];
      segments.push([x+t*(vertices[b]-x), z+t*(vertices[b+2]-z),
                     x+u*(vertices[c]-x), z+u*(vertices[c+2]-z)]);
    }
    return segments;
  }

  // A caliper sees the outermost surface. From inside, the first exit
  // constrains the implant even when a second lobe overlaps in projection.
  function surfaceZ(segments,x,inside=false) {
    let front=inside ? Infinity : -Infinity;
    for (const segment of segments) {
      const x0=segment[0], x1=segment[2];
      if ((x-x0)*(x-x1)>0 || x1===x0) continue;
      const z=segment[1]+(segment[3]-segment[1])*(x-x0)/(x1-x0);
      front=inside ? Math.min(front,z) : Math.max(front,z);
    }
    return front===Infinity ? -Infinity : front;
  }

  // Carry the existing apex and its neighbourhood together. Work in
  // physical mm, preserving the attached rim and the entire opposite side.
  // Only the unloaded surface has a prescribed upper circumference.
  function moveCrown(vertices,side,fit,scale,center,motion,fixed,tapeY) {
    const mm=1000*scale, sign=Math.sign(fit.point[0]);
    const dx=sign*motion[0]/mm, dy=motion[1]/mm, distance=Math.hypot(...motion);
    const cx=center[0]/scale, cy=center[1]/scale;
    const z=surfaceZ(frontContour(vertices,cy,sign),cx);
    if (!distance || !Number.isFinite(z)) return 0;
    const source=vertices.slice(), patch=patches[side], [ids,weights]=patch;
    const faces=patchFaces.get(patch), initial=volume(source,faces);
    const tape=tapeY==null ? null : circumference(source,tapeY,scale);
    const nodes=[];
    for (let i=0;i<ids.length;i++) {
      const p=3*ids[i];
      if (!fit.active[i] || fixed.has(p)) continue;
      const x=source[p], y=source[p+1], depth=(z-source[p+2])*mm;
      const r=Math.hypot((x-cx)*mm,(y-cy)*mm,.55*depth);
      const free=smooth((sign*x-.012)/.031)*smooth(weights[i]/.42)
        *smooth((84-depth)/39)*smooth(fit.active[i]/.25);
      // Rigid central translation, then a smooth transition. Return
      // displaced volume over the slopes, outside the tip and tape.
      const move=free*smooth((70-r)/54), rise=free*smooth((102-r)/76);
      const sidewall=tape==null ? 0 : free*smooth((108-r)/49)*smooth((depth-8)/20)
        *smooth((Math.abs(y-tapeY)*mm-6)/24);
      if (move || rise || sidewall) nodes.push({p,move,rise,sidewall});
    }
    // A shallow, newly formed lower return has little vertical slack at
    // the fixed tape. Let some downward travel rotate the loaded cap
    // toward the fold, sharing the volume constraint with translation.
    const roll=tapeY==null ? .10*(1-smooth((fit.depth-10)/20))*Math.tanh(Math.min(0,motion[1])/9) : 0;
    let tilt=0;
    function raise(a,b) {
      for (const {p,rise,sidewall} of nodes)
        vertices[p+2]=source[p+2]+(a+tilt*(source[p+1]-cy))*rise+b*sidewall;
      return volume(vertices,faces)-initial;
    }
    function attempt(rate) {
      tilt=rate*roll;
      vertices.set(source);
      for (const {p,move} of nodes) {
        vertices[p]+=rate*move*dx;
        vertices[p+1]+=rate*move*dy;
      }
      // For fixed x,y the signed volume is affine in the two depth
      // coefficients. Eliminate b analytically at every tape trial.
      const c=raise(0,0), u=(raise(.01,0)-c)/.01;
      const v=tape==null ? 0 : (raise(0,.01)-c)/.01;
      if (u<.00002 || (tape!=null && v<.00002)) return false;
      let a=-c/u, last=0, step=0;
      for (let j=0;j<8;j++) {
        const b=tape==null ? 0 : -(c+u*a)/v;
        if (!(Math.max(Math.abs(a),Math.abs(b))<=.012)) break;
        if (Math.abs(raise(a,b))*scale**3>4e-10) break;
        const diff=tape==null ? 0 : circumference(vertices,tapeY,scale)-tape;
        if (Math.abs(diff)<.00015) return !limitEdits(vertices,source);
        step=j ? step*diff/(last-diff) : .0007;
        a+=step;
        last=diff;
      }
      return false;
    }
    // Long gestures saturate smoothly. Reduce only this motion when
    // a short or shallow patch cannot carry the complete translation.
    const full=distance<=12 ? 1 : (12+14*Math.tanh((distance-12)/14))/distance;
    if (attempt(full)) return full;
    let lo=0, hi=full;
    for (let j=0;j<7;j++) {
      const mid=(lo+hi)/2;
      if (attempt(mid)) lo=mid;
      else hi=mid;
    }
    if (lo && attempt(lo)) return lo;
    vertices.set(source);
    return 0;
  }

  function positionCrown(vertices,side,fit,values,scale,peak,fixed) {
    const sign=Math.sign(fit.point[0]);
    const x=values[side+'_nippleX']??fit.auto[0], y=values[side+'_nippleY']??fit.auto[1];
    // The areola centre is a relative offset. Only a fraction of this
    // eccentricity carries the dome, so the two marks stay independent.
    const delta=[x-fit.auto[0]+.3*(values[side+'_areolaX']??0),
                 y-fit.auto[1]+.3*(values[side+'_areolaY']??0)];
    const from=fit.nipple;
    fit.nipple=[(fit.point[0]+sign*x/(1000*scale))*scale,(fit.point[1]+y/(1000*scale))*scale];
    if (!delta.some(Boolean)) return;
    const rate=moveCrown(vertices,side,fit,scale,from,delta,fixed,peak);
    fit.motion=delta.map(d=>d*rate);
    fit.apex=[from[0]+sign*fit.motion[0]/1000,from[1]+fit.motion[1]/1000];
  }

  // The front of the section locates the ends of a projected caliper.
  function breastLandmarks(vertices, side, values, scale, [peak,under], front, mode, fit, root) {
    const {point:[x,cy],auto,nipple,depth,support,tissueThickness}=fit;
    const sign = side === 'left' ? 1 : -1;
    const extent = cut => Math.max(...cut.map(([x0,,x1])=>Math.max(sign*x0,sign*x1)));
    const half = Math.min(extent(front),extent(root));
    const target = values[side+'_baseWidth'];
    const width = Math.min(half-.005, target ? target/(100*scale) : 1.68*Math.abs(x));
    const inner = clamp(sign*x - width/2, .005, half-width);
    const outer = Math.min(half,inner + width);
    const ends = [inner,outer].map(px=>[sign*px*scale,peak*scale,surfaceZ(front,sign*px)*scale]);
    // A wider hanging envelope must not rotate the implant away from the
    // underlying thorax. Keep the caliper endpoints on the visible surface.
    const inclination = Math.atan2(surfaceZ(root,sign*inner)-surfaceZ(root,sign*outer),outer-inner);
    const yaw = sign*clamp(Number.isFinite(inclination) ? inclination : 0,-.35,.35);
    const top = Math.max(...front.map(([,z0,,z1])=>Math.max(z0,z1)))*scale+.012;
    const projected = ends.map(([x,y])=>[x,y,top]);
    // Snap representative sites to the actual pre-edit surface. Missing
    // readings remain unknown, even when another input mode has stored values.
    const sites = {}, thickness = {}, layers = {};
    const reach = .30*width;
    const targets = {upper:[0,reach], medial:[-reach,0], lateral:[reach,0],
                     lower:[0,-Math.min(reach,.65*Math.max(0,cy-under))]};
    for (const [site,[dx,dy]] of Object.entries(targets)) {
      const key = side+'_'+site+'_';
      const skin = values[key+'skin'], fat = values[key+'fat'];
      const total = mode==='total' ? values[key+'total'] :
          Number.isFinite(skin) && Number.isFinite(fat) ? skin+fat : null;
      thickness[site] = Number.isFinite(total) ? total : null;
      const sx = sign*((inner+outer)/2+dx), sy = cy+dy;
      let best = Infinity, nearest;
      for (const id of patches[side][0]) {
        const p = 3*id;
        const d = (vertices[p]-sx)**2 + (vertices[p+1]-sy)**2;
        if (d>=best) continue;
        best = d;
        nearest = p;
      }
      sites[site] = [0,1,2].map(k=>Math.fround(vertices[nearest+k]*scale));
      layers[site]={p:nearest, superficial:thickness[site], skin:mode==='total'?null:skin,
        fat:mode==='total'?null:fat, gland:values[key+'gland'],
        retroFat:values[key+'retroFat'], fascia:values[key+'fascia'], muscle:values[key+'muscle']};
    }
    return {sign, inner, outer, cy, under, yaw, ends, projected, sites, thickness, layers,
            auto,nipple,apex:fit.apex,depth,support,tissueThickness,shallow:1-smooth((depth-10)/20),
            center:[x*scale,cy*scale], width:width*scale*100,
            estimated:target==null};
  }

  // Estimate a support plane from the unprojected torso. These are
  // graphical constraints, not measured anatomy or material constants.
  function reshapeChest(vertices, side, code, values, tissue, scale, region, support, fixed) {
    const block=atlas.lookup[code];
    if (!block) throw Error('型号缺少对应的 FEBio 数据，请核对目录版本');
    const reference=atlas.profiles[block];
    const {shape,width,height,projection}=reference;
    const {tissueThickness,shallow}=region;
    // A local reading overrides the nominal layer. Each response pairs
    // the same material under gravity alone and under implant contact.
    function response(thickness) {
      const d=clamp(thickness,atlas.depths[0],atlas.depths.at(-1));
      return {d,upright:displacementField(0,d,region.support),
        insertion:displacementField(block,d,region.support)};
    }
    const nominal=response(tissueThickness);
    const [ids, weights, neighbors] = patches[side];
    const {sign,inner,outer,cy,under,yaw} = region;
    const cx = (inner+outer)/2;
    const mm = 1000*scale;
    const spread = clamp(values[side+'_spread'] ?? 50, 0, 100) / 100;
    // The projected footprint bounds the implant. Allow a short transition
    // in the overlying lateral surface, with no extension across the sternum.
    const span=cy-under;
    const half=(outer-inner)/2;
    const outerFade=outer+Math.min(.25*half,.018);
    // A thin envelope must stay mobile up to the edge of the footprint.
    const band=(.3+.32*smooth((region.depth-15)/30))*half;
    const foldBand=clamp(.50*span,.014,.04);
    const start = new Float64Array(ids.length*3);
    const offset = new Float64Array(start.length);
    const mobility = new Float64Array(ids.length);
    const smoothing = new Float64Array(ids.length);
    const readings=[];
    for (const [site,layers] of Object.entries(region.layers)) {
      // Fascia and muscle are recorded only. No surgical plane is assumed.
      const parts=[layers.superficial,layers.gland,layers.retroFat];
      const known=parts.filter(Number.isFinite);
      if (layers.superficial==null) {
        if (Number.isFinite(layers.skin)) known.push(layers.skin);
        if (Number.isFinite(layers.fat)) known.push(layers.fat);
      }
      layers.known=known.length ? known.reduce((a,b)=>a+b,0) : null;
      layers.complete=parts.every(Number.isFinite);
      // A subtotal is a lower bound. Never fill in a missing observation.
      layers.effective=layers.complete ? layers.known : Math.max(tissueThickness,layers.known??0);
      if (layers.effective!==tissueThickness)
        readings.push([region.sites[site],response(layers.effective)]);
    }

    const mechanics=region.mechanics=standingMechanics.solve(reference,region,values,side,tissue,recipes.get(code));
    const {drop,exponent}=mechanics.shell;
    const fractions=Object.entries(region.layers).map(([site,{partition:{gland,fat}}])=>
      [...region.sites[site],gland+fat ? gland/(gland+fat) : 0]);
    // A layer can change composition without changing the combined depth.
    // Interpolate the compressible fraction independently of the FE fields.
    function localThinning(x,y) {
      let share=0, mass=0;
      for (const [sx,sy,,fraction] of fractions) {
        const weight=1/(.0001+(x-sx)**2+(y-sy)**2);
        share+=weight*fraction;
        mass+=weight;
      }
      const f=share/mass;
      return 1-(f*mechanics.Jg+(1-f)*mechanics.Jf)/mechanics.Js;
    }
    function movement({d,upright,insertion},tx,ty,skin,match) {
      // Pull the standing surface back to the FE material coordinates.
      let a=tx,b=ty;
      for (let j=0;j<3;j++) {
        const delta=sampleField(upright,a,b);
        a=tx-delta[0];
        b=ty-delta[1];
      }
      const motion=sampleField(insertion,a,b);
      // On a shallow chest match the contact surface without adding the
      // whole simulated depth to an already fitted contour. The tissue
      // response above still uses the full depth, including local readings.
      if (match) {
        const standing=tissueSurface(Math.min(d,defaultTissueThickness),atlas.radius,a,b)+sampleField(upright,a,b)[2];
        motion[2]+=match*(standing-skin);
      }
      return motion;
    }
    const sin=Math.sin(yaw), cos=Math.cos(yaw);
    // Interpolate between the fold and upper chest at the same lateral
    // coordinate. The support is independent of the implant projection.
    const axis=sign*Math.max(.006+width/2000,cx*scale);
    const high=cy+clamp(1.25*span,.08,.10);
    const lower=frontContour(support,under,sign), upper=frontContour(support,high,sign);
    const lowZ=surfaceZ(lower,axis/scale,true), highZ=surfaceZ(upper,axis/scale,true);
    if (!Number.isFinite(lowZ) || !Number.isFinite(highZ)) {
      region.implant={outOfBounds:true};
      return;
    }
    const slope=(highZ-lowZ)/(high-under);
    const pitch=Math.atan(cos*slope);
    const up=Math.cos(pitch), tilt=Math.sin(pitch);
    // Anchor the base by its height. Moving gel down within the shell
    // should not lift the whole implant by the same amount.
    const centerY=Math.max(cy*scale+.16*up*height/2000,under*scale+up*height/2000+.016);
    let wall=lowZ*scale+slope*(centerY-under*scale);
    // Enclose the full base in a supporting plane. At each lateral point
    // the estimated wall is linear in height, so check both vertical ends.
    const halfBase=(cos*width+Math.abs(sin*tilt)*height)/2000;
    for (let j=-12;j<=12;j++) {
      const dx=halfBase*j/12;
      const x=(axis+dx)/scale;
      const a=surfaceZ(lower,x,true), b=surfaceZ(upper,x,true);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      for (const y of [centerY-up*height/2000,centerY+up*height/2000]) {
        const surface=a*scale+(b-a)*(y-under*scale)/(high-under);
        wall=Math.max(wall,surface+dx*sin/cos-slope*(y-centerY));
      }
    }
    // On a flat fitted chest the skin-based construction estimates the
    // outer surface of the trunk. Place the support under its cover once,
    // before contact. Never translate it to resolve a failed clearance.
    let inset=0;
    if (shallow) {
      const samples=[];
      // Estimate the plane under the upper, inner, and outer cover. The
      // lower pole is excluded because it can fold back onto the thorax.
      for (const [name,dx,dy] of [['upper',0,.30],['medial',-.35,0],['lateral',.35,0]]) {
        const x=axis+sign*dx*region.width/100, y=centerY+dy*height/1000;
        const z=surfaceZ(frontContour(vertices,y/scale,sign),x/scale,true)*scale;
        if (!Number.isFinite(z)) continue;
        const offset=1000*(up*(cos*(z-wall)+sin*(x-axis))-tilt*(y-centerY));
        samples.push(region.layers[name].effective-offset);
      }
      if (samples.length) inset=shallow*clamp(Math.max(...samples),0,atlas.depths[2]/2);
      wall-=inset/(1000*up*cos);
    }
    mechanics.inset=inset;
    const model=region.implant={
      x:axis, y:centerY, z:wall, yaw,pitch,width,height,projection,shape,exponent,drop
    };
    if (!legacyTransfer) {
      // Track only free tissue which started above the anchored fold.
      // A low abdomen or a manually shifted marker cannot define drape.
      mechanics.drape=0;
      for (const id of ids) {
        const p=3*id;
        if (support[p+1]>under && !fixed.has(p))
          mechanics.drape=Math.max(mechanics.drape,mm*(under-vertices[p+1]));
      }
      mechanics.diffusion=tissueDiffusion.prepare(region,spread,span*mm);
      // Measure the local transverse curvature on both sides independently.
      // A broad gel base follows a portion of the estimated trunk curvature
      // instead of leaving a wedge of empty space under a planar outer rim.
      const margin=2*mechanics.transfer;
      if (!shallow && width+margin>mechanics.base && margin>0) {
        function section(cut,z0) {
          const turn=(x,z)=>{
            const dx=mm*x-axis*1000,dz=mm*(z-z0);
            return [cos*dx-sin*dz,sin*dx+cos*dz];
          };
          return cut.map(([x,z,a,b])=>[...turn(x,z),...turn(a,b)]);
        }
        const lowArc=section(lower,lowZ),highArc=section(upper,highZ);
        const fraction=clamp((centerY/scale-under)/(high-under),0,1);
        // Gradual onset as the two pressure-transfer margins reach the
        // native footprint. This also covers wide low-profile products
        // that never need the coupled contact corrector.
        const resistance=.45*smooth((projection/width-.30)/.145);
        const compliance=(1-resistance)*smooth((width+margin-mechanics.base)/margin)
          *mechanics.base/(mechanics.base+margin);
        function bend(direction) {
          let sum=0,total=0;
          for (let j=5;j<=10;j++) {
            const u=j/12,dx=sign*direction*u*width/2;
            const a=surfaceZ(lowArc,dx),b=surfaceZ(highArc,dx);
            if (!Number.isFinite(a+b)) continue;
            sum-=u*u*(a+(b-a)*fraction);
            total+=u**4;
          }
          return total?clamp(compliance*sum/total,0,width*.24):0;
        }
        const topY=centerY+up*height/2000;
        const end=section(frontContour(support,topY/scale,sign),(wall+slope*(topY-centerY))/scale);
        const fall=surfaceZ(end,0);
        const reserve=Math.max(0,(Math.abs(axis)*1000-6-cos*width/2)/Math.max(.01,Math.abs(sin)));
        model.curve={inner:Math.min(bend(-1),reserve),outer:bend(1),
          top:Number.isFinite(fall)?clamp(-compliance*fall,0,height*.2):0};
      }
    }
    // Transfer only the difference between the new shell and the
    // reference tool used to build the FEBio field. Its increment already
    // includes the standing load. Blur the rim across a material band.
    function depthAt(profile,tx,ty) {
      const row=implantSection(profile,2*ty/height);
      if (!row.width) return 0;
      const u=2*tx/(row.width*width);
      return .91*projection*row.front*Math.max(0,1-u*u)**profile.exponent;
    }
    const {transfer,recipe}=mechanics;
    const ratio=2*projection/Math.sqrt(width*height);
    const confinement=.31+(1-shallow)*1.65*clamp(ratio-.68,-.1,.30);
    const reachX=recipe.spread*(mechanics.width+2*transfer)/width;
    const reachY=recipe.spread*(mechanics.height+2*transfer)/height;
    for (let i=0;i<ids.length;i++) {
      const p=3*ids[i], k=3*i;
      const x=vertices[p], y=vertices[p+1], z=vertices[p+2];
      start[k]=x; start[k+1]=y; start[k+2]=z;
      if (fixed.has(p)) continue;
      // An elliptical attachment rises at the sides. Its height and fade
      // both follow the distance from the preoperative centre to the tape.
      const dx=sign*x-cx;
      const arc=dx/(dx<0 ? half : outerFade-cx);
      const fold=cy-span*Math.sqrt(Math.max(0,1-arc*arc));
      // Track the original rows of the lower pole. A point hanging below
      // the fold can still move forward without detaching the fold itself.
      const settled = Math.max(0,support[p+1]-y)*smooth((cy-y)/span);
      const rowY = y+settled;
      mobility[i] = smooth((sign*x-inner)/band)*smooth((outerFade-sign*x)/band)
        *smooth((rowY-fold)/foldBand)*smooth(weights[i]/.32);
      if (mobility[i]===0) continue;
      const across=x*scale-axis, rise=y*scale-centerY, forward=z*scale-wall;
      const axial=sin*across+cos*forward;
      const tx=1000*(cos*across-sin*forward), ty=1000*(up*rise+tilt*axial);
      const u=2*tx/width, v=2*ty/height;
      const r=shape==='round' || Math.abs(v)>=1 ? Math.hypot(u,v)
        : Math.sqrt(Math.max(0,1-implantSection(model,v).width**2+u*u));
      const match=shallow*smooth((1.24-r)/.36);
      const skin=1000*(up*axial-tilt*rise);
      const motion=movement(nominal,tx,ty,skin,match);
      let cover=tissueThickness;
      if (readings.length) {
        const change=[0,0,0];
        let mass=0,thickness=0;
        for (const [[sx,sy],sample] of readings) {
          const d2=(x*scale-sx)**2+(y*scale-sy)**2;
          const w=smooth(1-d2/(.40*(outer-inner)*scale)**2);
          if (!w) continue;
          const local=movement(sample,tx,ty,skin,match);
          for (let j=0;j<3;j++) change[j]+=w*(local[j]-motion[j]);
          thickness+=w*(sample.d-tissueThickness);
          mass+=w;
        }
        for (let j=0;j<3;j++) motion[j]+=change[j]/Math.max(1,mass);
        cover+=thickness/Math.max(1,mass);
      }
      // A tight pocket concentrates contact. A larger dissection and
      // higher membrane tension spread it toward the edges. Use the same
      // signed footprint coordinates for anatomic and round products.
      const gain=clamp(.35+13/Math.max(8,cover),.35,1);
      const footprint=Math.exp(-confinement*gain*((u/reachX)**2+((v+(drop-reference.drop+.08)*(1-shallow))/reachY)**2));
      const normalLoss=localThinning(x*scale,y*scale);
      motion[2]+=gain*(depthAt(model,tx,ty)-depthAt(reference,tx,ty));
      motion[2]+=shallow*projection*.44*Math.exp(-((v-.20)**2*2.5+u*u*1.7));
      motion[2]-=normalLoss*Math.min(cover,projection)*.32*Math.exp(-1.55*r*r);
      for (let k=0;k<3;k++) motion[k]*=footprint;
      smoothing[i]=smooth((cover-8)/36);
      const [du,dy,dz]=motion;
      const along=tilt*dy+up*dz;
      offset[k]=(cos*du+sin*along)/mm;
      offset[k+1]=(up*dy-tilt*dz)/mm;
      offset[k+2]=(cos*along-sin*du)/mm;
    }
    // Diffuse displacements over the connected surface, not across cleavage.
    let current=offset, next=new Float64Array(start.length);
    if (mechanics.diffusion) {
      const area=new Float64Array(size),faces=patchFaces.get(patches[side]);
      for (let j=0;j<faces.length;j+=3) {
        const a=faces[j],b=faces[j+1],c=faces[j+2];
        const u=vertices[b]-vertices[a],v=vertices[b+1]-vertices[a+1],w=vertices[b+2]-vertices[a+2];
        const x=vertices[c]-vertices[a],y=vertices[c+1]-vertices[a+1],z=vertices[c+2]-vertices[a+2];
        const share=mm*mm*Math.hypot(v*z-w*y,w*x-u*z,u*y-v*x)/6;
        area[a]+=share;area[b]+=share;area[c]+=share;
      }
      const masses=Float64Array.from(ids,id=>area[3*id]);
      const free=ids.map(id=>!fixed.has(3*id) && sign*vertices[3*id]>=.004);
      current=tissueDiffusion.transport(mechanics.diffusion,start,offset,neighbors,masses,mm,free);
    } else for (let pass=0;pass<10;pass++) {
      for (let i=0;i<ids.length;i++) {
        const rate=pass<6 ? .25+.65*spread : .75*smoothing[i];
        for (let axis=0;axis<3;axis++) {
          const k=3*i+axis;
          let sum=0;
          for (const j of neighbors[i]) sum+=current[3*j+axis];
          next[k]=current[k]+rate*(sum/neighbors[i].length-current[k]);
        }
      }
      [current,next]=[next,current];
    }
    for (let k=0;k<start.length;k++) current[k]*=mobility[Math.floor(k/3)];
    // Relax local edge stretch using the actual pre-edit lengths. Corrections
    // are shared by the free ends of the edge, leaving fixed sites untouched.
    for (let pass=0;pass<9;pass++) {
      for (let i=0;i<ids.length;i++) for (const j of neighbors[i]) {
        if (j<=i || !(mobility[i]+mobility[j])) continue;
        const a=3*i, b=3*j;
        const x=start[a]-start[b], y=start[a+1]-start[b+1], z=start[a+2]-start[b+2];
        const dx=x+current[a]-current[b], dy=y+current[a+1]-current[b+1], dz=z+current[a+2]-current[b+2];
        const length=Math.sqrt(dx*dx+dy*dy+dz*dz);
        const rest=Math.sqrt(x*x+y*y+z*z);
        if (length<1e-9 || rest<1e-9) continue;
        const f=.34*(1-clamp(length,.83*rest,1.2*rest)/length);
        for (let axis=0;axis<3;axis++) {
          const correction=f*(axis===0?dx:axis===1?dy:dz);
          current[a+axis]-=mobility[i]*correction;
          current[b+axis]+=mobility[j]*correction;
        }
      }
    }
    for (let i=0;i<ids.length;i++) {
      if (!mobility[i]) continue;
      const p=3*ids[i], k=3*i;
      vertices[p]=sign*clamp(sign*(start[k]+current[k]),inner,outerFade);
      const free=1-smooth((support[p+1]-start[k+1])/(.6*foldBand))
        *(1-smooth((start[k+1]-under)/foldBand));
      vertices[p+1]=Math.max(Math.min(under,start[k+1]),start[k+1]+free*current[k+1]);
      vertices[p+2]=start[k+2]+current[k+2];
    }

    // Fair the junction with the upper chest before the clearance check.
    // Work on the displaced surface so the footprint and tilted axis come
    // from the actual shell. Thicker cover spreads the change farther.
    for (let i=0;i<ids.length;i++) {
      const p=3*ids[i];
      if (!mobility[i]) { smoothing[i]=0; continue; }
      const x=vertices[p]*scale-axis, y=vertices[p+1]*scale-centerY, z=vertices[p+2]*scale-wall;
      const u=2000*(cos*x-sin*z)/width, v=2000*(up*y+tilt*(sin*x+cos*z))/height;
      smoothing[i]=(.17+.25*smoothing[i])*(.45+.55*shallow)*smooth((v+.45)/.90)
        *smooth((1.72-v)/.60)*smooth((1.28-Math.abs(u))/.60)*smooth(weights[i]/.22);
    }
    for (let pass=0;pass<14;pass++) {
      for (let i=0;i<ids.length;i++) {
        if (!smoothing[i]) continue;
        const p=3*ids[i], near=chestNeighbors.get(p);
        for (let k=0;k<3;k++) {
          let sum=0;
          for (const q of near) sum+=vertices[q+k]-vertices[p+k];
          next[3*i+k]=smoothing[i]*sum/near.length;
        }
      }
      for (let i=0;i<ids.length;i++) if (smoothing[i])
        for (let k=0;k<3;k++) vertices[3*ids[i]+k]+=next[3*i+k];
    }

    // The tape fixes attachment points on the chest wall. Free material
    // can roll below it. Use the original rows so a hanging surface keeps
    // a smooth return, even when several rows share one standing height.
    const load=region.layers.lower.effective===tissueThickness ? nominal : response(region.layers.lower.effective);
    const lowerMotion=sampleField(load.insertion,0,-.30*height);
    const gravity=clamp((drop/reference.drop)**.5,.65,1.35);
    // A flat starting surface already has a separate return term below.
    const returnGain=1+(1-shallow)*(recipe.roll-1);
    const sag=(1.14+.04*shallow)*returnGain*gravity*clamp(.18*projection-1.30*lowerMotion[1],0,.43*span*mm)/mm;
    // Leave a longer transition at the wall if the contour already hangs
    // below the fold. Transfer more of the load to the mobile front.
    const deep=smooth((region.depth-45)/30);
    // The anatomic profile already puts the thickest point lower.
    const freeRoll=shape==='round' ? 1.2 : .7;
    for (let i=0;i<ids.length;i++) {
      const p=3*ids[i];
      if (fixed.has(p) || sign*start[3*i]<.002) continue;
      const t=(support[p+1]-under)/span;
      if (t<=0 || t>=1+.08*shallow) continue;
      const u=(sign*support[p]-cx)/half-.10;
      const area=smooth((1.35-Math.abs(u))/.55)*smooth((weights[i]-.25)/.5)*Math.exp(-(1.5+.35*shallow)*u*u);
      const free=smooth((t-.10*deep)/(.35+.05*deep))*smooth((1+.08*shallow-t)/(.61+.045*shallow));
      const prior=smooth((support[p+1]-start[3*i+1])/(.39*span));
      const forward=vertices[p+2]*scale-wall;
      const roll=1+shallow*(freeRoll*smooth((forward-inset*.35/1000)/.034)-.65);
      vertices[p+1]-=sag*area*free*(1-.65*prior)*roll;
    }
    // Restore part of the cover compressed by the lower roll, with a
    // single rounded envelope spanning both sides of the fitted crest.
    if (shallow) {
      for (let i=0;i<ids.length;i++) {
        const p=3*ids[i];
        if (fixed.has(p) || sign*start[3*i]<.002) continue;
        const x=sign*vertices[p]*scale-Math.abs(axis);
        const h=vertices[p+1]*scale-under*scale;
        const u=x/(.0005*width);
        const v=(h-span*scale*.86)/(.0005*height);
        const drape=smooth((1.38-Math.abs(u))/.94)*smooth((h-.002)/.034)
          *smooth((1.14-v)/.76)*smooth(weights[i]/.6);
        vertices[p+2]+=shallow*drape*(.11+.087*smooth(-v/.47))*projection/mm;
      }
      const edges=[];
      for (let i=0;i<ids.length;i++) for (const j of neighbors[i]) {
        if (j<=i || !(mobility[i]+mobility[j])) continue;
        const a=3*i, b=3*j;
        const rest=Math.hypot(start[a]-start[b],start[a+1]-start[b+1],start[a+2]-start[b+2]);
        edges.push([3*ids[i],3*ids[j],1.81*rest,mobility[i],mobility[j]]);
      }
      relaxStretch(vertices,edges,18);
    }
  }

  // Follow the torso surface outwards from the old material patch. Only the
  // skin on this side and above the fold may share the load. Use geodesic
  // distances, so a nearby arm or the other breast can never join the band.
  function contactBand(ctx) {
    const {ids,base,skin,scale,sign,model,mechanics,fixed}=ctx;
    // Cover at least one neighbouring ring at the coarse lateral rim,
    // even when low tension shortens the calculated transfer length.
    const mm=1000*scale,reach=2.5*clamp(mechanics.transfer,9,20);
    const dist=new Map(ids.map(id=>[id,0])),queue=ids.slice();
    for (let j=0;j<queue.length;j++) {
      const id=queue[j],p=3*id;
      for (const q of torsoNeighbors.get(p)??[]) {
        if (fixed.has(q) || base[q]*sign*mm<12 || base[q+1]*mm<model.y*1000-model.height/2) continue;
        const d=dist.get(id)+mm*Math.hypot(base[p]-base[q],base[p+1]-base[q+1],base[p+2]-base[q+2]);
        if (d>=reach || d>=(dist.get(q/3)??Infinity)-1e-6) continue;
        dist.set(q/3,d);
        queue.push(q/3);
      }
    }
    const faces=[];
    for (let i=0;i<meta.indices.length;i+=3) {
      const a=meta.indices[i],b=meta.indices[i+1],c=meta.indices[i+2];
      if (dist.has(a)||dist.has(b)||dist.has(c)) faces.push(3*a,3*b,3*c);
    }
    const initial=volume(base,faces),delta=()=>1e6*scale**3*(volume(skin,faces)-initial);
    const halo=Float64Array.from(dist.values(),d=>1-smooth(d/reach));
    const weights=new Float64Array(dist.size);
    weights.set(ctx.weights);
    const all=[...dist.keys()];
    const fit=implantContact.fit({...ctx,ids:all,faces,delta,weights,halo,neighbors:torsoNeighbors});
    if (!fit) return;
    const extra=all.slice(ids.length);
    let movement=0;
    for (const id of extra) {
      const p=3*id;
      movement=Math.max(movement,mm*Math.hypot(skin[p]-base[p],skin[p+1]-base[p+1],skin[p+2]-base[p+2]));
    }
    return {...fit,extra,reach,movement,actual:delta()};
  }

  function placeImplant(preview, base, side, {implant:model, layers, sign, width:baseWidth, shallow, mechanics}, scale, fixed, medialShift, fit) {
    const depth=model.projection/1000;
    const clearance=tissueDiffusion.clearance/1000;
    const broad=smooth((layers.upper.effective-15)/30);
    const cos=Math.cos(model.yaw), sin=Math.sin(model.yaw);
    const up=Math.cos(model.pitch), tilt=Math.sin(model.pitch);
    const [ids,weights,neighbors]=patches[side];
    const n=ids.length, points=[], local=new Float32Array(size);
    // Reuse the same transverse samples in each row and clearance pass.
    const across=new Float64Array(57), thickness=new Float64Array(57);
    for (let j=0;j<across.length;j++) {
      const u=Math.cos(Math.PI*j/(across.length-1));
      across[j]=u*model.width;
      thickness[j]=(1-u*u)**model.exponent;
    }
    const rest=base;
    const faces=patchFaces.get(patches[side]);
    const startVolume=volume(rest,faces);
    const delta=()=>1e6*scale**3*(volume(preview,faces)-startVolume);
    // Project the actual displacement field onto the volume constraint.
    // Per-vertex monotone scaling keeps the fixed tape and sternum in place.
    // Recheck orientation and clearance after every projection.
    function matchVolume(protect) {
      const target=mechanics.target;
      const initial=delta();
      if (initial<=0 || Math.abs(initial-target)<.01) return;
      const offset=new Float64Array(n*3), origin=new Float64Array(n*3);
      for (let i=0;i<n;i++) {
        const p=3*ids[i];
        for (let k=0;k<3;k++) {
          const free=protect ? (1-.8*protect[i]) : 1;
          offset[3*i+k]=(preview[p+k]-rest[p+k])*free;
          origin[3*i+k]=preview[p+k]-offset[3*i+k];
        }
      }
      let lo=0,hi=2, t=clamp(target/initial,lo,hi);
      for (let j=0;j<16;j++) {
        for (let i=0;i<n;i++) {
          const p=3*ids[i];
          for (let k=0;k<3;k++) preview[p+k]=origin[3*i+k]+t*offset[3*i+k];
        }
        const v=delta();
        if (Math.abs(v-target)<.01 || t===hi && v<target) break;
        if (v<target) lo=t;
        else hi=t;
        t=(lo+hi)/2;
      }
    }
    const protect=new Float32Array(n);
    matchVolume();
    // Limit only the downward roll next to fixed tape vertices. The
    // signed area projected onto a rest triangle is linear in height.
    // Give back the minimum height needed before the full shape guard.
    if (shallow) {
      for (let pass=0;pass<4;pass++) {
        let changed=false;
        for (let i=0;i<faces.length;i+=3) {
          const p=faces[i],q=faces[i+1],r=faces[i+2];
          if (preview[p+1]>=rest[p+1] && preview[q+1]>=rest[q+1] && preview[r+1]>=rest[r+1]) continue;
          const a=rest[q]-rest[p],b=rest[q+1]-rest[p+1],c=rest[q+2]-rest[p+2];
          const d=rest[r]-rest[p],e=rest[r+1]-rest[p+1],f=rest[r+2]-rest[p+2];
          const nx=b*f-c*e,ny=c*d-a*f,nz=a*e-b*d;
          const x=preview[q]-preview[p],y=preview[q+1]-preview[p+1],z=preview[q+2]-preview[p+2];
          const u=preview[r]-preview[p],v=preview[r+1]-preview[p+1],w=preview[r+2]-preview[p+2];
          const dy=nx*w-nz*u,dv=nz*x-nx*z;
          const need=.28*(nx*nx+ny*ny+nz*nz)-(dy*y+dv*v+ny*(z*u-x*w));
          if (need<=0) continue;
          const gp=preview[p+1]<rest[p+1] ? Math.max(0,-dy-dv) : 0;
          const gq=preview[q+1]<rest[q+1] ? Math.max(0,dy) : 0;
          const gr=preview[r+1]<rest[r+1] ? Math.max(0,dv) : 0;
          const divisor=gp*gp+gq*gq+gr*gr;
          if (!divisor) continue;
          const rate=need/divisor;
          if (gp) preview[p+1]=Math.min(rest[p+1],preview[p+1]+rate*gp);
          if (gq) preview[q+1]=Math.min(rest[q+1],preview[q+1]+rate*gq);
          if (gr) preview[r+1]=Math.min(rest[r+1],preview[r+1]+rate*gr);
          changed=true;
        }
        if (!changed) break;
      }
    }
    let initialLimit=limitEdits(preview,rest);
    let before, limited=false, checked=false;
    // Mesh density jumps at the upper outer pole. Weight each sample by
    // its area and physical distance, and move only along the normal.
    // Opposite-facing skin on the return arc must stay separate.
    function fairTransition(transition=0) {
      const blend=new Float32Array(n), lateral=new Float32Array(n);
      // A wide disc needs a continuous return from the outer pole into
      // the lower arc. The measured base is in cm, the shell in mm.
      const excess=smooth((model.width-10*baseWidth)/20);
      for (let i=0;i<n;i++) {
        const p=3*ids[i];
        if (fixed.has(p) || sign*base[p]<.002) continue;
        const u=2000*local[p]/model.width, v=2000*local[p+1]/model.height;
        const r=Math.hypot(u,v);
        lateral[i]=excess*smooth((sign*u-.1)/.54)*smooth((.56-v)/.73);
        blend[i]=smooth((1.72+.32*broad-r)/.53)*smooth(weights[i]/.32)
          *smooth((sign*u+.89+(field?.returnBand??0))/.5)*smooth((v+1)/.5)
          *Math.max(lateral[i]*1.2,(.39+.61*smooth((v+.52)/.64))*(1-broad*(1-smooth((v+.15)/.6))*.75));
        const lower=shallow*smooth((-v-.22)/.58)*smooth((1.38-Math.abs(u))/.56)
          *smooth((local[p+2]+.007)/.033)*smooth(weights[i]/.57);
        const outer=smooth((sign*u-.08)/.5)*smooth((v+.25)/.65)*smooth((1.65-r)/.57);
        blend[i]=Math.max(blend[i],1.1*lower,outer*smooth(weights[i]/.24));
      }

      const normal=new Float32Array(size), correction=new Float32Array(n), area=new Float32Array(n);
      const passes=4+Math.round(3*shallow*(1-smooth((layers.upper.effective-8)/12)));
      for (let step=0;step<passes;step++) {
        normal.fill(0);
        for (let k=0;k<faces.length;k+=3) {
          const p=faces[k],q=faces[k+1],r=faces[k+2];
          const x=preview[q]-preview[p],y=preview[q+1]-preview[p+1],z=preview[q+2]-preview[p+2];
          const u=preview[r]-preview[p],v=preview[r+1]-preview[p+1],w=preview[r+2]-preview[p+2];
          for (let j=k;j<k+3;j++) {
            const a=faces[j];
            normal[a]+=y*w-z*v;
            normal[a+1]+=z*u-x*w;
            normal[a+2]+=x*v-y*u;
          }
        }
        for (let i=0;i<n;i++) {
          const p=3*ids[i];
          // Triangles across the midline touch both patches. Their central
          // vertices must not pass an edit from one breast to the other.
          area[i]=sign*base[p]<.002 ? 0 : Math.hypot(normal[p],normal[p+1],normal[p+2]);
          if (area[i]) for (let k=0;k<3;k++) normal[p+k]/=area[i];
        }
        for (let i=0;i<n;i++) {
          if (!blend[i]) continue;
          const p=3*ids[i],nx=normal[p],ny=normal[p+1],nz=normal[p+2];
          const roll=shallow*smooth((-local[p+1]*2000/model.height-.20)/.56);
          const flank=shallow*smooth((2000*sign*local[p]/model.width-.25)/.46);
          const radius2=((.049+.008*broad+.011*lateral[i]+.012*flank)/scale)**2;
          // Near the lateral return use both tangent planes equally. A
          // one-sided average on this sparse strip produces a sharp ridge.
          const weight=legacyTransfer ? .355-.08*(broad+lateral[i]) : .355-.08*broad+.145*lateral[i]+transition;
          const curvature=weight+roll*(.53-weight);
          let mass=0, sum=0;
          for (let j=0;j<n;j++) {
            const q=3*ids[j];
            const x=preview[q]-preview[p],y=preview[q+1]-preview[p+1],z=preview[q+2]-preview[p+2];
            const a=1-(x*x+y*y+z*z)/radius2;
            if (a<=0)continue;
            const same=nx*normal[q]+ny*normal[q+1]+nz*normal[q+2];
            if (same<=0)continue;
            const w=a*a*area[j]*Math.min(1,same*2);
            // Blend distances to the two tangent planes to preserve a
            // smooth convex profile while reducing abrupt changes of slope.
            const dp=nx*x+ny*y+nz*z,dq=normal[q]*x+normal[q+1]*y+normal[q+2]*z;
            mass+=w;
            sum+=w*(dp+(dq-dp)*curvature);
          }
          correction[i]=mass?blend[i]*.85*sum/mass:0;
        }
        for (let i=0;i<n;i++) if (blend[i]) {
          const p=3*ids[i];
          for (let k=0;k<3;k++) preview[p+k]+=normal[p+k]*correction[i];
        }
      }
    }

    // Once contact has converged, remove any volume added by clearance
    // corrections from the remaining mobile tissue. Motion parallel to
    // the implant axis makes signed mesh volume linear in the step.
    const axis=[sin*up,-tilt,cos*up];
    function release() {
      const excess=delta()-mechanics.target;
      if (Math.abs(excess)<=.025) return false;
      const spare=new Float64Array(n),free=new Float64Array(n);
      for (let i=0;i<n;i++) {
        const p=3*ids[i];
        if (fixed.has(p) || sign*rest[p]<.002) continue;
        const tx=2000*local[p]/model.width,ty=2000*local[p+1]/model.height;
        const row=implantSection(model,ty);
        const u=row.width ? tx/row.width : Infinity;
        let gap=Infinity;
        if (Math.abs(u)<=1) {
          const z=depth*(.09+.91*row.front*(1-u*u)**model.exponent)
            -implantBend(model,1000*local[p],1000*local[p+1])/1000;
          gap=Math.max(0,local[p+2]-z-.005);
          if (field) {
            // Prefer to release excess volume in regions with spare tissue.
            // Only measured minima and the common shell margin are hard.
            const reserve=tissueDiffusion.thickness(field,sign*1000*local[p],1000*local[p+1])/1000;
            gap*=.25+.75*smooth((local[p+2]-z-clearance)/Math.max(.001,reserve-clearance));
          }
        }
        let advance=0;
        for (let k=0;k<3;k++) advance+=axis[k]*(preview[p+k]-rest[p+k]);
        spare[i]=Math.min(excess>0 ? gap/scale : Infinity,Math.max(0,advance));
        free[i]=spare[i]*smooth(weights[i]/.34)*smooth((sign*rest[p]-.002)/.024);
      }
      // Smooth only over the surface. A local contact is an obstacle,
      // not a source of tissue on the other side of the sternum.
      const next=new Float64Array(n);
      for (let step=0;step<5;step++) {
        for (let i=0;i<n;i++) {
          let sum=0;
          for (const j of neighbors[i]) sum+=free[j];
          next[i]=Math.min(spare[i],.35*free[i]+.65*sum/neighbors[i].length);
        }
        free.set(next);
      }
      const initial=preview.slice();
      function apply(t) {
        for (let i=0;i<n;i++) {
          const p=3*ids[i];
          for (let k=0;k<3;k++) preview[p+k]=initial[p+k]-t*axis[k]*free[i];
        }
      }
      apply(1);
      const available=excess+mechanics.target-delta();
      if (available<.05) {
        preview.set(initial);
        return false;
      }
      apply(clamp(excess/available,-.22,.22));
      return true;
    }
    // The loaded crown is shared by the standard, coupled and fallback
    // paths. A retry restores this state. It must not run diffusion again.
    const field=mechanics.diffusion;
    const density=new Float64Array(n);
    if (field) {
      const mobility=new Float64Array(n);
      for (let i=0;i<n;i++) {
        const p=3*ids[i];
        if (fixed.has(p) || sign*rest[p]<.004) continue;
        const x=1000*(preview[p]*scale-model.x),y=1000*(preview[p+1]*scale-model.y),z=1000*(preview[p+2]*scale-model.z);
        const tx=sign*(cos*x-sin*z),ty=up*y+tilt*(sin*x+cos*z);
        const r2=(tx-field.cx)**2/field.rx2+(ty-field.cy)**2/field.ry2;
        density[i]=tissueDiffusion.density(field,tx,ty);
        mobility[i]=smooth((sign*rest[p]-.004)/.028)*smooth(weights[i]/.25)
          *smooth((3.75-r2)/3.125)*(.88+.12*density[i]);
      }
      // The shallow branch already drapes the cover over a new lower
      // pole. Phase out the additional native-crown flow as it vanishes.
      const overhang=smooth((model.width-mechanics.base)/Math.max(.001,2*mechanics.transfer));
      const load=(1-.325*overhang*(1-field.marginal))*(1-shallow)*smooth((mechanics.Js-1)/.65);
      tissueDiffusion.relax(field,{points:preview,mm:scale*1000,ids,faces,neighbors:chestNeighbors,mobility,load});
      // Apply once, after tissue transport and before either contact path.
      // The outward component rolls slightly forward along the flank. The
      // shell, support pose, fixed tape and opposite breast never move.
      if (field.lateralTravel>0) for (let i=0;i<n;i++) {
        const p=3*ids[i];
        if (fixed.has(p) || sign*rest[p]<.004) continue;
        const x=1000*(preview[p]*scale-model.x),y=1000*(preview[p+1]*scale-model.y),z=1000*(preview[p+2]*scale-model.z);
        const axial=sin*x+cos*z;
        const u=2*sign*(cos*x-sin*z)/model.width,v=2*(up*y+tilt*axial)/model.height;
        const dx=tissueDiffusion.lateralMotion(field,u,v,up*axial-tilt*y,weights[i])/(1000*scale);
        preview[p]+=sign*dx;
        preview[p+2]+=.35*dx;
      }
      if (load>0 || field.lateralTravel>0) {
        matchVolume();
        if (limitEdits(preview,rest)) initialLimit=true;
      }
      if (fit.motion) {
        // The insertion and diffusion already carry part of the motion.
        // Restore a fraction of it on the loaded dome before contact so
        // all ensuing clearance, layer and volume constraints still apply.
        const [x,y]=crest(preview,ids,fit,scale*1000,...fit.auto,1);
        const center=[fit.point[0]*scale+sign*x/1000,fit.point[1]*scale+y/1000];
        // Reconstructing the lower return on very shallow chests can
        // replace most of the vertical motion. Carry it onto that new
        // surface, still subject to the displacement and volume limits.
        const [out,rise]=fit.motion;
        moveCrown(preview,side,fit,scale,center,[.47*out,(.47+.80*shallow)*rise],fixed);
        if (limitEdits(preview,rest)) initialLimit=true;
      }
    }
    // The radial gap is half the difference of the two diameters. On
    // an overhanging breast the fold also carries part of the load back
    // along the free lower arc. Keep at least one material ring mobile.
    const radialGap=(mechanics.base-model.width)/2;
    const hanging=mechanics.drape>=tissueDiffusion.clearance
      && radialGap<=Math.max(mechanics.transfer,9)+.45*mechanics.drape;
    const nearRim=!!field && !shallow && !mechanics.infeasible
      && (hanging || model.width+mechanics.transfer>=mechanics.base);
    const surfaceStart=nearRim && mechanics.recipe.surfaceOnly ? preview.slice() : null;
    let constrained=initialLimit;
    function projectPatch() {
      const solve=model.outOfBounds?implantContact.fit:contactBand;
      return solve({model,mechanics,sign,skin:preview,base,scale,ids,weights,fixed,
        neighbors:chestNeighbors,local,fair:fairTransition,faces,chestFaces,chestVertices,layers,delta,medialShift,
        guard() {
          const changed=limitEdits(preview,base);
          if (changed) constrained=true;
          return changed;
        }});
    }
    if (nearRim && (hanging || mechanics.recipe.contact)) {
      const initial=preview.slice();
      const contact=projectPatch();
      if(contact) {
        mechanics.contactFit=contact;
        if(mechanics.recipe.contactFold!=null)
          mechanics.recipe=Object.freeze({...mechanics.recipe,foldPasses:mechanics.recipe.contactFold});
        return constrained;
      }
      // A failed attempt cannot leak into the original solver or its
      // surface-only fallback. Keep all previous coverage requirements.
      preview.set(initial);
    }
    let releases=0;

    // Containment is a constraint, not a second source of volume.
    // If a placement cannot meet both constraints, keep the volume-matched
    // surface, suppress its internal shell and report the incompatibility.
    function finish(wasLimited) {
      const clipped=balance(wasLimited);
      if (!model.outOfBounds || !surfaceStart || model.coverageConflict) return clipped;
      // This branch only replaces the surface of a rejected case. The
      // out-of-bounds flag is never cleared and no shell can be shown.
      const fallback=preview.slice();
      preview.set(surfaceStart);
      const result=projectPatch();
      if (!result) {preview.set(fallback);return clipped;}
      mechanics.surfaceFit=result;
      return constrained || clipped;
    }
    function balance(wasLimited) {
      if (Math.abs(delta()-mechanics.target)<=.1 && !mechanics.infeasible) return wasLimited;
      if (!model.outOfBounds) model.volumeConflict=true;
      mechanics.stop??={kind:'balance'};
      mechanics.contactError=delta()-mechanics.target;
      model.outOfBounds=true;
      for (let step=0;step<8;step++) {
        const error=delta()-mechanics.target;
        if (Math.abs(error)<.025) break;
        if (error>0) matchVolume();
        else {
          // Move free tissue parallel to the local normal. The signed
          // volume change of this parallel field is exactly linear.
          const original=preview.slice(), advance=new Float64Array(n);
          for (let i=0;i<n;i++) {
            const p=3*ids[i];
            if (fixed.has(p) || sign*rest[p]<.002) continue;
            const dx=2000*(rest[p]*scale-model.x)/model.width;
            const dy=2000*(rest[p+1]*scale-model.y)/model.height;
            advance[i]=.01*weights[i]**2*(field ? density[i] : Math.exp(-dx*dx-dy*dy));
          }
          function push(f) {
            for (let i=0;i<n;i++) for (let k=0;k<3;k++) {
              const p=3*ids[i]+k;
              preview[p]=original[p]+axis[k]*f*advance[i];
            }
          }
          push(1);
          const change=delta()-mechanics.target-error;
          if (change<.01) { preview.set(original); break; }
          push(Math.min(1,-error/change));
        }
        if (limitEdits(preview,rest)) wasLimited=true;
      }
      return wasLimited;
    }

    // Cut through the actual skin in the implant's coordinate frame. No
    // clearance correction may move the implant behind its support plane.
    for (let pass=0; pass<14; pass++) {
      for (const p of chestVertices) {
        const x=preview[p]*scale-model.x, y=preview[p+1]*scale-model.y, z=preview[p+2]*scale-model.z;
        const axial=sin*x+cos*z;
        local[p]=cos*x-sin*z;
        local[p+1]=up*y+tilt*axial;
        local[p+2]=up*axial-tilt*y;
      }
      points.length=0;
      for (let i=0; i<=40; i++) {
        const v=Math.cos(Math.PI*i/40);
        const y=v*model.height/2000;
        const row=implantSection(model,v);
        const front=frontContour(local,y);
        for (let j=0; j<(row.width?across.length:1); j++) {
          const x=across[j]*row.width/2000;
          const z=depth*(.09+.91*row.front*thickness[j])-implantBend(model,x*1000,y*1000)/1000;
          let skin=surfaceZ(front,x,true);
          if (sign*x>.3*model.width/1000)
            skin=Math.min(skin,surfaceZ(front,x+sign*.002,true));
          if (sign*(model.x+cos*x+sin*(tilt*y+up*z))<0 || !Number.isFinite(skin)) {
            mechanics.stop={kind:Number.isFinite(skin)?'midline':'missing',pass:pass+1,checked};
            if (!checked) model.outOfBounds=true;
            if (before) preview.set(before);
            return finish(initialLimit || (checked && limited));
          }
          // Small solver reserve for angular interpolation. The historical
          // reproduction must retain its old 4 mm sampling convention.
          const need=z+(field ? clearance+.00015 : .004)-skin;
          if (need>0) {
            // On a steep flank the lateral motion also closes the axial
            // gap. Estimate that contribution over the 5 mm rim stencil
            // and remeasure the residual instead of pushing out a ridge.
            const lateral=sign*x*2000/model.width;
            const slope=lateral>.45 ? Math.max(0,(surfaceZ(front,x-sign*.003,true)-skin)/.005) : 0;
            const gain=1+.75*lateral*smooth((lateral-.45)/.25)*slope;
            points.push([x,y,need/Math.min(gain,5)]);
          }
        }
      }
      const shellGaps=points.length;
      for (const {p,loadedMin:known} of Object.values(layers)) {
        if (known==null) continue;
        const row=implantSection(model,2000*local[p+1]/model.height);
        if (!row.width) continue;
        const u=2000*local[p]/(model.width*row.width);
        if (Math.abs(u)>=1) continue;
        const z=depth*(.09+.91*row.front*(1-u*u)**model.exponent)
          -implantBend(model,1000*local[p],1000*local[p+1])/1000;
        const need=z+known/1000-local[p+2];
        if (need>0) points.push([local[p],local[p+1],need]);
      }

      if (!points.length) {
        if (checked) {
          if (pass<12 && releases<8 && release()) {
            releases++;
            if (limitEdits(preview,rest)) limited=true;
            continue;
          }
          return finish(initialLimit || limited);
        }
        // Keep a valid fallback. Fairing changes the surface, so use the
        // same clearance test with its own iteration budget, exactly once.
        before=preview.slice();
        checked=true;
        pass=-1;
        // Joint contact uses its own constrained relaxation. Only the
        // ordinary branch needs the additional thick-cover correction.
        fairTransition(field?.transition);
        matchVolume(shallow ? null : protect);
        if (limitEdits(preview,rest)) limited=true;
        continue;
      }
      if (pass===13 || points.some(q=>q[2]>depth)) {
        mechanics.stop={kind:points.some(q=>q[2]>depth)?'step':'budget',pass:pass+1,checked,
          pending:points.length,step:Math.max(...points.map(q=>q[2]))*1000};
        if (!checked) {
          model.outOfBounds=true;
          if (points.length>shellGaps) model.coverageConflict=true;
        }
        if (before) preview.set(before);
        return finish(initialLimit || (checked && limited));
      }
      // Spread just the missing clearance within this breast. Keep the
      // lower tape and sternum fixed. Recheck after limiting distortion.
      before??=preview.slice();
      const radius2=(.38*model.width/1000)**2;
      let lift=new Float32Array(n), tmp=new Float32Array(n);
      for (let i=0;i<n;i++) {
        const p=3*ids[i], x=local[p], y=local[p+1];
        let amount=0;
        for (const point of points) {
          const gap=point[2];
          if (gap+.0015<=amount) continue;
          const d2=(x-point[0])**2+(y-point[1])**2;
          if (d2<radius2) amount=Math.max(amount,(gap+.0015)*(1-d2/radius2)**2);
        }
        lift[i]=amount;
      }
      for (let step=0;step<2;step++) {
        for (let i=0;i<n;i++) {
          let avg=0;
          for (const j of neighbors[i]) avg+=lift[j];
          tmp[i]=.5*lift[i]+.5*avg/neighbors[i].length;
        }
        [lift,tmp]=[tmp,lift];
      }
      for (let i=0;i<n;i++) {
        const p=3*ids[i];
        if (fixed.has(p)) continue;
        protect[i]=Math.max(protect[i],smooth(lift[i]/.0009));
        const axilla=smooth((2000*local[p+1]/model.height-.5)/.4);
        const gain=smooth((sign*preview[p]-.002)/.021)*smooth(weights[i]/(.08+.12*axilla));
        const medial=shallow*smooth((.046-sign*base[p]*scale)/.028);
        // Let the correction die away outside the inner rim. Otherwise
        // spreading the gap over a large disc leaves a vertical seam.
        const radius=medial ? 2000*Math.hypot(local[p]/model.width,local[p+1]/model.height) : 0;
        const amount=gain*(1-.92*medial*smooth((radius-.97)/.33))*lift[i]/scale;
        // Follow the slope of the dome near the rim. A purely axial
        // correction drags the medial skin away from the inner edge.
        const outward=.75*clamp(2000*local[p]/model.width,-1,1);
        const rise=.12*clamp(2000*local[p+1]/model.height,-1,1);
        const axial=up+tilt*rise;
        preview[p]+=(sin*axial+cos*outward)*amount;
        preview[p+1]+=(up*rise-tilt)*amount;
        preview[p+2]+=(cos*axial-sin*outward)*amount;
      }
      if (!shallow && pass<4) matchVolume(protect);
      if (limitEdits(preview,rest)) limited=true;
    }
  }

  // Check the edit against the current GNM shape, including its neck cap.
  // Signed projected area detects folds. Edge ratios catch narrow spikes.
  function limitEdits(vertices, reference, unfitted) {
    const {indices, vertices: count} = meta;
    const affected = [], moved = new Uint8Array(count);
    function cap(v) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (const id of rim) sum += v[3*id+k];
        v[size-3+k] = sum / rim.length;
      }
    }
    // Each edge holds its reference vector and its vector at edit weight t.
    const ab = [], ac = [], bc = [];
    function badEdge(p, q, edge, t) {
      for (let k = 0; k < 3; k++) {
        edge[k] = reference[p+k] - reference[q+k];
        edge[k+3] = edge[k] + t * (vertices[p+k] - vertices[q+k] - edge[k]);
      }
      const before = edge[0]**2 + edge[1]**2 + edge[2]**2;
      const after = edge[3]**2 + edge[4]**2 + edge[5]**2;
      return after < .35**2 * before || after > 1.9**2 * before;
    }
    function distorted(a, b, c, t) {
      if (badEdge(a, b, ab, t) || badEdge(a, c, ac, t) || badEdge(b, c, bc, t)) return true;
      const x = ab[1]*ac[2] - ab[2]*ac[1];
      const y = ab[2]*ac[0] - ab[0]*ac[2];
      const z = ab[0]*ac[1] - ab[1]*ac[0];
      const nx = ab[4]*ac[5] - ab[5]*ac[4];
      const ny = ab[5]*ac[3] - ab[3]*ac[5];
      const nz = ab[3]*ac[4] - ab[4]*ac[3];
      if (x*nx+y*ny+z*nz < .2*(x*x+y*y+z*z)) return true;
      if (!unfitted) return false;
      // Two acceptable rotations can still turn a face through 90° in
      // total. Check against the pose before fitting either tape as well.
      const dx=unfitted[b]-unfitted[a], dy=unfitted[b+1]-unfitted[a+1], dz=unfitted[b+2]-unfitted[a+2];
      const u=unfitted[c]-unfitted[a], v=unfitted[c+1]-unfitted[a+1], w=unfitted[c+2]-unfitted[a+2];
      const rx=dy*w-dz*v, ry=dz*u-dx*w, rz=dx*v-dy*u;
      return rx*nx+ry*ny+rz*nz < .02*(rx*rx+ry*ry+rz*rz);
    }
    cap(reference);
    cap(vertices);
    for (let p = 0; p < size; p++) if (vertices[p] !== reference[p]) moved[Math.floor(p/3)] = 1;
    if (rim.some(id => moved[id])) moved[count-1] = 1;
    for (let i = 0; i < indices.length; i += 3) {
      if (moved[indices[i]] || moved[indices[i+1]] || moved[indices[i+2]]) affected.push(i);
    }
    let mask = new Float32Array(count), next = new Float32Array(count);
    for (let pass = 0; ; pass++) {
      let bad = false;
      mask.fill(0);
      for (const i of affected) {
        const a = indices[i], b = indices[i+1], c = indices[i+2];
        if (!distorted(3*a, 3*b, 3*c, 1)) continue;
        bad = true;
        // Bisect only offending faces. Revert persistent outliers after ten passes.
        let lo = 0, hi = 1;
        for (let j = 0; pass < 10 && j < 10; j++) {
          const mid = (lo + hi) / 2;
          if (distorted(3*a, 3*b, 3*c, mid)) hi = mid;
          else lo = mid;
        }
        mask[a] = Math.max(mask[a], 1-lo);
        mask[b] = Math.max(mask[b], 1-lo);
        mask[c] = Math.max(mask[c], 1-lo);
      }
      if (!bad) return pass > 0;
      // Feather corrections over three rings, then recheck the transition.
      if (mask[count-1]) for (const id of rim) mask[id] = Math.max(mask[id], mask[count-1]);
      for (const decay of [.84, .59, .31]) {
        next.set(mask);
        for (const i of affected) {
          const a = indices[i], b = indices[i+1], c = indices[i+2];
          const spread = Math.max(mask[a], mask[b], mask[c]) * decay;
          if (!spread) continue;
          next[a] = Math.max(next[a], spread);
          next[b] = Math.max(next[b], spread);
          next[c] = Math.max(next[c], spread);
        }
        [mask, next] = [next, mask];
      }
      for (let i = 0; i < count-1; i++) {
        if (!mask[i] || !moved[i]) continue;
        for (let p = 3*i; p < 3*i+3; p++) {
          vertices[p] += (reference[p] - vertices[p]) * mask[i];
        }
      }
      cap(vertices);
    }
  }

  // The GNM fullness mode bridges the sternum. Reconstruct the unloaded
  // medial arc in chest coordinates without altering its FE material frame.
  function seatSternum(vertices,reference,scale,[peak,fold],fit,fixed) {
    const top=(fit.left.point[1]+fit.right.point[1])/2+.090;
    const low=surfaceZ(frontContour(reference,fold),0,true);
    const high=surfaceZ(frontContour(reference,top),0,true);
    if(!Number.isFinite(low+high)||top-fold<.04)return;
    const source=vertices.slice(),groups=[];
    const wall=y=>low+(high-low)*(y-fold)/(top-fold)+.002;
    const band=y=>smooth((y-fold)/.036)*smooth((top-y)/.04);
    // Split the central column equally across the two shoulders. The GNM
    // triangulation assigns most of that column to one material patch.
    let transfer=0;
    for(const s of ['left','right']){
      const [ids,weights]=patches[s],{point:[cx,cy],depth,auto}=fit[s];
      const sign=Math.sign(cx),width=Math.abs(cx),strength=smooth((depth-12)/20);
      const axis=cy+auto[1]/(1000*scale),center=width+auto[0]/(1000*scale);
      if(!strength||width<.02||center<.025)continue;
      const tips=[];
      for(let j=0;j<=24;j++){
        const frame=frontContour(source,fold+(top-fold)*j/24,sign);
        tips.push(surfaceZ(frame,sign*center));
      }
      const nodes=[],faces=patchFaces.get(patches[s]);
      const central=reference.slice();
      for(let i=0;i<ids.length;i++){
        const p=3*ids[i],x=Math.abs(source[p]),y=source[p+1],z=source[p+2];
        if(fixed.has(p)||y<=fold||y>=top||z<.055)continue;
        const j=(y-fold)/(top-fold)*24,k=Math.floor(j);
        const tip=tips[k]+(j-k)*(tips[k+1]-tips[k]);
        if(!Number.isFinite(tip))continue;
        // A rounded origin has a horizontal tangent on the midline. On
        // the way to the crest the slope decays continuously to zero.
        const u=(Math.hypot(x,.005)-.005)/(Math.hypot(center,.005)-.005);
        const t=clamp(u,0,1),target=wall(y)+Math.max(0,tip-wall(y))*(1-(1-t)**2.45);
        const f=band(y)*smooth((z-.06)/.04)*strength;
        const retreat=f*smooth((.93-x/center)/.32)*Math.max(0,z-target);
        // Redistribute predominantly along the upper and lower slopes.
        // Avoid a second peak on the inner edge or above the areolar cap.
        const r=x/width,h=y-axis;
        const free=smooth((r-.23)/.53)*smooth((1.98-r)/.52)*smooth(weights[i]/.1);
        const g=free*band(y)*smooth((z-.055)/.037)*strength*smooth((Math.abs(h)-.012)/.040);
        const dy=Math.sign(h)*g;
        const dz=.20*g*(1-.9*Math.exp(-(((x/center-1)/.38)**2+(h/.052)**2)));
        if(retreat||dy)nodes.push({p,retreat,dz,dy});
        if(Math.abs(reference[p])<.005)
          central[p+2]-=band(reference[p+1])*Math.max(0,reference[p+2]-wall(reference[p+1]));
      }
      if(!nodes.length)continue;
      transfer+=sign*.5*(volume(central,faces)-volume(reference,faces));
      groups.push({nodes,faces,sign,strength});
    }
    if(!groups.length)return;
    if(groups.length<2)transfer=0;
    else transfer*=Math.min(...groups.map(g=>g.strength));
    const original=circumference(source,peak,scale);
    for(let step=0;step<=8;step++){
      const fraction=1-step/9;
      vertices.set(source);
      let ok=true;
      for(const {nodes,faces,sign} of groups){
        const goal=volume(vertices,faces)+fraction*sign*transfer;
        function apply(rate){
          for(const {p,retreat,dy,dz} of nodes){
            vertices[p+1]=source[p+1]+dy*rate;
            vertices[p+2]=source[p+2]-retreat*fraction+dz*rate;
          }
          return volume(vertices,faces)-goal;
        }
        let lo=-.006,hi=.030;
        for(let it=0;it<26;it++){
          const v=apply((lo+hi)/2);
          if(Math.abs(v)*scale**3<.00004e-6)break;
          if(v<0)lo=(lo+hi)/2;
          else hi=(lo+hi)/2;
        }
        if(Math.abs(volume(vertices,faces)-goal)*scale**3>.0001e-6){ok=false;break;}
      }
      if(!ok||limitEdits(vertices,source))continue;
      if(Math.abs(circumference(vertices,peak,scale)-original)<.003)return source;
    }
    vertices.set(source);
  }

  function evaluate({values = {}, refs = {}, coverageModes = {}, tissue = {}}) {
    const scale = 1 + clamp(values.scale ?? 0, -25, 25) / 100;
    const hasImplants = Boolean(refs.left || refs.right);
    const output = new Float32Array(size * (hasImplants ? 2 : 1));
    const base = output.subarray(output.length - size);
    const preview = output.subarray(0, size);
    base.set(template);
    let under = meta.under[0];
    const edits = Object.entries(values).filter(([key, value]) => value && Object.hasOwn(fields, key));
    const native = key => /^(body_|skel_|hand_)/.test(key);
    edits.sort(([a], [b]) => native(b) - native(a));
    let reference;
    const fullness=values.body_000??0, curve=values.body_001??0;
    const relief=clamp(2.6+4.7*curve-1.8*fullness,0,17);
    const taper=clamp(1.3+1.05*curve-.35*fullness,0,4);
    for (const [p,groove,blade,flank] of back) {
      base[p]+=taper*flank;
      base[p+2]+=relief*groove-3.6*blade;
    }
    function smoothBack() {
      const source=base.slice();
      for (const [p,mix,samples] of longitudinal) {
        let delta=0;
        for(const [q,w] of samples) delta+=w*(source[q]-source[p]);
        base[p]+=mix*delta;
      }
    }
    for (const [key, value] of edits) {
      if (!reference && !native(key)) {
        smoothBack();
        reference = base.slice();
      }
      const [ids, delta] = fields[key];
      for (let i = 0; i < ids.length; i++) {
        const p = 3*ids[i];
        for (let k = 0; k < 3; k++) base[p+k] += value * delta[3*i+k];
      }
      under += value * (meta.under[1][key] ?? 0);
    }
    if (!reference) smoothBack();
    let limited = reference ? limitEdits(base, reference) : false;
    const paired=values.bust!=null && values.under!=null && values.bust>values.under;
    const fit={left:{},right:{}};
    const unfitted=paired ? base.slice() : null;
    if (paired) {
      const balanced=balanceThorax(base,unfitted,values,scale,under);
      if (balanced && limitEdits(base,unfitted)) limited=true;
      const lower=frontContour(base,under);
      for (const side of ['left','right']) {
        const [x,y,z]=patchCenter(base,patches[side]);
        const lo=surfaceZ(lower,x),hi=surfaceZ(frontContour(base,y+.09),x);
        if (Number.isFinite(lo+hi)) fit[side].baseline=(z-lo-(hi-lo)*(y-under)/(y+.09-under))*1000*scale;
      }
      if (fitThorax(base,balanced?base.slice():unfitted,values,scale,under)) limited=true;
      if (balanced && limitEdits(base,unfitted)) limited=true;
    }
    // The horizontal thorax fit preserves crossing IDs. Lock both ends
    // of these edges for the upper fit and implant, including diagonals.
    const fixed=new Set();
    for (let i=0; i<torsoEdges[0].length; i++) {
      const p=3*torsoEdges[0][i], q=3*torsoEdges[1][i];
      if ((base[p+1]>=under)!==(base[q+1]>=under)) {
        fixed.add(p);
        fixed.add(q);
      }
    }
    for (const side of ['left','right']) fit[side].point=patchCenter(base,patches[side]);
    const centerY=(fit.left.point[1]+fit.right.point[1])/2;
    const levels = [centerY,under];
    const guides = levels.map(()=>({points:[],closed:true}));
    // Record the fitted chest wall before tissue can hang over the tape.
    const measured = [0,circumference(base,under,scale,guides[1])];
    const support=base.slice();
    // If the lower fit reaches its bounds, do not turn the missing trunk
    // circumference into additional breast volume.
    const target=paired ? measured[1]+(values.bust-values.under) : null;
    fitBust(base,support,scale,levels,target,values,fit,fixed);
    if (limitEdits(base,support,unfitted)) limited=true;
    const peak=levels[0];
    // Fit the unloaded medial arc before measuring landmarks or applying
    // either load. The only bypass is the old-control arm of the audit.
    // It is a factory option and cannot be selected by an imported plan.
    const material=replayOriginal?null:seatSternum(base,support,scale,levels,fit,fixed);
    for (const side of ['left','right']) positionCrown(base,side,fit[side],values,scale,peak,fixed);
    measured[0]=circumference(base,peak,scale,guides[0]);
    const anatomy = {};
    const front=frontContour(base,peak);
    const retreat=material?surfaceZ(frontContour(material,peak),0)-surfaceZ(front,0):0;
    const medialShift=clamp(retreat*scale*550,0,15);
    const root=frontContour(support,centerY);
    for (const side of ['left','right']) {
      anatomy[side] = breastLandmarks(base,side,values,scale,levels,front,coverageModes[side],fit[side],root);
    }

    // Keep the actual tape cut used for each view. The lower row is
    // locked to the same chest wall throughout the implant solve.
    const previewGuides=hasImplants ? [{points:[],closed:true},guides[1]] : guides;
    let after = measured;
    if (hasImplants) {
      preview.set(base);
      let previewPeak=peak;
      // Solve each side from its own copy of the same preoperative surface.
      // Neither clearance nor volume projection may see a contralateral edit.
      for (const side of ['left','right']) {
        if (!refs[side]) continue;
        const region=anatomy[side], work=base.slice();
        reshapeChest(work,side,refs[side],values,tissue[side],scale,region,support,fixed);
        const {implant:model,mechanics}=region;
        if (model.outOfBounds) continue;
        if (medialShift) mechanics.medialShift=medialShift;
        if (placeImplant(work,base,side,region,scale,fixed,medialShift,fit[side])) limited=true;
        const faces=patchFaces.get(patches[side]);
        mechanics.actual=mechanics.contactFit?.actual??(volume(work,faces)-volume(base,faces))*1e6*scale**3;
        mechanics.error=mechanics.actual-mechanics.target;
        const affected=mechanics.contactFit ? patches[side][0].concat(mechanics.contactFit.extra) : patches[side][0];
        for (const id of affected) {
          for (let k=3*id;k<3*id+3;k++) preview[k]=work[k];
        }
        // Locate the loaded crest around the transported material point,
        // including when the mark is hidden. A residual decal offset
        // must never redefine the measurement section.
        const [cx,cy]=region.center;
        const motion=fit[side].motion;
        const seed=motion ? region.auto.map((v,i)=>v+motion[i]) : region.auto;
        const [dx,dy]=crest(work,patches[side][0],fit[side],scale*1000,...seed,1);
        const x=cx+region.sign*dx/1000;
        let y=cy+dy/1000;
        // For a shallow base the original crest may be far below the
        // loaded apex. Refine its height on the actual sagittal surface.
        if (region.shallow && !model.outOfBounds) {
          const step=.12*model.height/1000;
          const at=h=>surfaceZ(frontContour(work,h/scale,region.sign),x/scale);
          const low=at(y-step), high=at(y+step), mid=at(y);
          const curvature=2*mid-low-high;
          if (Number.isFinite(curvature) && curvature>.0001)
            y+=region.shallow*step*clamp((high-low)/(2*curvature),-1,1);
        }
        previewPeak+=(y-cy-region.auto[1]/1000)/(2*scale);
        // Switching from automatic to manual at the same coordinates
        // must be continuous. Only the untransported portion remains to
        // be added to the loaded crest. This also permits eccentric areolae.
        const mark=motion ? [x,y].map((v,i)=>v+(region.nipple[i]-region.apex[i])) : [x,y];
        if (values[side+'_nippleX']==null && values[side+'_nippleY']==null)
          region.previewNipple=mark;
        else region.manualMarker=mark;
      }
      after = [circumference(preview,previewPeak,scale,previewGuides[0]),measured[1]];
    }
    if (material && scale!==1) for(let p=0;p<size;p++)material[p]*=scale;
    for (let start = 0; start < output.length; start += size) {
      if (scale !== 1) {
        for (let i = start; i < start + size - 3; i++) output[i] *= scale;
      }
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (const id of rim) sum += output[start + 3*id + k];
        output[start + size - 3 + k] = sum / rim.length;
      }
    }
    const measurements = [measured, after].map(row => row.map(cm => Math.round(cm * 10) / 10));
    return {buffer: output.buffer, material, measurements, guides, previewGuides, anatomy, limited};
  }

  // Approved standard plans always have automatic landmarks. Reconstruct
  // their original tape on the restored vertices, never the new solve.
  evaluate.restoredGuides=({buffer,anatomy,guides,measurements})=>{
    const upper={points:[],closed:true};
    let y=guides[0].points[0][1];
    for (const side of ['left','right']) {
      const region=anatomy[side];
      if (!region.previewNipple) return [null,guides[1]];
      y+=(region.previewNipple[1]-region.center[1]-region.auto[1]/1000)/2;
    }
    const cm=circumference(new Float32Array(buffer),y,1,upper);
    return [Math.round(cm*10)/10===measurements[1][0] ? upper : null,guides[1]];
  };
  return evaluate;
}
