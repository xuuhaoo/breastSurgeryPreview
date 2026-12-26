// Reproduce the reported bottom and oblique silhouettes after loading.
// Optional PNG is rendered directly in the application with the same camera.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {readFileSync,writeFileSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const {meta,evaluate,implantReview:r}=require('../tools/model.cjs');
const {measureShape,shapeFailures}=require('../tools/shape-check.cjs');
const {measureSurface,surfaceFailures}=require('../tools/surface-check.cjs');
const {contours,projectionFailures}=require('../tools/contour-check.cjs');
const {rayCheck}=require('../tools/volume-check.cjs');
const {condition}=require('./conditions.cjs');

const products=['354-1708','354-8007','ERSM-400Q','ERSC-725Q','ERSD-300Q','ERSF-625Q'];
const plans=products.map(code=>({code,plan:r.plan(code)}));
for (const side of ['left','right']) {
  const code=products[0],plan=r.plan(code);
  plan.refs={[side]:code};
  plans.push({code,plan,side});
}
// Test both assignments of the observed ridges and the neighbouring
// profiles that flattened when contact relaxation was increased uniformly.
const shoulders=[
  'ERSC-725Q','324-4600','354-4600','354-5009','SHPX-650','SHPX-700','SHPX-755','SHPX-790',
  'TMPX-545','TMPX545C','334-1302','334-1455','334-1456','334-1459','334-1505',
  '334-1506','334-1507','334-1509','334-1601','334-1607',
  '350-8004BC','SMHX-775','354-4800'
];
for (const [kind,codes] of Object.entries({
  tissue:['354-1708','354-8007','ERSM-525Q','ERSF-775Q','ERSC-650Q','THPX-570','334-1451',...shoulders],
  pocket:['354-5007','354-5001'],tension:['SHPX535C'],
  spread:['ERSM-525Q','ERSC-475Q','THPX-545','334-1309']
})) for (const code of codes) for (const reverse of [false,true]) {
  const {plan,sides}=condition(code,kind,reverse);
  plans.push({code,plan,kind,tag:kind+' '+sides.join(' / ')});
}

async function select(plan) {
  state=plan;
  step='result';
  guideMode='off';
  showShapeGuides=false;
  refresh();
  await new Promise(requestAnimationFrame);
  if (!$('status').classList.contains('ready') || !hasImplants || current.pending)
    throw Error('植入网格未就绪');
  return Object.entries(anatomy).filter(([,q])=>q.implant&&!q.implant.outOfBounds).map(([side])=>side);
}

function verify(report,id) {
  assert.deepEqual(projectionFailures(report,{fixture:true}),[],id);
}

function capture() {
  const w=424,h=320,dpr=1.5;
  orbit.target.set(0,1.225,.137);
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(1);
  renderer.setSize(w*dpr,h*dpr,false);
  renderer.setScissorTest(false);
  renderer.setViewport(0,0,w*dpr,h*dpr);
  const row=document.createElement('canvas'),ctx=row.getContext('2d');
  row.width=(3*w+12)*dpr;
  row.height=h*dpr;
  for (const [i,[yaw,pitch]] of [[0,-85],[0,0],[-42,-20]].entries()) {
    viewAngle(yaw,.625,Math.tan(pitch*Math.PI/180));
    renderer.render(scene,camera);
    const x=i*(w+6)*dpr;
    ctx.fillStyle='#1e2b3a';ctx.fillRect(x,0,w*dpr,h*dpr);
    ctx.drawImage(canvas,x,0);
  }
  resize();
  return row.toDataURL();
}

async function sheet(rows) {
  const w=424,h=320,left=195,head=106,step=326,dpr=1.5;
  const grid=document.createElement('canvas'),ctx=grid.getContext('2d');
  grid.width=(left+3*w+28)*dpr;
  grid.height=(head+step*rows.length+10)*dpr;
  ctx.scale(dpr,dpr);
  ctx.fillStyle='#101720';ctx.fillRect(0,0,grid.width,grid.height);
  function text(label,x,y,size,color='#f2f6fa',weight=500) {
    ctx.fillStyle=color;
    ctx.font=weight+' '+size+'px system-ui, sans-serif';
    ctx.fillText(label,x,y);
  }
  text('受载轮廓复查',20,44,26,'#f2f6fa',650);
  text('默认曲线  ·  覆盖 20 mm  ·  双侧同款  ·  统一机位与缩放',left+24,43,18,'#acbdcf');
  for (const [k,title] of ['仰视 85°','正面','斜视 42°  ·  仰角 20°'].entries())
    text(title,left+k*(w+6),89,19);
  for (const [j,{code,src,lift}] of rows.entries()) {
    const [,cc,width,,projection]=meta.catalog.flatMap(g=>g.sizes).find(s=>s[0]===code);
    const y=head+j*step,img=new Image();
    img.src=src;
    await img.decode();
    ctx.drawImage(img,left,y,img.width/dpr,img.height/dpr);
    text(code,20,y+102,23,'#6fe0d1',650);
    text(cc+' cc',20,y+136,20);
    text('底宽 '+width+' mm',20,y+173,17,'#bfcedc');
    text('凸度 '+projection+' mm',20,y+201,17,'#bfcedc');
    text('中线位移 ≤ '+(Math.ceil(lift*100)/100).toFixed(2)+' mm',20,y+237,15,'#9eafbf');
  }
  return grid.toDataURL('image/png').split(',')[1];
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:1456,height:930}});
    const errors=[],images=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(pathToFileURL(resolve(__dirname,'../index.html')).href);
    await page.waitForSelector('#status.ready');
    for (const {plan,code,side,kind,tag} of plans) {
      const id=code+' '+(tag||side||'双侧');
      const expected=evaluate(plan);
      const raw=new Float32Array(expected.buffer,0,meta.vertices*3);
      const visible=await page.evaluate(select,plan);
      assert.deepEqual(visible,Object.keys(plan.refs),id+' 透视不完整');
      const report=await page.evaluate(contours,{});
      verify(report,id);
      assert.equal(report.cage,r.checksum(raw,1e6),id+' 显示的输入网格与求解器不一致');
      const options={unilateral:side,asymmetric:!!kind};
      const shape=await page.evaluate(measureShape,options);
      assert.deepEqual(shapeFailures(shape,options),[],id+' 受载轮廓');
      if (kind==='tissue' && (code==='ERSC-650Q' || shoulders.includes(code))) {
        if (plan.values.right_tissueThickness===8 && ['334-1509','SHPX-790'].includes(code)) {
          // A visible corner on the thin side used to measure 13.99°
          // and 13.56° even though both met the general 15° limit.
          const peak=Math.max(...report.oblique.map(view=>view.max));
          assert.ok(peak<11.5,id+' 薄覆盖外侧尖折 '+peak+'°');
        }
        // The thin side previously had a contact ridge at 215° / 60°
        // or 60° / -40°, outside the bottom and oblique views above.
        const surface=await page.evaluate(measureSurface,{name:id});
        assert.deepEqual(surfaceFailures(surface),[],id+' 外上缘 '+JSON.stringify(surface.peaks));
      }
      for (const s of visible) assert.ok((await page.evaluate(rayCheck,{side:s})).covered,id+' 包覆');
      if (process.argv[2] && images.length<4) images.push({code,src:await page.evaluate(capture),lift:shape.lift});
      if (code===products[0]) {
        const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
        assert.match(file.suggestedFilename(),/-preview\.obj$/);
        const lines=readFileSync(await file.path(),'utf8').split('\n').filter(row=>row.startsWith('v '));
        const exported=Float32Array.from(lines.flatMap(row=>row.slice(2).split(' ').map(Number)));
        assert.deepEqual(exported,raw,id+' 导出时重复形变');
      }
    }
    if (process.argv[2]) writeFileSync(resolve(process.argv[2]),Buffer.from(await page.evaluate(sheet,images),'base64'));
    assert.deepEqual(errors,[]);
    console.log(plans.length+' 组植入的 13 个指定视角、胸骨截面、弧顶和包覆通过，双侧与单侧 OBJ 一致');
  } finally {await browser.close();}
})();
