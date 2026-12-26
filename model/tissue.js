// One material state per breast. Millimetres, square millimetres, cc.
// The heat kernel redistributes the *remaining* tissue. Its integral is
// not added to the implant volume or counted again on a contact retry.
const tissueDiffusion=(()=>{
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
  const clearance=4; // mm, engineering margin on the control mesh

  function prepare(region,spread,span) {
    const {mechanics:m,implant:g,layers,sign,depth}=region;
    const nipple=region.apex??region.nipple;
    const {Js,Jg,Jf,Vg,Vf,transfer,base}=m;
    const zones=Object.values(layers);
    const skin=zones.reduce((sum,l)=>sum+l.partition.skin,0)/zones.length/Js;
    // Keep the neutral value and slope at 50%. Roll off both extremes
    // before the same heat drives the layer widths and mesh transport.
    const heat=clamp(transfer,2,24)**2*(1+.25*Math.tanh(4*(spread-.5)));
    const fx=clamp(m.width/g.width,.7,1.5),fy=clamp(m.height/g.height,.7,1.5);
    // Split the membrane area ratio between axes. Extra pocket space
    // increases the corresponding squared radius. Thin cover has less
    // mobile tissue to carry across the shoulders of a low dome.
    const thin=smooth((20-region.tissueThickness)/12);
    const ratio=g.projection/g.width;
    const narrow=thin*smooth((.34-ratio)/.05);
    const aspect=Math.sqrt(fx/fy);
    // When the edge lies within the transfer band, its loaded width
    // carries tissue too. Return to the native footprint as that edge
    // becomes remote. Use at least a coarse lateral ring, as in contact.
    const excess=Math.max(0,(g.width-base)/2);
    const near=1-smooth((2*excess/Math.max(9,transfer)-1.1)/.65);
    // A low dome displaces less tissue against the outer wall. Match
    // the spreading width and the contact correction to that same load.
    const flankLoad=.35+.65*smooth((ratio-.25)/.13);
    const loadedWidth=base+2*excess*near*flankLoad;
    const ax2=(.36*loadedWidth)**2*Js*aspect,ay2=(.53*span)**2*Js/aspect;
    // A more projecting dome has steeper shoulders. Transfer more of the
    // compressed material transversely, without adding volume at the pole.
    // Aspect thresholds and gain are coefficients of the graphical model.
    const lateral=1.3*ax2*clamp((ratio-.30)/.12,0,1);
    // For exp(-x²/a²), heat time D t adds 4 D t to the squared radius.
    // Softer material has greater mobility. The coefficients are model
    // assumptions, not individual tissue measurements.
    const parts=[];
    for (const [cc,mobility] of [[Vg*Jg,.8],[Vf*Jf,1.2]]) {
      const x2=Math.max(1,fx)*(1-.5*narrow)*(ax2+lateral)+4*heat*mobility*fx;
      const y2=Math.max(1,fy)*(1-.35*narrow)*ay2+4*heat*mobility*fy;
      parts.push({cc,x2,y2,peak:1000*cc/(Math.PI*Math.sqrt(x2*y2))});
    }
    // Keep the apex in material coordinates. Project the native landmark
    // into the inclined frame instead of pinning it to the implant axis.
    const cx=clamp((sign*nipple[0]-Math.abs(g.x))*1000*Math.cos(g.yaw)-
      Math.abs(Math.sin(g.yaw))*depth,-.16*g.width,.16*g.width);
    const cy=clamp((nipple[1]-g.y)*1000-.07*g.drop*g.height,-.26*g.height,.06*g.height);
    const core=Math.min(1,base/g.width);
    const total=parts[0].cc+parts[1].cc;
    const mix=total>0 ? parts[0].cc/total : .5;
    const radius2=key=>mix*parts[0][key]+(1-mix)*parts[1][key];
    // Only part of the estimated column is carried directly over the
    // shell. Approximate the original prominence as a paraboloid (mean
    // height depth/2) over the overlap. Excess tissue remains in the
    // full density field. Measured minima are enforced independently.
    const available=Math.max(0,depth/2-skin*Js)*Math.PI*g.width*g.height/4000*core;
    const fraction=total>0 ? Math.min(1,available/total) : 1;
    // Relax narrow loaded peaks before contact. During contact, reduce
    // tangential slip and its smoothing together for a thin envelope.
    const loose=Math.max(thin,smooth(1-2*m.tension));
    // At large area stretches, aggressive free relaxation can put the
    // outer shoulder back inside the shell and cause a sharp contact ridge.
    const reserve=1-.625*smooth((Js-1.95)/.10);
    // Deep native contours need longer to distribute a local pole load.
    // Use the stronger demand once, including when the cover is also thin.
    const prominence=smooth((depth-45)/15);
    // A narrow load on a deep mound concentrates at its centre. A disc
    // close to the full width instead loads the outer shoulder. Between
    // the two, preserve differences in projection on the same footprint.
    const relative=g.width/base, compact=1-smooth((relative-.60)/.145);
    const overlap=smooth(1-(base-g.width)/(.14*base));
    const projecting=smooth((ratio-.38)/.11);
    const crown=Math.max(compact,overlap,.23*projecting);
    const axialPasses=24+Math.round(Math.max(12*prominence*crown,24*reserve*loose*smooth((ratio-.27)/.065)));
    // A projecting shell loads the lateral arc even before the rim reaches
    // the full base. Strong support resists that extra motion, preserving
    // the projection difference between taller shells of the same width.
    const freeFlank=1-smooth(region.support/100);
    const passes=Math.max(axialPasses,24+Math.round(12*prominence*projecting*freeFlank));
    // Thin layers on low domes flatten under excess slip. Preserve more
    // motion for projecting rims, unequal axes or a base transition within
    // one transfer length on either side. Use the strongest of the three
    // demands, so an overlapping condition cannot apply the correction twice.
    const L=Math.max(2,transfer);
    const shoulder=smooth((ratio-.31)/.08)*Math.max(
      smooth(Math.abs(g.width-g.height)/L),
      1-smooth((g.width-base)/(2*L)),
      smooth((ratio-.42)/.05));
    const slip=1-.5*thin*(1-shoulder);
    // A deep native mound can carry a projecting rim without flattening
    // its entire crown. Trade some isotropic smoothing for local bending.
    const normalPasses=22-Math.round(thin*(11-26*shoulder));
    // A low, broad dome under an overhanging lower pole needs bending
    // across the crown. Taper it out on flat, high or mismatched shells.
    const drape=smooth(((m.drape??0)-2)/5);
    const rimBend=drape*smooth((relative-.90)/.075)*smooth((1.10-relative)/.065)
      *smooth((ratio-.235)/.05)*(1-smooth((ratio-.31)/.08));
    const contactPasses=Math.round(normalPasses*(1-.5*prominence-.34*rimBend));
    // In a second, one-sided bending step only excess convex curvature
    // can recede. Use the local cover, including any upper measurements.
    const rimPasses=Math.round(Math.max(16*smooth((20-layers.upper.effective)/12),(20+38*rimBend)*prominence));
    const rimRadius=(.38+.20*prominence+.38*rimBend)*g.width;
    // Only the positive half-width excess loads the lateral rim. Bound
    // travel by both the membrane length and the local size of the shell.
    // An undersized pocket resists slip. A wider one adds no free volume.
    const reach=Math.min(.045*g.width,L);
    // Near the clearance floor, spreading the last layer laterally would
    // leave a flat roof. Use the local loaded cover, including measurements.
    const mobile=smooth((layers.lateral.loaded-clearance)/clearance);
    const lateralTravel=1.1*reach*Math.tanh(excess/reach)*Math.exp(-2*m.pinchX)*mobile*(1-region.shallow);
    // The same mobile fraction governs free relaxation and contact.
    // A shallow dome needs less transfer into the lateral shoulder.
    const marginal=mobile*(1-region.shallow)*near;
    const rimTransfer=1.4*flankLoad*marginal*lateralTravel;
    // A substantial roll can leave a steep medial return. Widen the
    // fairing stencil towards the centre without moving its fixed edge.
    const returnBand=.45*marginal*smooth((lateralTravel/(.045*g.width)-.45)/.4);
    // The ordinary solve has no contact relaxation. A thick upper
    // layer needs more weight on the neighbouring tangent plane. A
    // prominent native crown needs more local curvature smoothing.
    const transition=.06*smooth((layers.upper.effective-20)/28)-(.10+.12*drape*compact)*prominence;
    const shoulderWeight=.10*Math.min(1,excess/reach)*marginal;
    return {parts,skin,heat,cx,cy,core,rx2:radius2('x2'),ry2:radius2('y2'),
      fraction,passes,axialPasses,slip,rimBend,contactPasses,rimPasses,rimRadius,lateralTravel,
      marginal,rimTransfer,returnBand,transition:transition+shoulderWeight};
  }

  // Smooth lateral load in the inclined frame, with no medial tail.
  // The pocket rim, upper pole, fold and fixed patch endpoints taper
  // separately. The caller restores tissue volume before checking contact.
  function lateralMotion(field,u,v,depth,weight) {
    // On narrow shells the moving flank can lie well beyond the equator.
    // Let the taper reach the overlying tissue, not the back of the torso.
    const {marginal}=field;
    const rim=smooth((1.65-Math.hypot(u,v)+.75*marginal)/(.68+.75*marginal));
    const front=smooth((depth+7+8*marginal)/(30-7*marginal));
    const window=smooth((u-.02)/.8)*rim*front*smooth((1-(v+.08)**2)/.9)*smooth(weight/.4);
    return field.lateralTravel*window;
  }

  function thickness(field,x,y) {
    const dx=(x-field.cx)**2,dy=(y-field.cy)**2;
    let height=field.skin;
    // Native tissue displaced outside the overlap uses a kernel twice
    // as wide. The factor 1/4 preserves its integral on the tangent plane.
    for (const {peak,x2,y2} of field.parts) {
      const q=dx/x2+dy/y2;
      height+=peak*(field.core*Math.exp(-q)+.25*(1-field.core)*Math.exp(-.25*q));
    }
    return height;
  }

  // Finite volume diffusion of the insertion field on the actual rest mesh.
  // Symmetric edge fluxes conserve each area-weighted component. No flux
  // crosses the sternum, an immobilised tape vertex or the patch boundary.
  function transport(field,start,motion,neighbors,area,mm,free) {
    const n=area.length,rate=new Float64Array(n),edges=[];
    for(let i=0;i<n;i++) {
      if (!free[i] || !(area[i]>0)) continue;
      for (const j of neighbors[i]) {
        if (j<=i || !free[j] || !(area[j]>0)) continue;
        const a=3*i,b=3*j;
        const d2=mm**2*((start[a]-start[b])**2+(start[a+1]-start[b+1])**2+(start[a+2]-start[b+2])**2);
        if (d2<1e-8) continue;
        const mass=2*area[i]*area[j]/(area[i]+area[j]);
        const conductance=8*mass/(d2*(neighbors[i].length+neighbors[j].length));
        edges.push({a,b,wa:conductance/area[i],wb:conductance/area[j]});
        rate[i]+=conductance/area[i];
        rate[j]+=conductance/area[j];
      }
    }
    // A symmetric local cap keeps every explicit update a convex combination
    // even on very short edges, without letting a sliver stall the editor.
    const steps=Math.min(48,Math.max(1,Math.ceil(field.heat*Math.max(...rate)/.82)));
    for (const edge of edges) {
      const dt=Math.min(field.heat/steps,.82/Math.max(rate[edge.a/3],rate[edge.b/3]));
      edge.wa*=dt;edge.wb*=dt;
    }
    let u=motion.slice(),next=new Float64Array(motion.length);
    for (let pass=0;pass<steps;pass++) {
      next.set(u);
      for (const {a,b,wa,wb} of edges) for(let k=0;k<3;k++) {
        const d=u[b+k]-u[a+k];
        next[a+k]+=wa*d;
        next[b+k]-=wb*d;
      }
      [u,next]=[next,u];
    }
    return u;
  }

  // Relative areal density of the compressed mobile layers. Skin is an
  // envelope, so its constant term must not feed volume back into the tails.
  function density(field,x,y) {
    const peak=thickness(field,field.cx,field.cy)-field.skin;
    return peak>0 ? (thickness(field,x,y)-field.skin)/peak : 0;
  }

  // Redistribute the curvature of the loaded surface, not just the initial
  // displacement. Pure heat flow would shrink it. Subtract the area-weighted
  // normal speed on the mobile part, so the first variation of volume is
  // zero. The caller reprojects the small finite-step residual only once.
  // Faces and neighbour keys index XYZ triplets, ids are vertex numbers.
  function relax(field,{points,mm,ids,faces,neighbors,mobility,load}) {
    if (!(load>0)) return;
    const original=points.slice(),normal=new Float64Array(points.length);
    const rates=new Float64Array(ids.length),area=new Float64Array(ids.length);
    const free=[];
    for (let i=0;i<ids.length;i++) if (mobility[i]>0) free.push(i);
    for (let pass=0;pass<field.passes;pass++) {
      // Taper the extra motion to zero at the sternum. The same mobility
      // must weight the flux integral and the actual displacement.
      if (pass===field.axialPasses) {
        mobility=mobility.map((w,i)=>w*smooth((Math.abs(original[3*ids[i]])*mm-12)/38));
      }
      normal.fill(0);
      for (let j=0;j<faces.length;j+=3) {
        const p=faces[j],q=faces[j+1],r=faces[j+2];
        const x=points[q]-points[p],y=points[q+1]-points[p+1],z=points[q+2]-points[p+2];
        const u=points[r]-points[p],v=points[r+1]-points[p+1],w=points[r+2]-points[p+2];
        for (let k=j;k<j+3;k++) {
          const a=faces[k];
          normal[a]+=y*w-z*v;
          normal[a+1]+=z*u-x*w;
          normal[a+2]+=x*v-y*u;
        }
      }
      let mass=0,flux=0;
      for (const i of free) {
        const p=3*ids[i],near=neighbors.get(p);
        area[i]=Math.hypot(normal[p],normal[p+1],normal[p+2]);
        if (!area[i] || !near?.length) { rates[i]=0; continue; }
        for (let k=0;k<3;k++) normal[p+k]/=area[i];
        let sum=0,weight=0;
        for (const q of near) {
          const x=points[q]-points[p],y=points[q+1]-points[p+1],z=points[q+2]-points[p+2];
          // Regularise the mesh Laplacian at short edges (12 mm²). Limit
          // the explicit step in both relative and physical units (2 mm).
          const w=1/(12+mm*mm*(x*x+y*y+z*z));
          sum+=w*(normal[p]*x+normal[p+1]*y+normal[p+2]*z);
          weight+=w;
        }
        const speed=.65*sum/weight*Math.min(1,2*field.heat*weight/near.length);
        rates[i]=speed/Math.sqrt(1+(speed*mm/2)**2);
        flux+=mobility[i]*area[i]*rates[i];
        mass+=mobility[i]*area[i];
      }
      if (!mass) break;
      for (const i of free) {
        const p=3*ids[i],d=mobility[i]*(rates[i]-flux/mass);
        for (let k=0;k<3;k++) points[p+k]+=d*normal[p+k];
      }
    }
    for (const i of free) {
      const p=3*ids[i];
      for (let k=p;k<p+3;k++) points[k]=original[k]+load*(points[k]-original[k]);
    }
  }

  return Object.freeze({clearance,prepare,thickness,density,transport,relax,lateralMotion});
})();
