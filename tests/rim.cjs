// Exercise the same import, contact, subdivision and occlusion paths as
// the editor. No saved personal plans or screenshots are test inputs.
const assert=require('node:assert/strict');
const {openPage}=require('../tools/open-page.cjs');
const {chromium}=require('playwright-core');
const {meta,implantReview}=require('../tools/model.cjs');
const {rimPlan}=require('./conditions.cjs');
const {measureSurface,surfaceFailures}=require('../tools/surface-check.cjs');
const {measureShape,shapeFailures}=require('../tools/shape-check.cjs');
const {rayCheck}=require('../tools/volume-check.cjs');

// Equal diameter and neighbouring sizes that formerly exhausted the
// ordinary clearance budget. Include both brands and both outlines.
const near=['ERSM-525Q','ERSD-625Q','ERSF-775Q','350-6001BC','350-7004BC',
  '354-6001','354-4700','324-5600','SMPX645C','TMPX645C','SMPX-645','SMHX-700',
  'SHPX-790','TMPX-645','334-1503','334-1459','334-1509'];
const ordinary=['ERSC-590Q','ERSC-650Q','ERSC-725Q','THPX570C','SHPX-560',
  'SHPX-595','SHPX-650','THPX-545','THPX-570','350-1254BC','334-1501',
  '354-1507','334-1259','334-1309','334-1359'];

// A flat top next to a tight corner can have a perfectly ordinary
// *average* crown radius. Sweep local supporting lines instead. The
// following are two low perspectives in millimetres, before lighting.
function checkRim() {
  const {position,shade}=current.solid.geometry.attributes;
  const p=position.array,fold=tapePaths[1].points[0][1]*1000,rad=Math.PI/180;
  const stats=[];
  for (const {sign,implant:g,mechanics:m} of Object.values(anatomy)) {
    const points=[];
    let darkest=1,samples=0;
    for (let i=0;i<p.length;i+=3) {
      const x=1000*p[i],y=1000*p[i+1],z=1000*p[i+2];
      if (sign*x<0) continue;
      if (sign*x>20 && sign*x<145 && Math.abs(y-fold)<45 && z>65) {
        darkest=Math.min(darkest,shade.array[i/3]);
        samples++;
      }
      if (Math.abs(y-g.y*1000)<.65*g.height && z>g.z*1000-4 &&
          sign*(x-g.x*1000)<.8*g.width) points.push(x,y-1244,z);
    }
    const radii=[];
    for (const [yaw,pitch,eye,cz] of [[2.3,-71,924,151],[8,-85,760,135]]) {
      const c=Math.cos(yaw*rad),s=Math.sin(yaw*rad);
      const up=Math.cos(pitch*rad),tilt=Math.sin(pitch*rad);
      const screen=[];
      for (let k=0;k<points.length;k+=3) {
        const x=points[k],y=points[k+1],z=points[k+2]-cz;
        const h=s*x+c*z,scale=eye/(eye-up*h-tilt*y);
        screen.push(sign*(c*x-s*z)*scale,(up*y-tilt*h)*scale);
      }
      const support=[];
      for (let angle=0;angle<=90;angle+=5) {
        const a=Math.sin(angle*rad),b=Math.cos(angle*rad);
        let d=-Infinity;
        for (let i=0;i<screen.length;i+=2) d=Math.max(d,a*screen[i]+b*screen[i+1]);
        support.push(d);
      }
      const t=Math.cos(20*rad);
      for (let i=4;i<support.length-4;i++)
        radii.push((support[i-4]+support[i+4]-2*t*support[i])/(2-2*t));
    }
    stats.push({width:g.width,contact:!!m.contactFit,error:m.error,visible:!g.outOfBounds,
      darkest,samples,min:Math.min(...radii),max:Math.max(...radii)});
  }
  return {stats,fold,girths};
}

async function run() {
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  const codes=process.argv.includes('--all') ? implantReview.order(meta.catalog) : [...near,...ordinary];
  const cases=codes.map(code=>[code,150]);
  for (const width of [150.1,149.9,148,145,140]) cases.push(['ERSF-775Q',width]);
  const errors=[],flanks=new Map();
  try {
    const page=await browser.newPage({viewport:{width:1473,height:754}});
    page.on('pageerror',e=>errors.push(e.message));
    await openPage(page);
    await page.waitForSelector('#status.ready');
    for (const [index,[code,width]] of cases.entries()) {
      const tag=code+' 基底 '+width+' mm';
      const state=rimPlan(code,width);
      if (code==='ERSF-775Q') {
        const data=JSON.stringify({version:'body-v4',state});
        await page.setInputFiles('#file',{name:'rim.json',mimeType:'application/json',buffer:Buffer.from(data)});
        await page.waitForFunction(({code,base})=>step==='result' && state.refs.left===code &&
          state.values.left_baseWidth===base && !current.pending,{code,base:width/10});
        const value=await page.locator('#mechanicsReport dt',{hasText:'外缘斜向变化 · 70°'})
          .locator('+ dd').textContent();
        assert.match(value,/^\+\d+(?:\.\d)? mm$/,tag);
        flanks.set(width,parseFloat(value));
      } else await page.evaluate(async next=>{
        state=next;
        step='result';
        refresh();
        await new Promise(requestAnimationFrame);
        if (current.pending || !hasImplants) throw Error('显示网格未完成');
      },state);
      const {stats,fold,girths}=await page.evaluate(checkRim);
      assert.deepEqual(girths[0],[109,89],tag);
      assert.equal(girths[1][1],89,tag);
      for (const [i,side] of ['left','right'].entries()) {
        const row=stats[i],id=tag+' '+side+' '+JSON.stringify(row);
        assert.ok(row.visible && Math.abs(row.error)<.1,id);
        if (near.includes(code)) assert.ok(row.contact,id);
        if (code==='ERSF-775Q') assert.ok(row.min>.25*row.width && row.max<1.15*row.width,id);
        // A stale unfaired shadow leaves an isolated dark stripe. Also
        // fail if the shadow attribute is missing, non-finite or disabled.
        assert.ok(row.samples>100 && row.darkest>.65 && row.darkest<.99,id);
        assert.ok((await page.evaluate(rayCheck,{side})).covered,id);
      }
      const model=await page.evaluate(measureShape,{});
      assert.deepEqual(shapeFailures(model),[],tag+' 弧顶与中线 '+JSON.stringify(model));
      const surface=await page.evaluate(measureSurface,{name:tag,centerY:fold+72,centerZ:120});
      assert.deepEqual(surfaceFailures(surface),[],tag+' 外缘 '+JSON.stringify(surface.peaks));
      if ((index+1)%50===0) console.log('基底复测 '+(index+1)+'/'+cases.length);
    }
    assert.ok(Math.abs(flanks.get(150.1)-flanks.get(149.9))<=.2,'等宽前后外缘跳变');
    for (const [a,b] of [[150,148],[148,145],[145,140]]) {
      assert.ok(flanks.get(b)>flanks.get(a),'外缘未随底宽差增加 '+JSON.stringify([...flanks]));
    }
    assert.deepEqual(errors,[]);
    console.log(cases.length+' 组基底宽度与形态通过，逐侧检查包覆、折痕阴影和 648 个方向');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
