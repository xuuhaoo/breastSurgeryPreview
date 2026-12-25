// Run with playwright-core and Chrome. Write contact sheets outside the site.
const {chromium}=require('playwright-core');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {writeFileSync,mkdirSync}=require('node:fs');
const assert=require('node:assert/strict');
const out=process.argv[2];
const cases=[
  ['base',100,80,'原形'],
  ['drop',100,80,'水滴','334-1203'],
  ['round',100,80,'圆润','ERSD-300Q'],
  ['shallow',85,80,'锥形','ERSC-440Q'],
  ['full',85,80,'原形','ERSF-500Q'],
  ['default',null,null,'原形','ERSF-500Q'],
  ['wide',90,70,'原形','ERSF-500Q'],
  ['large',120,90,'水滴','ERSC-440Q'],
  ['mixed',100,80,'圆润','ERSF-500Q','334-1203'],
  ['pca',90,70,'水滴','ERSD-300Q']
];

async function check([name,bust,under,preset,left,right=left]) {
  // Use the editor's actual preset and rendering path, including gravity,
  // contact, subdivision, lighting and shadow passes.
  state=structuredClone(initial);
  if (bust!=null) Object.assign(state.values,{bust,under});
  if (name==='pca') state.values.left_shapeDetail=state.values.right_shapeDetail=0;
  state.refs=left ? {left,right} : {};
  step='before'; preop='shape'; side='both'; showShapeGuides=false;
  panel();
  settings.querySelector('[data-key="'+preset+'"]').click();
  goToStep(left?'result':'before');
  if (comparing) $('compare').click();
  await new Promise(requestAnimationFrame);
  if (!$('status').classList.contains('ready') || current.pending) throw Error('Incomplete preview');
  if (left && (!hasImplants || anatomy.left.implant.outOfBounds || anatomy.right.implant.outOfBounds))
    throw Error('Incomplete implant preview: '+name);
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
      const u=p[3*id]*1000, v=p[3*id+1]*1000-1230, w=p[3*id+2]*1000-120;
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
      const part=signed>0 ? 'outer' : Math.abs(p[3*a+1]-anatomy.left.under)<.02 ? 'fold' : 'hollow';
      count++;
      if (turn>peaks[part].turn) peaks[part]={turn,yaw,pitch,at:[0,1,2].map(k=>Math.round(1000*p[3*a+k]))};
    }
  }
  return {name,count,views,peaks,dihedral:Math.acos(minDot)*180/Math.PI,faces:tri.length/3,measured:girths[0]};
}

function sheet() {
  // Capture the live WebGL canvas immediately after each draw. No smoothing
  // or image reconstruction in the test. Angles are in degrees.
  const w=440,h=320;
  const grid=document.createElement('canvas'), ctx=grid.getContext('2d');
  grid.width=w*5; grid.height=h*3;
  ctx.fillStyle='#1e2836';ctx.fillRect(0,0,grid.width,grid.height);
  ctx.font='14px sans-serif'; ctx.fillStyle='#e7efff';
  orbit.target.set(0,1.23,.115);
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(1);
  renderer.setSize(w,h,false);
  renderer.setScissorTest(false);
  renderer.setViewport(0,0,w,h);
  for(const [j,pitch] of [24,0,-30].entries()) for(const [i,yaw] of [-90,-45,0,45,90].entries()){
    viewAngle(yaw,.73,Math.tan(pitch*Math.PI/180));
    renderer.render(scene,camera);
    ctx.drawImage(canvas,w*i,h*j);
    ctx.fillText(yaw+'° / '+pitch+'°',w*i+9,h*j+21);
  }
  resize();
  return grid.toDataURL('image/png').split(',')[1];
}

(async()=>{
  if (out) mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  const failures=[];
  try {
    const page=await browser.newPage({viewport:{width:1120,height:780}});
    page.on('pageerror',error=>failures.push(error.message));
    await page.goto(pathToFileURL(resolve(__dirname,'../index.html')).href);
    await page.waitForSelector('#status.ready');
    // Exercise the same-series fallback with and without a one-sided
    // coverage conflict. Trials must leave measurements and history alone.
    for (const single of [false,true]) {
      const initialPlan=await page.evaluate(single=>{
        state=structuredClone(initial);
        Object.assign(state.values,{bust:85,under:80});
        if (single) {
          state.coverageModes.left='total';
          for (const site of Object.keys(sites)) state.values['left_'+site+'_total']=200;
        }
        state.refs={left:'ERSF-625Q',right:'ERSF-625Q'};
        refresh();
        goToStep('implant');
        return {values:state.values,count:past.length};
      },single);
      const change=page.locator('#implantLimit .change-implant');
      await change.waitFor();
      assert.equal(await change.innerText(),(single?'右侧':'双侧')+'换为 550 cc 并透视');
      assert.equal(await page.evaluate(()=>past.length),initialPlan.count);
      await change.click();
      const edited=await page.evaluate(()=>({
        values:state.values,refs:state.refs,xray,count:past.length,
        blocked:['left','right'].map(side=>!!anatomy[side].implant.outOfBounds)
      }));
      assert.deepEqual(edited,{...initialPlan,refs:{left:single?'ERSF-625Q':'ERSF-550Q',right:'ERSF-550Q'},
        count:initialPlan.count+1,xray:true,blocked:[single,false]});
      await page.locator('#undo').click();
      assert.deepEqual(await page.evaluate(()=>state.refs),{left:'ERSF-625Q',right:'ERSF-625Q'});
      if (await page.evaluate(()=>xray)) await page.locator('#xray').click();
    }
    for(const row of cases){
      const result=await page.evaluate(check,row);
      console.log(JSON.stringify(result));
      if (out) writeFileSync(resolve(out,row[0]+'.png'),Buffer.from(await page.evaluate(sheet),'base64'));
      // A concave inframammary fold turns faster than the outer envelope.
      // These are graphical regression limits, not anatomical norms.
      const {outer,hollow,fold}=result.peaks;
      const [bust,under]=row[1]==null ? [96.9,76.9] : row.slice(1,3);
      if (result.count<10000 || result.faces<=659040 || result.dihedral>20 ||
          outer.turn>15 || hollow.turn>20 || fold.turn>30 ||
          result.measured[0]!==bust || result.measured[1]!==under) failures.push(result);
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(failures,[]);
})();
