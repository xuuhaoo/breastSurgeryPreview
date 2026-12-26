// Run with playwright-core and Chrome. Write contact sheets outside the site.
const {chromium}=require('playwright-core');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {writeFileSync,mkdirSync}=require('node:fs');
const assert=require('node:assert/strict');
const {measureSurface,surfaceFailures}=require('../tools/surface-check.cjs');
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
    // The shallow support is now below the skin, so 625 cc fits this mesh.
    for (const single of [false,true]) {
      const initialPlan=await page.evaluate(single=>{
        state=structuredClone(initial);
        Object.assign(state.values,{bust:85,under:80});
        if (single) {
          state.coverageModes.left='total';
          for (const site of Object.keys(sites)) state.values['left_'+site+'_total']=200;
        }
        state.refs={left:'ERSF-700Q',right:'ERSF-700Q'};
        refresh();
        goToStep('implant');
        return {values:state.values,count:past.length};
      },single);
      const change=page.locator('#implantLimit .change-implant');
      await change.waitFor();
      assert.equal(await change.innerText(),(single?'右侧':'双侧')+'换为 625 cc 并透视');
      assert.equal(await page.evaluate(()=>past.length),initialPlan.count);
      await change.click();
      const edited=await page.evaluate(()=>({
        values:state.values,refs:state.refs,xray,count:past.length,
        blocked:['left','right'].map(side=>!!anatomy[side].implant.outOfBounds)
      }));
      assert.deepEqual(edited,{...initialPlan,refs:{left:single?'ERSF-700Q':'ERSF-625Q',right:'ERSF-625Q'},
        count:initialPlan.count+1,xray:true,blocked:[single,false]});
      await page.locator('#undo').click();
      assert.deepEqual(await page.evaluate(()=>state.refs),{left:'ERSF-700Q',right:'ERSF-700Q'});
      if (await page.evaluate(()=>xray)) await page.locator('#xray').click();
    }
    for(const row of cases){
      await page.evaluate(check,row);
      const result=await page.evaluate(measureSurface,{name:row[0]});
      console.log(JSON.stringify(result));
      if (out) writeFileSync(resolve(out,row[0]+'.png'),Buffer.from(await page.evaluate(sheet),'base64'));
      // A concave inframammary fold turns faster than the outer envelope.
      // These are graphical regression limits, not anatomical norms.
      const [bust,under]=row[1]==null ? [96.9,76.9] : row.slice(1,3);
      if (surfaceFailures(result).length ||
          result.measured[0]!==bust || result.measured[1]!==under) failures.push(result);
    }
  } finally {
    await browser.close();
  }
  assert.deepEqual(failures,[]);
})();
