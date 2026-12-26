// Reproduce the reported views through WebGL, with and without an implant
// selected. Request an optional labelled image with a path as argument.
const {chromium}=require('playwright-core');
const {resolve}=require('node:path');
const {readFileSync,writeFileSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const {contours}=require('../tools/contour-check.cjs');
const {meta,evaluate,implantReview:r}=require('../tools/model.cjs');
const cases=[{}, {bust:100,under:80}, {bust:96.9,under:76.9}];

function verify(report,tag) {
  assert.equal(report.medial.length,6);
  assert.equal(report.oblique.length,10);
  for (const {pitch,sign,peak,at,profile:p} of report.medial) {
    const id=tag+' 仰视 '+pitch+'° '+(sign<0?'左':'右');
    assert.ok(p.every(Number.isFinite) && peak>34 && at>83 && at<115,id+' 中线或弧顶异常');
    // Normalize by the prominence in this view. A short-lived second
    // crest or a flat shelf can escape a simple maximum-angle test.
    assert.ok(p[75]-p[50]>.16*peak,id+' 内侧平台');
    for (let i=30;i<=70;i+=10) assert.ok(p[i+10]-p[i]>.035*peak,id+' 内侧斜率消失');
    for (let i=20;i<at-4;i++) assert.ok(p[i+4]>=p[i]-.1,id+' 内侧双峰');
  }
  for (const {yaw,pitch,max,where,count} of report.oblique) {
    const marked=Math.abs(yaw)===42 && pitch===-20;
    const id=tag+' 斜视 '+yaw+'° / '+pitch+'°';
    assert.ok(count>=30 && Number.isFinite(max) && max>0,id+' 轮廓采样缺失');
    assert.ok(max<(marked?8:10),id+' 折角 '+max.toFixed(2)+'°，第 '+where+' 行');
  }
}

async function setCase({dims,paired}) {
  state=structuredClone(initial);
  Object.assign(state.values,dims);
  state.markers={left:'none',right:'none'};
  if (paired) state.refs={left:'ERSF-625Q',right:'ERSF-625Q'};
  step='before';guideMode='off';showShapeGuides=false;
  refresh();
  panel();
  await new Promise(requestAnimationFrame);
  if (!$('status').classList.contains('ready') || hasImplants!==paired) throw Error('术前预览未加载');
}

async function sheet() {
  const grid=document.createElement('canvas'),ctx=grid.getContext('2d');
  const w=460,h=365,gap=6,head=106,label=176;
  const dpr=1.35;
  grid.width=(label+3*(w+gap)+12)*dpr;
  grid.height=(head+3*(h+gap)+16)*dpr;
  ctx.scale(dpr,dpr);
  ctx.fillStyle='#101720';
  ctx.fillRect(0,0,grid.width,grid.height);
  function text(value,x,y,size,color='#e7f0f8',bold=false) {
    ctx.fillStyle=color;
    ctx.font=(bold?'600 ':'400 ')+size+'px system-ui, sans-serif';
    ctx.fillText(value,x,y);
  }
  text('术前轮廓复查',20,44,27,'#edf6fc',true);
  text('同一相机距离与缩放比例 · 单位 cm',label+158,43,17,'#a6bace');
  const views=[[0,-85,'仰视 85°'],[42,-20,'斜视 42° · 仰角 20°'],[0,0,'正面']];
  for (const [i,[,,title]] of views.entries()) text(title,label+i*(w+gap)+4,91,19);
  for (const [j,name] of ['修正前','修正后','手填围度'].entries()) {
    state=structuredClone(initial);
    if (j===2) Object.assign(state.values,{bust:100,under:80});
    state.markers={left:'none',right:'none'};
    const result=evaluate(state);
    if (!j) result.buffer=result.material.slice().buffer;
    refresh(result);
    await new Promise(requestAnimationFrame);
    const y=head+j*(h+gap);
    text(name,20,y+155,22,j?'#6cdecb':'#f2ba7f',true);
    text(j===2?'100 / 80':'96.9 / 76.9',20,y+190,18);
    text(j===2?'手动拟合':'默认曲线',20,y+221,16,'#a6bace');
    orbit.target.set(0,1.225,.137);
    camera.aspect=w/h;camera.updateProjectionMatrix();
    renderer.setPixelRatio(1);
    renderer.setSize(w*dpr,h*dpr,false);
    renderer.setScissorTest(false);
    renderer.setViewport(0,0,w*dpr,h*dpr);
    for (const [i,[yaw,pitch]] of views.entries()) {
      viewAngle(yaw,.625,Math.tan(pitch*Math.PI/180));
      renderer.render(scene,camera);
      const x=label+i*(w+gap);
      ctx.fillStyle='#212e3e';ctx.fillRect(x,y,w,h);
      ctx.drawImage(canvas,x,y,w,h);
    }
    resize();
  }
  return grid.toDataURL('image/png').split(',')[1];
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:1456,height:930}});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(pathToFileURL(resolve(__dirname,'../index.html')).href);
    await page.waitForSelector('#status.ready');
    assert.doesNotMatch(await page.locator('body').innerText(),/胸部为几何示意|不能预测术后效果/);
    for (const dims of cases) {
      const label=dims.bust?dims.bust+'/'+dims.under:'默认曲线';
      const result=evaluate({values:{body_000:-1,body_001:1.4,...dims}});
      const expected=new Float32Array(result.buffer);
      await page.evaluate(setCase,{dims,paired:false});
      const bare=await page.evaluate(contours,{paired:false});
      verify(bare,label);
      assert.equal(bare.cage,r.checksum(expected,1e6));
      await page.evaluate(setCase,{dims,paired:true});
      const pair=await page.evaluate(contours,{paired:true});
      assert.deepEqual(pair,bare,label+' 配对后术前视图发生变化');
      const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
      assert.match(file.suggestedFilename(),/-base\.obj$/);
      const vertices=readFileSync(await file.path(),'utf8').split('\n').filter(x=>x.startsWith('v '));
      assert.equal(vertices.length,meta.vertices);
      const exported=Float32Array.from(vertices.flatMap(x=>x.slice(2).split(' ').map(Number)));
      assert.deepEqual(exported,expected,label+' 导出坐标');
      console.log(label+' 术前 13 个视角、选择假体后的术前对照和 OBJ 一致');
    }
    if (process.argv[2]) writeFileSync(resolve(process.argv[2]),Buffer.from(await page.evaluate(sheet),'base64'));
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})();
