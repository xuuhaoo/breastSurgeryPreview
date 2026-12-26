// Exercise edits via the public controls. Check the subdivided, unshaded
// solid even when both decals are hidden. Never sample the pink pixels to
// infer a change to the underlying shape.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {openPage}=require('../tools/open-page.cjs');
const {chromium}=require('playwright-core');
const {implantReview}=require('../tools/model.cjs');
const {rayCheck}=require('../tools/volume-check.cjs');

async function sample() {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  if (!comparing || reference.pending || current.pending || !hasImplants) throw Error('对比网格未就绪');
  return [reference,current].map(view=>{
    const vertices=view.solid.geometry.attributes.position.array;
    const {center:[cx,cy]}=anatomy.left;
    let total=0,x=0,y=0;
    for (let i=0;i<vertices.length;i+=3) {
      const dx=(vertices[i]-cx)*1000,dy=(vertices[i+1]-cy)*1000;
      if (Math.abs(dx)>65 || Math.abs(dy)>55) continue;
      const w=Math.exp((1000*vertices[i+2]+.16*dx-150)/1.6);
      total+=w; x+=w*dx; y+=w*dy;
    }
    const marks=view.solid.material.uniforms.marks.value;
    return {x:x/total,y:y/total,stamp:implantReview.checksum(vertices,1e6),
      visible:marks.map(m=>m.w>0),nipple:marks[1].toArray().map(v=>1000*v),
      areola:marks[0].toArray().map(v=>1000*v)};
  });
}

async function run() {
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:1380,height:870}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await openPage(page);
    await page.waitForSelector('#status.ready');
    const initial=implantReview.plan('ERSD-300Q');
    initial.markers={left:'both',right:'both'};
    async function upload(state) {
      const buffer=Buffer.from(JSON.stringify({version:'body-v4',state}));
      await page.setInputFiles('#file',{name:'sample.json',mimeType:'application/json',buffer});
      await page.waitForFunction(()=>step==='result' && comparing && !current.pending);
    }
    await upload(initial);
    await page.click('#workflow [data-key=before]');
    await page.click('.preop-groups [data-key=landmarks]');
    await page.click('#settings .segments [data-key=left]');
    await page.click('#compare');
    const read=()=>page.evaluate(sample);
    const original=await read();
    const number=page.getByLabel('乳头向外数值',{exact:true});
    const x=Number(await number.inputValue());
    await number.fill(String(x+8));
    await number.press('Enter');
    const changed=await read();
    for (const [i,row] of changed.entries()) {
      const advance=row.x-original[i].x;
      const marker=row.nipple[0]-original[i].nipple[0];
      assert.ok(advance>4 && advance<10 && marker>3 && marker<11,[i,advance,marker].join(' / '));
      assert.ok(Math.abs(advance-marker)<3,'标记与弧顶脱离');
      assert.deepEqual(row.nipple.slice(0,3),row.areola.slice(0,3));
    }
    assert.equal(await page.evaluate(()=>state.values.right_nippleX),undefined);
    await page.click('#undo');
    assert.deepEqual(await read(),original);
    await page.click('#redo');
    assert.deepEqual(await read(),changed);
    const slider=page.getByLabel('乳晕中心向上',{exact:true});
    for (let i=0;i<6;i++) await slider.press('ArrowRight');
    const eccentric=await read();
    for(const [i,row] of eccentric.entries()) {
      assert.ok(row.y>changed[i].y+.5,'乳晕位置未带动弧顶');
      const separation=row.areola[1]-row.nipple[1];
      assert.ok(separation>4 && separation<8,'乳晕偏移 '+separation);
    }
    assert.ok((await page.evaluate(rayCheck,{side:'left'})).covered);
    await page.getByRole('button',{name:'全部隐藏',exact:true}).click();
    const hidden=await read();
    for (const [i,row] of hidden.entries()) {
      assert.deepEqual(row.visible,[false,false,true,true]);
      assert.equal(row.stamp,eccentric[i].stamp);
    }
    await page.click('#plans');
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#save')]);
    const saved=JSON.parse(readFileSync(await download.path(),'utf8'));
    assert.equal(saved.state.values.left_nippleX,x+8);
    assert.equal(saved.state.values.left_areolaY,6);
    await page.getByRole('button',{name:'恢复自动定位'}).click();
    await page.getByRole('button',{name:'同时显示',exact:true}).click();
    assert.deepEqual(await read(),original);
    await upload(saved.state);
    assert.deepEqual((await read()).map(r=>r.stamp),hidden.map(r=>r.stamp));
    assert.deepEqual(errors,[]);
    console.log('乳头和乳晕的弧顶随动、键盘、遮罩显隐、包覆、撤销和方案往返通过');
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
