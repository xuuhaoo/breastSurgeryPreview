// Coupled contact and volume projection on a fixed inclined implant.
// Positions outside this module are metres. The local solve uses mm and cc.
// No dimensions, pressures, material parameters or support poses are fitted.
const implantContact=(()=>{
  const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
  const dot=(x,y)=>x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
  const cross=(x,y)=>[x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]];
  const {clearance}=tissueDiffusion;
  const frontDepth=(model,row,u,x,y)=>
    model.projection*(.09+.91*row.front*(1-u*u)**model.exponent)-implantBend(model,x,y);

  // The front of every intersected triangle must cover the shell. Checking
  // only the outermost hit can mask a second surface across the return arc.
  // The sweep includes the exact legacy stencil and its lateral safety strip.
  function sweep(frame,faces,model,sign,contact) {
    const {width,height,x:origin,yaw,pitch}=model;
    const cos=Math.cos(yaw),sin=Math.sin(yaw),up=Math.cos(pitch),tilt=Math.sin(pitch);
    for(let h=0;h<=80;h++) {
      const t=Math.cos(h*Math.PI/80),section=implantSection(model,t);
      const y=t*height/2,line=[];
      for(let l=0;l<faces.length;l+=3) {
        const p=faces[l],q=faces[l+1],r=faces[l+2];
        const ay=frame[p+1],by=frame[q+1],cy=frame[r+1];
        if(y<Math.min(ay,by,cy)||y>Math.max(ay,by,cy))continue;
        const ax=frame[p],dx=frame[q]-ax,dy=by-ay,ex=frame[r]-ax,ey=cy-ay;
        const det=dx*ey-dy*ex;
        if(det>0)line.push({p,q,r,ax,dy,ey,det,X:dx*(y-ay),Y:ex*(y-ay)});
      }
      function ray(x,z) {
        let hit=false;
        for(const {p,q,r,ax,dy,ey,det,X,Y} of line) {
          const b=((x-ax)*ey-Y)/det;
          if(b<0||b>1)continue;
          const c=(X-dy*(x-ax))/det;
          if(c<0||b+c>1)continue;
          const a=1-b-c;
          const miss=z+clearance-(a*frame[p+2]+b*frame[q+2]+c*frame[r+2]);
          if(!contact(p,q,r,a,b,c,miss,x,y))return false;
          hit=true;
        }
        return hit;
      }
      for(let j=0;j<(section.width?113:1);j++){
        const u=Math.cos(Math.PI*j/112),x=u*width*section.width*.5;
        const z=frontDepth(model,section,u,x,y);
        if(sign*(1000*origin+cos*x+sin*(tilt*y+up*z))<=0 || !ray(x,z))return false;
        if(sign*x>.3*width && !ray(x+sign*2,z))return false;
      }
    }
    return true;
  }

  // C is a compactly supported compliance kernel (Wendland C2 with a small
  // positive diagonal). First satisfy the volume equality. Then project C
  // into its null space so every subsequent contact update preserves it.
  function solve(rows,flux,strength,ids,skin,mm,difference,predictor) {
    const n=ids.length;
    // Index n stands for all immobile vertices, with zero compliance.
    const C=Array.from({length:n+1},()=>new Float64Array(n+1));
    const projected=new Float64Array(n+1);
    for(let i=0;i<n;i++) {
      if(!strength[i])continue;
      const p=3*ids[i];
      for(let j=0;j<=i;j++) {
        if(!strength[j])continue;
        const q=3*ids[j];
        const d=mm*Math.sqrt((skin[p]-skin[q])**2+(skin[p+1]-skin[q+1])**2+(skin[p+2]-skin[q+2])**2)/85;
        if(d>=1)continue;
        C[i][j]=C[j][i]=strength[i]*strength[j]*((1-d)**4*(1+4*d)+(i===j ? .015 : 0));
      }
    }
    let sum=0;
    for(let i=0;i<n;i++){
      for(let j=0;j<n;j++)projected[i]+=C[i][j]*flux[j];
      sum+=projected[i]*flux[i];
    }
    if(!(sum>1e-9))return;
    const u=new Float64Array(n+1);
    for(let i=0;i<n;i++){
      u[i]=projected[i]*difference/sum;
      for(let j=0;j<n;j++)C[i][j]-=projected[i]*projected[j]/sum;
    }
    // Dual projected Gauss-Seidel. Multipliers are non-negative and can
    // decrease when a neighbouring contact has already lifted this face.
    const budget=predictor?20:360;
    for(let pass=1;pass<=budget;pass++){
      // A one-way sweep can favour the last faces of a slow contact
      // solve. Alternate direction over the final fifth of the budget
      // while retaining the same iteration limit and stopping tests.
      const reverse=!predictor && pass>.8*budget && pass%2;
      for(let jRow=0;jRow<rows.length;jRow++) {
        const row=rows[reverse?rows.length-1-jRow:jRow];
        const {i,j,k,a,b,c,target}=row;
        const gap=target-u[i]*a-u[j]*b-u[k]*c;
        if(gap<=0&&!row.load)continue;
        const A=C[i],B=C[j],D=C[k];
        const den=a*a*A[i]+b*b*B[j]+c*c*D[k]+2*(a*b*A[j]+a*c*A[k]+b*c*B[k]);
        if(!(den>1e-12)){
          if(gap<row.tol)continue;
          return;
        }
        const d=Math.max(-row.load,1.12*gap/den);
        row.load+=d;
        for(let m=0;m<n;m++)u[m]+=d*(a*A[m]+b*B[m]+c*D[m]);
      }
      if(pass<16||pass%4)continue;
      // Stop inside the numerical buffers. The actual Float32 geometry
      // must still pass the original deformation guard and a fresh sweep.
      if(rows.every(({i,j,k,a,b,c,target,tol})=>target-u[i]*a-u[j]*b-u[k]*c<tol))
        return {u,pass};
    }
    // An unfinished predictor may still seed the constrained corrector.
    // It is never returned as a surface, even if its volume is exact.
    if(predictor && u.every(Number.isFinite))return {u,pass:budget};
  }

  // With in-plane coordinates held fixed, edge-length intervals, signed
  // triangle area, first-exit contact and enclosed volume are all affine
  // constraints on the remaining axial degrees of freedom.
  function project(ctx,frame,axis,mm,canMove,update,finish) {
    const {model,mechanics,skin,base,sign,faces,chestFaces,ids,weights,delta,guard,layers}=ctx;
    const n=ids.length,rows=[],index=new Int32Array(base.length).fill(n);
    const strength=new Float64Array(n+1),flux=new Float64Array(n+1);
    for(let i=0;i<n;i++){
      const p=3*ids[i];
      if(!canMove(p)||!(ctx.halo?.[i]??weights[i]))continue;
      index[p]=i;
      strength[i]=(.65+.35*smooth(weights[i]/.24))*smooth((sign*base[p]-.002)/.024);
      if(ctx.halo)strength[i]*=ctx.halo[i]*(.5+.5*smooth(weights[i]/.03));
    }
    function add(i,j,k,a,b,c,target,tol=.001) {
      if(i===n&&j===n&&k===n)return target<=0;
      rows.push({i,j,k,a,b,c,target,tol,load:0});
      return true;
    }
    const edges=new Set();
    function edge(p,q){
      if(p>q)[p,q]=[q,p];
      const key=p*base.length+q;
      if(edges.has(key))return;
      edges.add(key);
      const i=index[p],j=index[q];
      if(i===n&&j===n)return;
      const len2=mm*mm*((base[p]-base[q])**2+(base[p+1]-base[q+1])**2+(base[p+2]-base[q+2])**2);
      const d2=(frame[p]-frame[q])**2+(frame[p+1]-frame[q+1])**2;
      const dz=frame[q+2]-frame[p+2];
      // Stay on the current branch of the minimum-length condition.
      const upper=Math.sqrt(Math.max(0,1.898**2*len2-d2));
      const lower=Math.sqrt(Math.max(0,.352**2*len2-d2));
      const lo=lower&&dz>=0?lower:-upper,hi=lower&&dz<0?-lower:upper;
      add(i,j,n,1,-1,0,dz-hi,.002);
      add(j,i,n,1,-1,0,lo-dz,.002);
    }
    const vec=(s,a,b)=>[(s[a]-s[b])*mm,(s[a+1]-s[b+1])*mm,(s[a+2]-s[b+2])*mm];
    for(let l=0;l<faces.length;l+=3){
      const p=faces[l],q=faces[l+1],r=faces[l+2];
      edge(p,q);edge(q,r);edge(r,p);
      const rest=cross(vec(base,q,p),vec(base,r,p));
      const x=vec(skin,q,p),y=vec(skin,r,p),cur=cross(x,y);
      const i=index[p],j=index[q],k=index[r];
      // One third of the oriented area, converted from mm² to cc/mm.
      const weight=dot(axis,cur)/6000;
      flux[i]+=weight;flux[j]+=weight;flux[k]+=weight;
      const f=dot(rest,rest);
      if(!f)return;
      const b=dot(rest,cross(axis,y))/f,c=dot(rest,cross(x,axis))/f;
      const norm=Math.hypot(b,c,b+c);
      if(norm>1e-8&&!add(i,j,k,(-b-c)/norm,b/norm,c/norm,(.201-dot(rest,cur)/f)/norm))return;
    }
    // A rejected placement may have a separate volume-only preview.
    // Only this path can omit contact and it must remain out of bounds.
    const rays=model.outOfBounds || sweep(frame,chestFaces,model,sign,(p,q,r,a,b,c,miss,x,y)=>{
      const i=index[p],j=index[q],k=index[r];
      if(i===n&&j===n&&k===n)return miss<=0;
      // A lower bound on the same skin, never a second displacement.
      let layer=0;
      if (finish) {
        const field=mechanics.diffusion;
        layer=tissueDiffusion.thickness(field,sign*x,y);
        // Preserve the lateral response under the final axial projection.
        // Exchange equal integrals on the inclined plane. The broader
        // source loses what the rim gains, without a second displacement.
        if (field.rimTransfer>0) {
          const u=2*sign*x/model.width,v=2*y/model.height;
          const vertical=((v+.12)/.77)**2;
          const rim=Math.exp(-(((u-.88)/.35)**2+vertical));
          const core=Math.exp(-((u/.86)**2+vertical))*(.35/.86);
          layer+=field.rimTransfer*(rim-core);
        }
        if (field.fraction<1) layer=field.skin+(layer-field.skin)*field.fraction;
      }
      return add(i,j,k,a,b,c,miss+.14+Math.max(0,layer-clearance),.06);
    });
    if(!rays)return;
    // Measured layers are independent lower bounds in addition to the
    // common shell clearance. They must survive both solve and fairing.
    function measured(check){
      for(const {p,loadedMin} of Object.values(layers)){
        if(loadedMin==null)continue;
        const row=implantSection(model,2*frame[p+1]/model.height);
        if(!row.width)continue;
        const u=2*frame[p]/(model.width*row.width);
        if(Math.abs(u)>=1)continue;
        const z=frontDepth(model,row,u,frame[p],frame[p+1]);
        const miss=z+loadedMin-frame[p+2];
        if(check?miss>0:!add(index[p],n,n,1,0,0,miss+.01))return false;
      }
      return true;
    }
    if(!measured(false))return;
    for(let i=0;i<n;i++){
      const p=3*ids[i];
      if(index[p]===n)continue;
      let shift=0;
      for(let k=0;k<3;k++)shift+=axis[k]*(skin[p+k]-base[p+k])*mm;
      add(i,n,n,1,0,0,-Math.max(0,shift));
      if(sign*axis[0]>0)add(i,n,n,1,0,0,(.002-sign*skin[p])*mm/(sign*axis[0]));
    }
    const step=solve(rows,flux,strength,ids,skin,mm,mechanics.target-delta(),!finish);
    if(!step)return;
    for(let i=0;i<n;i++)for(let k=0;k<3;k++)skin[3*ids[i]+k]+=step.u[i]*axis[k]/mm;
    const limited=guard();
    update();
    if(!finish)return step.pass;
    if(limited || !(Math.abs(delta()-mechanics.target)<.02))return;
    if(!measured(true))return;
    if(!model.outOfBounds && !sweep(frame,chestFaces,model,sign,(p,q,r,a,b,c,miss)=>miss<=0))return;
    return step.pass;
  }

  // Discrete mean curvature relaxation with a first-order volume multiplier.
  // Work in the implant frame. Near a steep return, project the correction
  // onto the true triangle normal instead of driving the skin axially.
  function relaxContact(ctx,frame,mm,canMove,update) {
    const {skin,base,sign,ids,halo,model,faces,neighbors,mechanics}=ctx;
    const c=Math.cos(model.yaw),s=Math.sin(model.yaw),up=Math.cos(model.pitch),tilt=Math.sin(model.pitch);
    const normal=new Float64Array(skin.length),step=normal.slice(),weight=normal.slice();
    const free=[];
    for (let i=0;i<ids.length;i++) {
      const p=3*ids[i];
      if (canMove(p)) free.push([p,halo[i]*smooth((base[p]*sign-.002)/.025)]);
    }
    function move(p,x,y,z) {
      const axial=up*z+tilt*y;
      skin[p]+=(c*x+s*axial)/mm;
      skin[p+1]+=(up*y-tilt*z)/mm;
      skin[p+2]+=(c*axial-s*x)/mm;
    }
    function face(p,q,r) {
      const x=frame[q]-frame[p],y=frame[q+1]-frame[p+1],z=frame[q+2]-frame[p+2];
      const u=frame[r]-frame[p],v=frame[r+1]-frame[p+1],w=frame[r+2]-frame[p+2];
      return [y*w-z*v,z*u-x*w,x*v-y*u];
    }
    // A spherical patch of radius R has normal sag |edge|²/(2R).
    // Only relax the excess over that sag on the lateral shoulder.
    // R and the bounded 0.55 mm step are numerical shape parameters.
    // Contact and measured thickness are reprojected after relaxation.
    function rimStep(p,near,curvature) {
      if (curvature>=0) return 0;
      const x=frame[p],y=frame[p+1],u=2*x/model.width,v=2*y/model.height;
      const taper=smooth((sign*u+.05+.75*mechanics.diffusion.rimBend)/.35)*smooth((1-Math.hypot(u,v))/.25);
      if (!taper) return 0;
      const row=implantSection(model,v);
      if (Math.abs(u)>=row.width) return 0;
      let d2=0;
      for (const q of near) for (let k=0;k<3;k++) d2+=(frame[q+k]-frame[p+k])**2;
      const excess=Math.min(0,curvature+d2/near.length/(2*rimRadius));
      if (!excess) return 0;
      const freeGap=frame[p+2]-frontDepth(model,row,u/row.width,x,y)-clearance;
      return .55*taper*smooth(freeGap/Math.max(2,mechanics.transfer))*excess/Math.sqrt(1+excess*excess);
    }
    const {contactPasses,rimPasses,rimRadius}=mechanics.diffusion;
    const passes=contactPasses+rimPasses;
    for (let pass=0;pass<passes;pass++) {
      normal.fill(0);step.fill(0);
      for (let i=0;i<faces.length;i+=3) {
        const n=face(faces[i],faces[i+1],faces[i+2]);
        for (let j=i;j<i+3;j++) for (let k=0;k<3;k++) normal[faces[j]+k]+=n[k];
      }
      let flux=0,area=0;
      for (const [p,f] of free) {
        const l=Math.hypot(normal[p],normal[p+1],normal[p+2]);
        if (!l) continue;
        const near=neighbors.get(p);
        let curvature=0;
        for (const q of near) for (let k=0;k<3;k++) step[p+k]+=frame[q+k]-frame[p+k];
        for (let k=0;k<3;k++) {
          normal[p+k]/=l;step[p+k]/=near.length;
          curvature+=normal[p+k]*step[p+k];
        }
        if (pass>=contactPasses) {
          const change=f*rimStep(p,near,curvature);
          for (let k=0;k<3;k++) step[p+k]=change*normal[p+k];
          flux+=change*l/6000;
        } else {
          const rate=.45*f/Math.sqrt(1+(.45*curvature/2.5)**2);
          for (let k=0;k<3;k++) {
            step[p+k]=rate*(.55*step[p+k]+.45*curvature*normal[p+k]);
            flux+=normal[p+k]*step[p+k]*l/6000;
          }
        }
        area+=f*l/6000;
      }
      if (!(area>0)) return;
      const shift=Math.max(-2,Math.min(2,.7*(mechanics.target-ctx.delta()-flux)/area));
      for (const [p,f] of free) move(p,step[p]+shift*f*normal[p],
        step[p+1]+shift*f*normal[p+1],step[p+2]+shift*f*normal[p+2]);
      update();
      step.fill(0);weight.fill(0);
      sweep(frame,ctx.chestFaces,model,sign,(p,q,r,a,b,d,miss)=>{
        if (miss<-.55) return true;
        const n=face(p,q,r);
        const gap=(miss+.55)*n[2]/dot(n,n);
        function distribute(i,t) {
          weight[i]+=t;
          for (let k=0;k<3;k++) step[i+k]+=t*gap*n[k];
        }
        distribute(p,a);distribute(q,b);distribute(r,d);
        return true;
      });
      for (const [p] of free) {
        if (weight[p]) {
          const gain=.8/weight[p];
          move(p,step[p]*gain,step[p+1]*gain,step[p+2]*gain);
        }
        // Limit convergence towards the sternum in material coordinates.
        const x=sign*base[p];
        if (x<.045) skin[p]=sign*Math.max(.65*x*smooth((.045-x)/.02),sign*skin[p]);
      }
      if (pass%3===2 || pass===passes-1) ctx.guard();
      update();
    }
  }

  // A tangential predictor lets material slide towards the superior and
  // lateral rim. Its amplitude is a solver parameter, never an adjustment
  // to the shell, pocket, cover or volume target. Reproject after fairing.
  function fit(ctx) {
    const {model,mechanics,sign,skin,base,scale,ids,weights,fixed,neighbors,local,fair,guard}=ctx;
    const cos=Math.cos(model.yaw),sin=Math.sin(model.yaw);
    const up=Math.cos(model.pitch),tilt=Math.sin(model.pitch),axis=[sin*up,-tilt,cos*up];
    const mm=1000*scale,frame=new Float64Array(skin.length);
    const rejected=!!model.outOfBounds;
    const factor=rejected ? mechanics.recipe.surfaceOnly : (mechanics.recipe.contact??.4)*mechanics.diffusion.slip;
    if(!factor)return;
    const blendRate=rejected ? .95 : .65, fairRate=rejected ? .35 : .55, repeats=rejected ? 1 : 4;
    const bandWeight=new Map(ids.map((id,i)=>[3*id,ctx.halo?.[i]??1]));
    const canMove=p=>!fixed.has(p)&&sign*base[p]>=.004;
    function update() {
      for(const p of ctx.chestVertices){
        const x=skin[p]*mm-model.x*1000,y=skin[p+1]*mm-model.y*1000,z=skin[p+2]*mm-model.z*1000;
        const t=sin*x+cos*z;
        frame[p]=cos*x-sin*z;frame[p+1]=up*y+tilt*t;frame[p+2]=up*t-tilt*y;
        for(let k=0;k<3;k++)local[p+k]=frame[p+k]/1000;
      }
    }
    const iterations=[];
    update();
    for(const finish of [false,true]){
      const origin=skin.slice();
      fair();
      for(let i=0;i<ids.length;i++){
        const p=3*ids[i];
        if(!canMove(p))continue;
        const v=2000*local[p+1]/model.height,u=2000*sign*local[p]/model.width;
        const blend=finish?blendRate*smooth((1.15-v)/.4):smooth((.80-v)/.35);
        for(let k=0;k<3;k++)skin[p+k]=origin[p+k]+blend*(skin[p+k]-origin[p+k]);
        if(finish)continue;
        const band=smooth((v-.12)/.45)*smooth((1.5-v)/.68)*smooth((1.25-Math.abs(u))/.45);
        const core=smooth(weights[i]/.03),w=bandWeight.get(p);
        const drift=model.height*.1*factor*w*(rejected?core:.65+.35*core)*smooth((sign*base[p]-.002)/.025)*band/mm;
        const shift=model.width*.07*Math.min(.8,factor)*w*(rejected?core:.1+.9*core)*smooth((u-.09)/.75)*smooth((1.2-Math.abs(v))/.4)/mm;
        skin[p]+=cos*sign*shift+sin*tilt*drift;
        skin[p+1]+=up*drift;
        skin[p+2]+=cos*tilt*drift-sin*sign*shift;
      }
      for(let pass=0;pass<(finish?repeats:2);pass++){
        const start=skin.slice();
        for(const id of ids){
          const p=3*id;
          if(!canMove(p))continue;
          const near=neighbors.get(p);
          const rate=finish?bandWeight.get(p)*fairRate*smooth((sign*base[p]-.002)/.025)*smooth((2000*local[p+1]/model.height+1.2)/.55):.5;
          for(let k=0;k<3;k++){
            let sum=0;
            for(const q of near)sum+=start[q+k]-(finish?start[p+k]:origin[q+k]);
            skin[p+k]+=rate*(sum/near.length-(finish?0:start[p+k]-origin[p+k]));
          }
        }
      }
      if(finish)for(const id of ids){
        const p=3*id,u=sign*2000*local[p]/model.width,v=2000*local[p+1]/model.height;
        if(!canMove(p))continue;
        const w=.90*Math.max(smooth((v-.26)/.45),smooth((u-.44)/.4));
        const f=axis[0]*(skin[p]-origin[p])+axis[1]*(skin[p+1]-origin[p+1])+axis[2]*(skin[p+2]-origin[p+2]);
        for(let k=0;k<3;k++)skin[p+k]+=(origin[p+k]+axis[k]*f-skin[p+k])*w;
      }
      // With the sternum seated, tissue at the medial rim has to
      // slide inwards as it rises. Apply this slip just once.
      // Neither the neighbour nor the implant pose moves. The projected
      // solve below still has to pass every edge, area and volume check.
      if(ctx.medialShift && !rejected && !finish)for(const id of ids) {
        const p=3*id;
        if(!canMove(p))continue;
        const x=sign*base[p]*mm, v=2000*local[p+1]/model.height;
        const shift=ctx.medialShift*bandWeight.get(p)*Math.max(0,1-v*v)**3*
          smooth((46-x)/32.2)*smooth((x-2)/24);
        skin[p]-=sign*Math.min(Math.max(0,(x-2)*.5),shift)/mm;
        skin[p+2]+=shift/mm;
      }
      guard();
      update();
      if(finish&&!rejected)relaxContact(ctx,frame,mm,canMove,update);
      const pass=project(ctx,frame,axis,mm,canMove,update,finish);
      if(!pass)return;
      iterations.push(pass);
    }
    return {factor,iterations};
  }
  return Object.freeze({fit});
})();
