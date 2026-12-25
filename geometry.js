// One upright profile for the surface response, clearance and X-ray mesh.
// Invert y = t - drop*(1-t²). The widest, deepest section moves down while
// both ends stay at the nominal height. All three radii are normalized.
function implantSection({drop, exponent}, y) {
  if (Math.abs(y) >= 1) return {width:0, front:0, rear:0};
  const t = 2*(y+drop)/(1+Math.sqrt(1+4*drop*(y+drop)));
  const r = Math.sqrt(Math.max(0, 1-t*t));
  const upper = drop * Math.max(0,t)**2 * Math.min(1,exponent/.46);
  const width = r**Math.min(1,.65+exponent) * (1-upper);
  return {width, front:r**(2*exponent)*(1-2.2*upper), rear:r};
}

// Evaluate the exported GNM Body bind pose. Coordinates are in metres.
function createGeometryEditor(meta) {
  const {template, fields, patches, torsoEdges, torsoStrength, rim} = meta;
  const size = meta.vertices * 3;
  const specs = new Map();
  for (const group of meta.catalog) {
    // Illustrative profiles only, not measured gel or patient properties.
    const drop = group.shape==='anatomic' ? .22 : group.name.includes('Ergonomix') ? .27 : .14;
    for (const [code, cc, width, height, projection] of group.sizes) {
      specs.set(code, {shape: group.shape, drop, cc, width, height, projection});
    }
  }
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const smooth = x => {
    const t = clamp(x, 0, 1);
    return t * t * (3 - 2 * t);
  };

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

  const chestNeighbors = new Map();
  for (const [ids] of Object.values(patches)) {
    for (const id of ids) chestNeighbors.set(3*id, []);
  }
  for (let i=0; i<meta.edges.length; i+=2) {
    const a=3*meta.edges[i], b=3*meta.edges[i+1];
    chestNeighbors.get(a)?.push(b);
    chestNeighbors.get(b)?.push(a);
  }

  // A tape difference constrains the two front patches together. Keep the
  // body chosen in the shape editor, including its own underbust section.
  function fitBust(vertices, {bust, under}, scale, [peak, fold]) {
    if (bust == null || under == null || bust <= under) return false;
    const target = circumference(vertices, fold, scale) + (bust - under);
    const initial = circumference(vertices, peak, scale);
    if (Math.abs(target - initial) < .05) return false;

    const original = vertices.slice();
    const expanding = target > initial;
    // Pin both ends of every edge intersecting the underbust tape, including
    // triangle diagonals that are absent from the quad-neighbor graph.
    const fixed = new Set();
    for (let i=0; i<torsoEdges[0].length; i++) {
      const p=3*torsoEdges[0][i], q=3*torsoEdges[1][i];
      if ((original[p+1] >= fold) !== (original[q+1] >= fold)) {
        fixed.add(p);
        fixed.add(q);
      }
    }
    const offsets = [], nodes = [];
    for (const patch of [patches.left, patches.right]) {
      const [ids, weights] = patch;
      const [cx, cy, cz] = patchCenter(original, patch);
      const span = cy - fold;
      if (span < .02 || Math.abs(cx) < .02 || cz < .02) return false;
      for (let i = 0; i < ids.length; i++) {
        const p = 3*ids[i];
        if (fixed.has(p)) continue;
        const s = original[p]/cx;
        const above = original[p+1] - fold;
        if (expanding) {
          if (above <= .012) continue;
          // Roll the front outwards and around the lower pole, tapering
          // into the existing cleavage and the upper slope on each side.
          const u = s - 1, h = above/span - 1;
          const w = smooth((h + .88)/.78) * weights[i]**.75 * smooth((u + .94)/.62)
            * Math.exp(-1.1*u*u - (h >= 0 ? .65 : .15)*h*h);
          offsets.push([p, Math.sign(cx)*(.25 + .75*u)*w, .75*h*w, w]);
        } else {
          // Fade into the fixed chest wall and preserve some curvature at
          // the peak. A uniform inward displacement would leave two ridges.
          const w = smooth((original[p+2]/cz-.26)/.57)*smooth((above-.005)/.050)
            * smooth((peak+.083-original[p+1])/.066);
          if (!w) continue;
          const r2 = (s-1)**2 + (.82*(above-span)/span+.10)**2;
          const depth = 1 - .44*Math.exp(-2.65*r2) + .44*smooth(1-s/.74);
          nodes.push([p, .74*w, chestNeighbors.get(p), depth]);
        }
      }
    }
    if (!expanding) {
      // Relax the entire front surface toward a smooth target. Interpolate
      // only up to this target even when the requested difference is smaller.
      let surface = original.slice(), next = original.slice();
      for (let step=0; step<98; step++) {
        for (const [p, rate, neighbors] of nodes) {
          for (let k=0; k<3; k++) {
            let sum = 0;
            for (const q of neighbors) sum += surface[q+k];
            next[p+k] = surface[p+k] + rate*(sum/neighbors.length - surface[p+k]);
          }
        }
        [surface, next] = [next, surface];
      }
      for (const [p,,,depth] of nodes) {
        offsets.push([p, original[p]-surface[p], original[p+1]-surface[p+1],
          depth*(original[p+2]-surface[p+2])]);
      }
    }

    // Re-evaluate the tape from the same unmodified mesh on each trial.
    // A bounded displacement prevents extreme inputs from resizing the ribs.
    let lo = expanding ? 0 : -1, hi = expanding ? .050 : 0;
    for (let pass = 0; pass < 11; pass++) {
      const amount = (lo + hi)/2;
      for (const [p, dx, dy, dz] of offsets) {
        vertices[p] = original[p] + amount*dx;
        vertices[p+1] = original[p+1] + amount*dy;
        vertices[p+2] = original[p+2] + amount*dz;
      }
      const measured = circumference(vertices, peak, scale);
      if (Math.abs(measured - target) < .01) break;
      if (measured < target) lo = amount;
      else hi = amount;
    }
    return limitEdits(vertices, original);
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
    for (const [x0,z0,x1,z1] of segments) {
      if ((x-x0)*(x-x1)>0 || x1===x0) continue;
      const z=z0+(z1-z0)*(x-x0)/(x1-x0);
      front=inside ? Math.min(front,z) : Math.max(front,z);
    }
    return front===Infinity ? -Infinity : front;
  }

  // Model estimates, not detected anatomical landmarks. The front of the
  // section locates the ends of a projected caliper measurement.
  function breastLandmarks(vertices, side, values, scale, [peak,under], front, mode) {
    const sign = side === 'left' ? 1 : -1;
    const [x, cy] = patchCenter(vertices, patches[side]);
    const half = Math.max(...front.map(([x0,,x1])=>Math.max(sign*x0,sign*x1)));
    const target = values[side+'_baseWidth'];
    const width = Math.min(half-.005, target ? target/(100*scale) : 1.68*Math.abs(x));
    const inner = clamp(sign*x - width/2, .005, half-width);
    const outer = Math.min(half,inner + width);
    const ends = [inner,outer].map(px=>[sign*px*scale,peak*scale,surfaceZ(front,sign*px)*scale]);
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
      layers[site]={p:nearest, superficial:thickness[site], gland:values[key+'gland'],
        retroFat:values[key+'retroFat'], fascia:values[key+'fascia'], muscle:values[key+'muscle']};
    }
    return {sign, inner, outer, cy, under, ends, projected, sites, thickness, layers, center:[x*scale,cy*scale], width:width*scale*100,
            estimated:target==null};
  }

  // Integrate horizontal sections of the closed shell. The volume separates
  // into the normalized depth across each row and the area down its height.
  // Fit each catalogue entry once, independently of the patient's surface.
  function fitProfile(spec) {
    const {width,height,projection,cc,drop}=spec;
    const target=4000*cc/(width*height*projection);
    let lo=.06, hi=1.5;
    for (let pass=0; pass<15; pass++) {
      const exponent=(lo+hi)/2;
      const profile={drop,exponent};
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

  // Constrained surface approximation. The chest-wall depth is interpolated
  // from the rim. These are graphical constraints, not material constants.
  function reshapeChest(vertices, side, code, values, scale, region, plane) {
    const spec = specs.get(code);
    const {shape, drop, width, height, projection} = spec;
    const [ids, weights, neighbors] = patches[side];
    const {sign,inner,outer,cy,under} = region;
    const cx = (inner+outer)/2;
    const mm = 1000*scale;
    const spread = clamp(values[side+'_spread'] ?? 50, 0, 100) / 100;
    const exponent = spec.exponent ??= fitProfile(spec);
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
    // Align the fullest section, not the middle of the bounding box, with
    // the mound. Reserve a small visual gap above the estimated lower fold.
    const [medial,lateralEnd]=region.ends;
    const yaw=sign*clamp(Math.atan2(medial[2]-lateralEnd[2],2*half*scale),-.35,.35);
    // Centre the body of the rotated shell in the footprint. Its rear
    // origin lies medial to that centre, with clearance at the sternum.
    const model=region.implant={
      x:sign*Math.max(.004+Math.cos(yaw)*width/2000,cx*scale-Math.abs(Math.sin(yaw))*projection/2000),
      y:Math.max(cy*scale+(drop-.08*spread)*height/2000,under*scale+height/2000+.009),
      yaw,width,height,projection,shape,exponent,drop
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
      const u=2*dx*mm/width, v=2*(y*scale-model.y)*1000/height;
      const row=implantSection(model,v);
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
      const r=Math.hypot(u, v+drop);
      const rimWeight=smooth(1-Math.abs(r-.89)/.42);
      const ripple=mobility[i]*rimWeight*(1-.65*visual)*(1-.55*muscle);
      region.demo.push([ids[i],ripple,mobility[i]*muscle*smooth((1.25-r)/.5)]);

      // Blend the local response with a broader one carried by the same
      // vertices that drive preoperative shaping. A tight cap alone loses
      // the upper slope and can push thin peripheral areas out too far.
      const cap=row.width ? projection*row.front*Math.max(0,1-(u/row.width)**2)**exponent : 0;
      const support=.35*depth(x,y,z)+.65*central;
      const local=(support**power+cap**power)**(1/power)-support;
      const envelope=weights[i]*Math.exp(-.68*(u*u+.62*(v+drop)**2));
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

  // Place the complete upright shell inside the final surface. A few tissue
  // readings alone cannot constrain the curved rim between measurement sites.
  function placeImplant(preview, base, side, {implant:model, layers, sign}, scale, midline) {
    const surface=patchCenter(preview,patches[side])[2]*scale;
    const native=patchCenter(base,patches[side])[2]*scale;
    const depth=model.projection/1000;
    const cos=Math.cos(model.yaw), sin=Math.sin(model.yaw);
    let z=surface-depth-.5*Math.max(0,depth-(surface-native));

    // Sample the rotated front, including the lower return. The small gap
    // accommodates the smoothing between this mesh and the display mesh.
    for (let i=0; i<=40; i++) {
      const v=Math.cos(Math.PI*i/40);
      const y=(model.y+v*model.height/2000)/scale;
      const row=implantSection(model,v);
      const front=frontContour(preview,y,sign);
      for (let j=0; j<=56; j++) {
        const u=Math.cos(Math.PI*j/56);
        const dx=u*model.width*row.width/2000;
        const dz=depth*(.09+.91*row.front*(1-u*u)**model.exponent);
        const x=(model.x+cos*dx+sin*dz)/scale;
        let skin=surfaceZ(front,x,true)*scale;
        if (sign*x*scale>Math.abs(model.x)+.3*model.width/1000)
          skin=Math.min(skin,surfaceZ(front,x+sign*.002/scale,true)*scale);
        if (sign*x<0 || !Number.isFinite(skin)) { model.outOfBounds=true; return; }
        z=Math.min(z,skin-.004-(cos*dz-sin*dx));
      }
    }
    // Preserve any additional cover at the actual reported sites. This
    // clearance is in the projection direction, not a thickness prediction.
    for (const {p,known} of Object.values(layers)) {
      if (known==null) continue;
      const x=preview[p]*scale-model.x;
      const row=implantSection(model,2*(preview[p+1]*scale-model.y)*1000/model.height);
      if (!row.width) continue;
      let lo=0, hi=depth;
      for (let j=0;j<12;j++) {
        const h=(lo+hi)/2;
        const u=2*(x-sin*h)*1000/(cos*model.width*row.width);
        if (Math.abs(u)<1 && h<depth*(.09+.91*row.front*(1-u*u)**model.exponent)) lo=h;
        else hi=h;
      }
      if (lo>0) z=Math.min(z,preview[p+2]*scale-known/1000-(lo-sin*x)/cos);
    }
    model.z=z;
    model.outOfBounds=z-Math.abs(sin)*model.width/2000<=midline*scale;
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

  return function evaluate({values = {}, refs = {}, planes = {}, coverageModes = {}}) {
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
    let limited = reference ? limitEdits(base, reference) : false;
    const peak = (patchCenter(base, patches.left)[1] + patchCenter(base, patches.right)[1]) / 2;
    const levels = [peak, under];
    if (fitBust(base, values, scale, levels)) limited=true;
    const guides = levels.map(y=>({points:[],closed:true}));
    const measured = levels.map((y,i)=>circumference(base,y,scale,guides[i]));
    const anatomy = {};
    const front=frontContour(base,peak);
    for (const side of ['left','right']) {
      anatomy[side] = breastLandmarks(base, side, values, scale, levels, front, coverageModes[side]);
    }

    let after = measured;
    if (hasImplants) {
      preview.set(base);
      for (const side of ['left', 'right']) {
        if (refs[side]) reshapeChest(preview, side, refs[side], values, scale, anatomy[side], planes[side]);
      }
      if (limitEdits(preview,base)) limited=true;
      for (const side of ['left','right']) {
        if (anatomy[side].implant) placeImplant(preview, base, side, anatomy[side], scale, center[1]);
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
