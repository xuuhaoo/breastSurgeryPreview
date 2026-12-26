// Node + playwright-core + local Chrome. Keep full per-angle diagnostics and
// contact sheets in a scratch directory. Resume only matching mesh revisions.
const {chromium}=require('playwright-core');
const {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync}=require('node:fs');
const {resolve}=require('node:path');
const original=require('../docs/initial-restrictions.json');
const {pathToFileURL}=require('node:url');
const {rayCheck}=require('./volume-check.cjs');
const {measureSurface,surfaceFailures}=require('./surface-check.cjs');
const {measureShape,shapeFailures}=require('./shape-check.cjs');
const {contours,projectionFailures}=require('./contour-check.cjs');
const {meta,implantReview}=require('./model.cjs');

async function loadCase({code,wide,unilateral,custom}) {
  step='result';
  guideMode='off';
  showShapeGuides=false;
  state=custom??(wide?implantReview.widePlan(code):implantReview.plan(code));
  if (unilateral) state.refs={[unilateral]:code};
  const result=evaluate(state);
  const visible=Object.keys(state.refs).filter(side=>!result.anatomy[side].implant.outOfBounds);
  const {eligible,stamp,restStamp}=unilateral||custom ?
    {eligible:visible.length===Object.keys(state.refs).length,
      restStamp:implantReview.checksum(meta.indices)+
        implantReview.checksum(new Float32Array(result.buffer,12*meta.vertices),1e6)}
    : implantReview.snapshot(meta,code,result);
  refresh(result);
  await new Promise(requestAnimationFrame);
  if (!$('status').classList.contains('ready') || current.pending || !hasImplants) throw Error('Incomplete preview '+code);
  return {code,wide,eligible,stamp,restStamp,visible,visualStamp:implantReview.checksum(current.solid.geometry.attributes.position.array,1e6)};
}

// The same camera and equal scale for every product on a given phantom.
function triptych(wide) {
  const w=340,h=244;
  const grid=document.createElement('canvas'),ctx=grid.getContext('2d');
  grid.width=w*3; grid.height=h;
  ctx.fillStyle='#1e2836';ctx.fillRect(0,0,grid.width,h);
  if (wide) orbit.target.set(0,1.419,.139);
  else orbit.target.set(0,1.228,.106);
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(1);
  renderer.setSize(w,h,false);
  renderer.setScissorTest(false);
  renderer.setViewport(0,0,w,h);
  for (const [i,yaw] of [0,45,90].entries()) {
    viewAngle(yaw,wide ? .84 : .645);
    renderer.render(scene,camera);
    ctx.drawImage(canvas,w*i,0,w,h);
  }
  resize();
  return grid.toDataURL('image/webp',.91).split(',')[1];
}

async function run(dir,selection=[],verify,{unilateral,variations}={}) {
  if (dir) mkdirSync(dir,{recursive:true});
  else if (!verify) throw Error('请提供检查函数或输出目录');
  if (unilateral && (dir || !['left','right'].includes(unilateral)))
    throw Error('单侧检查不能写入双侧审核目录');
  if (variations && (dir || unilateral)) throw Error('分侧条件只能用于独立复测');
  const lookup=implantReview.order(meta.catalog);
  const codes=selection.length ? selection : lookup;
  if (codes.some(c=>!lookup.includes(c))) throw Error('Unknown implant code');
  const url=pathToFileURL(resolve(__dirname,'../index.html')).href;
  const queue=[...new Set(codes)];
  const total=queue.length;
  let completed=0;
  const started=Date.now();
  async function worker() {
    const page=await browser.newPage({viewport:{width:910,height:688}});
    try {
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);
      await page.waitForSelector('#status.ready');
      // Deliberately audit the raw solver even when a release has a lock.
      await page.evaluate(()=>{evaluate=createGeometryEditor(meta);settings.replaceChildren();});
      while (queue.length) {
        const code=queue.shift();
        const cases=variations?variations(code):unilateral?[{}]:[{}, {wide:true}];
        for (const {wide=false,custom,tag} of cases) {
          const state=await page.evaluate(loadCase,{code,wide,unilateral,custom});
          const path=dir && resolve(dir,code+(wide?'-wide':''));
          let report;
          if (path && existsSync(path+'.json') && existsSync(path+'.webp')) {
            const saved=JSON.parse(readFileSync(path+'.json'));
            if (saved.stamp===state.stamp && saved.surface?.visualStamp===state.visualStamp && saved.restStamp===state.restStamp && saved.revision===7)
              report=saved;
          }
          if (!report) {
            const params=wide ? {name:code,centerY:1419,centerZ:139} : {name:code};
            const surface=await page.evaluate(measureSurface,params);
            const shape=await page.evaluate(measureShape,{wide,unilateral});
            const projection=await page.evaluate(contours,{wide});
            if (projection.stamp!==state.visualStamp) throw Error('复测中显示网格改变 '+code);
            const gaps=[];
            for (const side of state.visible)
              gaps.push(await page.evaluate(rayCheck,{side}));
            const shots=path && await page.evaluate(triptych,wide);
            if (errors.length) throw Error(errors.join('\n'));
            const issues=[...surfaceFailures(surface),...shapeFailures(shape,{wide,unilateral,asymmetric:!!custom}),
              ...projectionFailures(projection,{wide})];
            report={...state,revision:7,surface,shape,projection,gaps,issues};
            if (gaps.some(x=>!x.covered)) report.issues.push('gap');
            if (path) {
              writeFileSync(path+'.webp',Buffer.from(shots,'base64'));
              writeFileSync(path+'.json.tmp',JSON.stringify(report));
              renameSync(path+'.json.tmp',path+'.json');
            }
          }
          if (verify) verify(code,wide,report,tag);
          else if (report.issues.length) console.log(code,wide?'wide':'default',report.issues.join(','));
          if (!variations && state.eligible && !original[code]) break;
        }
        completed++;
        if (completed%10===0 || completed===total)
          console.log(completed+'/'+total,((Date.now()-started)/1000).toFixed(1)+'s');
      }
    } finally {await page.close();}
  }
  const jobs=Math.min(queue.length,Number(process.env.JOBS)||3);
  if (!Number.isInteger(jobs) || jobs<1) throw Error('Invalid worker count');
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    await Promise.all(Array.from({length:jobs},worker));
  } finally {await browser.close();}
}
if (require.main===module) {
  const [dir,...codes]=process.argv.slice(2);
  if (!dir) throw Error('请指定核对的工作目录');
  run(dir,codes).catch(e=>{console.error(e);process.exitCode=1;});
}
module.exports={run};
