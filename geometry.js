// Evaluate the exported GNM Body bind pose. Coordinates are in metres.
function createGeometryEditor(meta) {
  const {template, fields, patches, torsoEdges, torsoStrength, rim} = meta;
  const size = meta.vertices * 3;
  const specs = new Map();
  for (const group of meta.catalog) {
    for (const [code, cc, width, height, projection] of group.sizes) {
      specs.set(code, {shape: group.shape, cc, width, height, projection});
    }
  }
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const smooth = x => {
    const t = clamp(x, 0, 1);
    return t * t * (3 - 2 * t);
  };

  // The two exported body modes can turn the thoracic groove into a ridge.
  // Build a corrective field in bind-pose coordinates so that changes to
  // spine length, torso fit and brush edits carry it with the same vertices.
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

  // Brush distances follow the template's quad edges, even across edits.
  // Build the graph only when needed, keeping strokes in Body's original IDs.
  let graph, localIds;
  const brushCache = new Map();
  function brushWeights(original, radius) {
    if (!graph) {
      localIds = new Map(meta.originalIds.map((id, i) => [id, i]));
      graph = Array.from({length: meta.originalIds.length}, () => []);
      for (let i = 0; i < meta.edges.length; i += 2) {
        const a = meta.edges[i], b = meta.edges[i+1];
        const length = Math.hypot(template[3*a] - template[3*b],
            template[3*a+1] - template[3*b+1], template[3*a+2] - template[3*b+2]);
        graph[a].push([b, length]);
        graph[b].push([a, length]);
      }
    }
    const start = localIds.get(original);
    if (start === undefined) return [];
    const key = original + '/' + radius;
    if (brushCache.has(key)) return brushCache.get(key);
    const limit = radius / 1000;
    const distance = new Map([[start, 0]]);
    const queue = [start];
    // Revisit a vertex whenever a shorter path reaches it within the brush.
    for (let i = 0; i < queue.length; i++) {
      const a = queue[i], d = distance.get(a);
      for (const [b, length] of graph[a]) {
        const next = d + length;
        if (next < limit && next < (distance.get(b) ?? Infinity)) {
          distance.set(b, next);
          queue.push(b);
        }
      }
    }
    const weights = Array.from(distance, ([id, d]) => [3*id, smooth(1 - d/limit) / 1000]);
    if (brushCache.size >= 200) brushCache.delete(brushCache.keys().next().value);
    brushCache.set(key, weights);
    return weights;
  }

  // Intersect the torso with a horizontal plane. The two convex hull chains
  // follow a taut measuring tape over the outer contour, excluding the arms.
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
    if (trace) trace.section = points;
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
    const lower = chainLength();
    points.reverse();
    return (lower + chainLength()) * scale * 100;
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

  function fitTorso(vertices, values, scale, center, under) {
    const peak = (patchCenter(vertices, patches.left)[1] +
                  patchCenter(vertices, patches.right)[1]) / 2;
    const levels = [peak, under];
    let measured = levels.map(h => circumference(vertices, h, scale));
    if (values.bust == null && values.under == null) return {levels};
    if (peak - under < .02) throw new Error('胸围截面过近，请调整躯干长度或胸部位置');
    const rib = values.under ?? measured[1];
    const bust = values.bust ?? measured[0] * clamp(rib / measured[1], .78, 1.22);
    const original = vertices.slice();
    let upper = 1, lower = 1;
    for (let pass = 0; pass < 3; pass++) {
      lower = clamp(lower * rib / measured[1], .76, 1.24);
      upper = clamp(clamp(upper * bust / measured[0], .76, 1.24), lower-.16, lower+.16);
      for (let i = 0; i < torsoStrength.length; i++) {
        if (!torsoStrength[i]) continue;
        const p = 3*i, y = vertices[p+1];
        const between = smooth((y - under) / (peak - under));
        const taper = smooth(1 - Math.max(under-y, y-peak) / .155) * torsoStrength[i];
        const change = taper * (lower - 1 + between * (upper - lower));
        vertices[p] = original[p] + (original[p] - center[0]) * change;
        vertices[p+2] = original[p+2] + (original[p+2] - center[1]) * change;
      }
      measured = levels.map(h => circumference(vertices, h, scale));
    }
    return {levels};
  }

  // Model estimates, not detected anatomical landmarks. The front of the
  // section locates the ends of a projected caliper measurement.
  function breastLandmarks(vertices, side, values, scale, [peak,under], section, mode) {
    const sign = side === 'left' ? 1 : -1;
    const [x, cy] = patchCenter(vertices, patches[side]);
    const half = Math.max(...section.map(([px])=>sign*px));
    const target = values[side+'_baseWidth'];
    const width = Math.min(half-.005, target ? target/(100*scale) : 1.68*Math.abs(x));
    const inner = clamp(sign*x - width/2, .005, half-width);
    const outer = inner + width;
    const front = section.filter(([px,z])=>z>0 && sign*px>=0)
      .map(([px,z])=>[sign*px,z]).sort((a,b)=>a[0]-b[0]);
    function surfaceZ(at) {
      const j = front.findIndex(([px])=>px>=at);
      if (j<=0) return front[j===0 ? 0 : front.length-1][1];
      const [x0,z0] = front[j-1], [x1,z1] = front[j];
      return z0+(z1-z0)*(at-x0)/Math.max(1e-8,x1-x0);
    }
    const ends = [inner,outer].map(px=>[sign*px*scale,peak*scale,surfaceZ(px)*scale]);
    const top = Math.max(...front.map(p=>p[1]))*scale+.012;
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
      layers[site]={p:nearest, superficial:thickness[site], gland:values[key+'gland'],
        retroFat:values[key+'retroFat'], fascia:values[key+'fascia'], muscle:values[key+'muscle']};
    }
    return {sign, inner, outer, cy, under, ends, projected, sites, thickness, layers, center:[x*scale,cy*scale], width:width*scale*100,
            estimated:target==null};
  }

  // Constrained surface approximation. The chest-wall depth is interpolated
  // from the rim. These are graphical constraints, not material constants.
  function reshapeChest(vertices, side, code, values, scale, region, plane) {
    const {shape, cc, width, height, projection} = specs.get(code);
    const [ids, weights, neighbors] = patches[side];
    const {sign,inner,outer,cy,under} = region;
    const cx = (inner+outer)/2;
    const mm = 1000*scale;
    const spread = clamp(values[side+'_spread'] ?? 50, 0, 100) / 100;
    const exponent = clamp(Math.PI*width*height*projection/(4000*cc)-1,.3,1.5);
    const power = 1.5+spread;
    const rim = ids.filter((_,i)=>weights[i]>.10 && weights[i]<.27);
    // The projected footprint bounds the implant. Allow a short transition
    // in the overlying lateral surface, with no extension across the sternum.
    const span=cy-under;
    const half=(outer-inner)/2;
    const outerFade=outer+Math.min(.25*half,.018);
    const band=.62*half;
    const foldBand=clamp(.50*span,.014,.04);
    const start = new Float64Array(ids.length*3);
    const offset = new Float64Array(start.length);
    const mobility = new Float64Array(ids.length);
    const smoothing = new Float64Array(ids.length);
    const hasMuscle = plane==='dual' || plane==='subpectoral';
    // One coverage field drives the shape, contraction demo and implant
    // overlay. The transition is graphical, not a measured muscle boundary.
    function muscleAt(lateral,high) {
      return hasMuscle ? smooth((high-.4*lateral+(plane==='dual' ? .25 : .58))/.8)
        *smooth((.95-lateral)/.65)*smooth((high+.85)/.55) : 0;
    }
    const readings=[];
    for (const [site,layers] of Object.entries(region.layers)) {
      const [x,y]=region.sites[site];
      const muscle=muscleAt((sign*x/scale-cx)/half,(y/scale-cy)/half);
      const fascia=plane==='subfascial' ? 1 : muscle;
      const parts=[layers.superficial,layers.gland,layers.retroFat];
      if (fascia>0) parts.push(layers.fascia==null ? null : fascia*layers.fascia);
      if (muscle>0) parts.push(layers.muscle==null ? null : muscle*layers.muscle);
      // A partial observation constrains the display only. Never report the
      // weighted subtotal as a measured thickness or fill absent fields.
      const known=parts.filter(Number.isFinite);
      layers.known=known.length ? known.reduce((a,b)=>a+b,0) : null;
      layers.complete=known.length===parts.length;
      layers.muscleWeight=muscle;
      if (known.length) readings.push([site,layers.known]);
    }
    // Depth is measured against this side's rim on the fitted, edited body.
    function depth(x,y,z) {
      let total=0, zSum=0;
      for (const id of rim) {
        const dx=vertices[3*id]-x, dy=vertices[3*id+1]-y;
        const w=1/(.0004+dx*dx+dy*dy);
        total+=w;
        zSum+=vertices[3*id+2]*w;
      }
      return Math.max(0,(z-zSum/total)*mm);
    }
    const central=depth(...patchCenter(vertices,patches[side]));
    const peak=(central**power+projection**power)**(1/power)-central;
    const share=.40+.33*spread;
    // Presentation only. The implant follows the fitted footprint, including
    // the vertical shift in v below. The surface cannot identify pocket depth.
    const [medial,lateralEnd]=region.ends;
    region.implant={
      x:sign*cx*scale, y:cy*scale-.04*spread*height/1000,
      yaw:sign*clamp(Math.atan2(medial[2]-lateralEnd[2],2*half*scale),-.35,.35),
      width,height,projection,shape,exponent
    };
    region.demo = [];
    for (let i=0;i<ids.length;i++) {
      const p=3*ids[i], k=3*i;
      const x=vertices[p], y=vertices[p+1], z=vertices[p+2];
      start[k]=x; start[k+1]=y; start[k+2]=z;
      // An elliptical attachment rises at the sides. Its height and fade
      // both follow the distance from the preoperative centre to the tape.
      const dx=sign*x-cx;
      const lateral=dx/half, high=(y-cy)/half;
      const arc=dx/(dx<0 ? half : outerFade-cx);
      const fold=cy-span*Math.sqrt(Math.max(0,1-arc*arc));
      mobility[i] = smooth((sign*x-inner)/band)*smooth((outerFade-sign*x)/band)
        *smooth((y-fold)/foldBand)*smooth(weights[i]/.32);
      if (mobility[i]===0) continue;
      let u=2*dx*mm/width, v=2*(y-cy)*mm/height+.08*spread;
      if (shape==='anatomic') {
        u/=clamp(1-.2*v,.8,1.2);
        v=(v+.18)/(v < -.18 ? .82 : 1.18);
      }
      // Illustrative upper-medial coverage. The lower and lateral edges
      // fade out even in the broader subpectoral example.
      const muscle=muscleAt(lateral,high);
      // Blend local samples relative to the footprint size. Unsampled areas
      // keep the original diffusion and a neutral ripple illustration.
      let cover=0, mass=0;
      for (const [site,t] of readings) {
        const [sx,sy]=region.sites[site];
        const d2=(x*scale-sx)**2+(y*scale-sy)**2;
        const w=smooth(1-d2/(.48*(outer-inner)*scale)**2);
        cover+=w*t/(t+.12*width);
        mass+=w;
      }
      const blend=cover/Math.max(1,mass);
      const visual=blend+.5*Math.max(0,1-mass);
      smoothing[i]=1-(1-.7*muscle)*(1-.65*blend);
      const r=Math.hypot(u,v);
      const rimWeight=smooth(1-Math.abs(r-.89)/.42);
      const ripple=mobility[i]*rimWeight*(1-.65*visual)*(1-.55*muscle);
      region.demo.push([ids[i],ripple,mobility[i]*muscle*smooth((1.25-r)/.5)]);

      // Blend the local response with a broader one carried by the same
      // vertices that drive preoperative shaping. A tight cap alone loses
      // the upper slope and can push thin peripheral areas out too far.
      const cap=projection*Math.max(0,1-u*u-v*v)**exponent;
      const support=.35*depth(x,y,z)+.65*central;
      const local=(support**power+cap**power)**(1/power)-support;
      const envelope=weights[i]*Math.exp(-.68*(u*u+.62*v*v));
      const push=((1-share)*local+share*peak*envelope)/mm;

      // Turn part of the forward motion outwards at the flank and down
      // towards the lower pole. Keep the upper slope free of a hard rim.
      const turn=smooth((lateral+.27)/1.15);
      const vertical=clamp(high,-1,1);
      const radial=push*(.6+.35*spread);
      offset[k]=radial*sign*(.44*lateral+.54*turn);
      offset[k+1]=radial*vertical*(1.32-1.20*smooth((vertical+.35)/.70));
      offset[k+2]=push*(1-.30*turn);
    }
    // Diffuse displacements over the connected surface, not across cleavage.
    let current=offset, next=new Float64Array(start.length);
    const passes=hasMuscle || readings.length ? 10 : 6;
    for (let pass=0;pass<passes;pass++) {
      for (let i=0;i<ids.length;i++) {
        const rate=pass<6 ? .25+.65*spread : smoothing[i];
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
      vertices[p+1]=Math.max(under,start[k+1]+current[k+1]);
      vertices[p+2]=start[k+2]+Math.max(0,current[k+2]);
    }
  }

  // Check the edit against the current GNM shape, including its neck cap.
  // Signed projected area detects folds. Edge ratios catch narrow spikes.
  function limitEdits(vertices, reference) {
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
      const dot = x * (ab[4]*ac[5] - ab[5]*ac[4]) +
                  y * (ab[5]*ac[3] - ab[3]*ac[5]) +
                  z * (ab[3]*ac[4] - ab[4]*ac[3]);
      return dot < .2 * (x*x + y*y + z*z);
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

  return function evaluate({values = {}, refs = {}, strokes = [], planes = {}, coverageModes = {}}) {
    const scale = 1 + clamp(values.scale ?? 0, -25, 25) / 100;
    const hasImplants = Boolean(refs.left || refs.right);
    const output = new Float32Array(size * (hasImplants ? 2 : 1));
    const base = output.subarray(output.length - size);
    const preview = output.subarray(0, size);
    base.set(template);
    let under = meta.under[0];
    const center = meta.center[0].slice();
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
      const shift = meta.center[1][key];
      if (shift) {
        center[0] += value * shift[0];
        center[1] += value * shift[1];
      }
    }
    if (!reference) smoothBack();
    if (!reference && strokes.length) reference = base.slice();
    for (const [original, radius, depth] of strokes) {
      for (const [p, weight] of brushWeights(original, radius)) {
        for (let k = 0; k < 3; k++) base[p+k] += meta.normals[p+k] * weight * depth;
      }
    }
    let limited = reference ? limitEdits(base, reference) : false;
    const beforeFit = values.bust || values.under ? base.slice() : null;
    const {levels} = fitTorso(base, values, scale, center, under);
    if (beforeFit && limitEdits(base,beforeFit)) limited=true;
    const guides = levels.map(y=>({points:[],closed:true}));
    const measured = levels.map((y,i)=>circumference(base,y,scale,guides[i]));
    const anatomy = {};
    for (const side of ['left','right']) {
      anatomy[side] = breastLandmarks(base, side, values, scale, levels, guides[0].section, coverageModes[side]);
    }
    for (const guide of guides) delete guide.section;
    let after = measured;
    if (hasImplants) {
      preview.set(base);
      for (const side of ['left', 'right']) {
        if (refs[side]) reshapeChest(preview, side, refs[side], values, scale, anatomy[side], planes[side]);
      }
      if (limitEdits(preview,base)) limited=true;
      for (const side of ['left','right']) {
        const model=anatomy[side].implant;
        if (!model) continue;
        const surface=patchCenter(preview,patches[side])[2]*scale;
        const native=patchCenter(base,patches[side])[2]*scale;
        const depth=model.projection/1000;
        model.z=surface-depth-.5*Math.max(0,depth-(surface-native));
        // Keep the product dimensions intact. Move the whole schematic
        // inward if its front would consume the recorded cover at a site.
        // This is a projected clearance, not a post-op thickness estimate.
        const cos=Math.cos(model.yaw), sin=Math.sin(model.yaw);
        for (const {p,known} of Object.values(anatomy[side].layers)) {
          if (known==null) continue;
          const x=preview[p]*scale-model.x;
          const z=preview[p+2]*scale-known/1000;
          let v=2*(preview[p+1]*scale-model.y)*1000/model.height;
          if (Math.abs(v)>=1) continue;
          const taper=model.shape==='anatomic' ? 1-.2*v : 1;
          if (model.shape==='anatomic') v=(v+.18)/(v<-.18 ? .82 : 1.18);
          // Find the forward surface at this horizontal coordinate, taking
          // the orientation of the base against the chest into account.
          let lo=0, hi=depth;
          for (let j=0;j<10;j++) {
            const h=(lo+hi)/2;
            const u=2*(x-sin*h)*1000/(cos*model.width*taper);
            const r2=u*u+v*v;
            if (r2<1 && h<depth*(.09+.91*(1-r2)**model.exponent)) lo=h;
            else hi=h;
          }
          if (lo>0) model.z=Math.min(model.z,z-(lo-sin*x)/cos);
        }
        // Do not display an internal position behind the torso centreline
        // when an extreme combination exceeds this simplified model.
        model.outOfBounds=model.z-Math.abs(sin)*model.width/2000<=center[1]*scale;
      }
      after = levels.map(h => circumference(preview, h, scale));
    }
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
    return {buffer: output.buffer, measurements, guides, anatomy, limited};
  };
}
