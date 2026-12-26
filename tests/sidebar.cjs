// Exercise the editor with synthetic measurements in disposable browser
// contexts. Optional first argument is an output directory for sidebar shots.
const assert=require('node:assert/strict');
const {mkdirSync,readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {openPage}=require('../tools/open-page.cjs');
const {chromium}=require('playwright-core');
const out=process.argv[2];
if (out) mkdirSync(out,{recursive:true});

async function snapshot(page,label) {
  if (out) await page.locator('aside').screenshot({path:resolve(out,label+'.png')});
}

async function checkLayout(page) {
  const issues=await page.evaluate(()=>{
    const panel=document.querySelector('aside'), box=panel.getBoundingClientRect();
    const failures=[];
    const check=(ok,msg)=>{if(!ok) failures.push(msg);};
    check(document.documentElement.scrollWidth<=innerWidth+1,'page width');
    check(document.documentElement.scrollHeight<=innerHeight+1,'page height');
    check(box.width>0 && box.height>0 && box.right<=innerWidth+1 && box.bottom<=innerHeight+1,'panel bounds');
    for (const el of [panel,settings,$('workflow'),$('stepActions')]) {
      check(el.scrollWidth<=el.clientWidth+1,(el.id||el.tagName)+' width');
    }
    for (const el of panel.querySelectorAll('input,select,button,summary')) {
      const rect=el.getBoundingClientRect();
      if (!rect.height) continue;
      const name=el.id||el.getAttribute('aria-label')||el.innerText;
      check(rect.left>=box.left-1 && rect.right<=box.right+1,name+' overflow');
      check(rect.width>=24 && rect.height>=24,name+' too small');
    }
    return failures;
  });
  assert.deepEqual(issues,[],JSON.stringify(page.viewportSize())+' '+issues.join(', '));
}

async function inView(page,selector) {
  const visible=await page.locator(selector).evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height-2);
    return r.height>0 && el.contains(hit);
  });
  assert.ok(visible,selector+' should be visible without scrolling');
}

const focus=page=>page.evaluate(()=>document.activeElement.id || document.activeElement.dataset.key);
const history=page=>page.evaluate(()=>past.length);
const refs=page=>page.evaluate(()=>state.refs);
async function lookup(page,code) {
  await page.fill('#modelSearch',code);
  await page.press('#modelSearch','Enter');
  assert.equal(await page.inputValue('#implantModel'),code);
}
async function desktop(page) {
  await checkLayout(page);
  const [panel,stage]=await Promise.all(['aside','#stage'].map(selector=>page.locator(selector).boundingBox()));
  assert.ok(panel.width>=400 && panel.width<=480 && stage.width>panel.width);
  assert.equal(await page.locator('[aria-current=step]').getAttribute('data-key'),'before');
  assert.ok(await page.isHidden('#savePngBtn'));
  assert.ok(await page.isHidden('#preopTissue .segments'));
  await snapshot(page,'desktop-initial');
  await page.click('.body-presets [data-key=平均]');
  assert.deepEqual(await page.evaluate(()=>[state.values.body_000,state.values.body_001]),[0,0]);
  assert.equal(await focus(page),'平均');
  await page.click('#undo');
  await page.fill('#bust','88');
  await page.press('#bust','Enter');
  assert.equal(await focus(page),'under');
  await page.fill('#under','75');
  await page.press('#under','Tab');
  assert.deepEqual(await page.evaluate(()=>[state.values.bust,state.values.under]),[88,75]);
  assert.match(await page.textContent('#preopCup'),/13\.0 cm/);
  await inView(page,'#preopTissue > summary');
  await snapshot(page,'desktop-measured');
  const edits=await history(page);
  await page.click('#patientMeasures [data-key=width]');
  await page.click('#measureHints');
  assert.ok(await page.isVisible('#left_baseWidth'));
  assert.equal(await page.getAttribute('#measureHints','aria-checked'),'false');
  assert.equal(await page.evaluate(()=>guideLabels.length),0);
  await page.click('#measureHints');
  await page.click('#patientMeasures [data-key=tape]');
  assert.equal(await page.inputValue('#bust'),'88');
  await page.click('#patientMeasures [data-key=surface]');
  assert.ok(await page.isVisible('#right_nImf'));
  await page.click('#patientMeasures [data-key=tape]');
  await page.click('.preop-groups [data-key=shape]');
  assert.equal(await page.locator('.body-presets,[data-shape=body_000]').count(),0);
  assert.equal(await page.getByText('局部放大',{exact:true}).count(),0);
  await page.click('.preop-groups [data-key=landmarks]');
  assert.ok(await page.isVisible('#settings [data-key=nipple]'));
  await page.click('.preop-groups [data-key=measure]');
  await page.click('#parts [data-part=whole]');
  const whole='#settings [data-shape=body_000] input[type=number]';
  const chest='#settings [data-shape=body_001] input[type=number]';
  await page.fill(whole,'-0.6');
  await page.press(whole,'Tab');
  await page.fill(chest,'1.2');
  await page.press(chest,'Tab');
  await page.click('#parts [data-part=chest]');
  assert.equal(await page.inputValue('#bust'),'88');
  assert.equal(await page.inputValue('#under'),'75');
  await page.click('#parts [data-part=whole]');
  assert.equal(await page.inputValue(whole),'-0.6');
  assert.equal(await page.inputValue(chest),'1.2');
  await page.click('#undo');
  await page.click('#undo');
  await page.click('#parts [data-part=chest]');
  assert.equal(await history(page),edits);
  await page.press('#preopTissue > summary','Enter');
  await page.click('#preopTissue [data-key=left]');
  await page.click('#preopTissue [data-key=fatty]');
  assert.equal(await focus(page),'fatty');
  assert.deepEqual(await page.evaluate(()=>state.tissue),{left:'fatty'});
  await page.click('#undo');
  assert.ok(await page.isVisible('#preopTissue .segments'));
  await page.click('#preopTissue [data-key=both]');
  assert.equal(await history(page),edits);
  await page.click('#nextStep');
  assert.equal(await focus(page),'panelName');
  assert.equal(await page.evaluate(()=>settings.scrollTop),0);
  assert.equal(await page.locator('.catalog-sizes').count(),2);
  assert.ok(await page.isHidden('#savePngBtn'));
  await snapshot(page,'desktop-catalog');
  await page.fill('#modelSearch','invalid');
  await page.press('#modelSearch','Enter');
  assert.equal(await page.getAttribute('#modelSearch','aria-invalid'),'true');
  assert.equal(await history(page),edits);
  await page.click('#settings [data-key=Motiva]');
  const start=await refs(page);
  assert.ok(start.left && start.left===start.right);
  await lookup(page,'ERSD-300Q');
  assert.equal(await focus(page),'implantModel');
  assert.deepEqual(await refs(page),{left:'ERSD-300Q',right:'ERSD-300Q'});
  await page.press('#largerModel','Enter');
  assert.equal(await focus(page),'largerModel');
  assert.notEqual((await refs(page)).left,'ERSD-300Q');
  await page.press('#smallerModel','Enter');
  assert.equal(await page.inputValue('#implantModel'),'ERSD-300Q');
  await inView(page,'.dims');
  await checkLayout(page);
  await snapshot(page,'desktop-model');
  await page.click('#settings .segments [data-key=right]');
  await lookup(page,'334-1203');
  await page.click('#settings .segments [data-key=both]');
  const mixed={left:'ERSD-300Q',right:'334-1203'};
  assert.deepEqual(await refs(page),mixed);
  await snapshot(page,'desktop-mixed');
  await page.click('#settings .segments [data-key=right]');
  assert.equal(await page.inputValue('#implantModel'),mixed.right);
  await page.click('#clear');
  assert.deepEqual(await refs(page),{left:mixed.left});
  await page.click('#undo');
  assert.deepEqual(await refs(page),mixed);
  await page.click('#nextStep');
  await checkLayout(page);
  assert.equal(await page.locator('#girthChange th[scope=row]').count(),3);
  assert.equal(await page.locator('#girthChange tr').first().locator('td').first().textContent(),'88.0');
  assert.equal(await page.getAttribute('#compare','aria-pressed'),'true');
  assert.ok(await page.isHidden('#tissueFields'));
  assert.equal(await page.locator('aside .result-mode,aside [data-key=single],aside [data-key=compare]').count(),0);
  assert.equal(await page.locator('aside button:visible',{hasText:'修改假体'}).count(),1);
  assert.ok(await page.isHidden('#nextStep'));
  await page.focus('#previousStep');
  await page.keyboard.press('Tab');
  assert.equal(await focus(page),'savePngBtn');
  await page.click('#compare');
  assert.equal(await page.getAttribute('#compare','aria-pressed'),'false');
  assert.ok(await page.isHidden('#divider'));
  await page.click('#compare');
  assert.equal(await page.getAttribute('#compare','aria-pressed'),'true');
  assert.ok(await page.isVisible('#divider'));
  await page.click('#selection-right');
  assert.equal(await page.evaluate(()=>inspectionSide),'right');
  assert.match(await page.getAttribute('#projectionProfile svg','aria-label'),/右侧水滴形剖面，假体凸度 39 毫米/);
  assert.match(await page.textContent('#projectionProfile figcaption'),/水滴形剖面假体凸度术前体表预览体表估计支撑面/);
  assert.doesNotMatch(await page.innerText('#projectionProfile'),/左侧|右侧|mm/);
  assert.doesNotMatch(await page.innerText('#effects h3:first-child >> nth=0'),/按侧查看/);
  await inView(page,'#tissuePanel > summary');
  await inView(page,'#savePngBtn');
  assert.equal(await page.getAttribute('#savePngBtn','aria-haspopup'),'dialog');
  await snapshot(page,'desktop-result');
  await page.press('#tissuePanel > summary','Space');
  await page.click('#effects [data-key=left]');
  assert.ok(await page.isVisible('#left_pocketWidth'));
  await checkLayout(page);
  await page.focus('#left_pocketWidth');
  await inView(page,'#left_pocketWidth');
  await inView(page,'#effects [data-key=right]');
  assert.ok(await page.isHidden('#tissuePanel > summary span'));
  await snapshot(page,'desktop-tissue');
  // A locator click scrolls to a sticky button's original position before
  // dispatching events. Click the actual visible side selector instead.
  const switcher=await page.locator('#effects [data-key=right]').boundingBox();
  const scroll=await page.evaluate(()=>settings.scrollTop);
  await page.mouse.click(switcher.x+switcher.width/2,switcher.y+switcher.height/2);
  await inView(page,'#right_pocketWidth');
  assert.equal(await focus(page),'selection-right');
  assert.equal(await page.evaluate(()=>settings.scrollTop),scroll);
  assert.match(await page.getAttribute('#tissuePanel > summary','aria-label'),/右侧/);
  assert.ok(await page.isVisible('#tissueFields'));
  assert.equal(await page.locator('#mechanicsReport dt',{hasText:/^标称容量$|^假体底宽/}).count(),0);
  await page.press('#tissuePanel > summary','Enter');
  await page.click('#plans');
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('#save')]);
  const data=readFileSync(await download.path());
  const saved=JSON.parse(data);
  assert.deepEqual(saved.state,await page.evaluate(()=>state));
  await page.click('#reset');
  await page.click('#step-result');
  assert.equal(await page.locator('#tissuePanel').count(),0);
  assert.match(await page.textContent('#previousStep'),/选择假体/);
  await page.press('#previousStep','Enter');
  assert.equal(await focus(page),'panelName');
  assert.ok(await page.isVisible('#modelSearch'));
  await page.setInputFiles('#file',{name:'synthetic.json',mimeType:'application/json',buffer:data});
  await page.waitForSelector('#girthChange');
  assert.deepEqual(await page.evaluate(()=>state),saved.state);
  assert.ok(await page.isHidden('#tissueFields'));
  await page.click('#previousStep');
  assert.deepEqual(await refs(page),mixed);
  await page.click('#previousStep');
  assert.equal(await page.inputValue('#under'),'75');
}

async function narrow(page) {
  await checkLayout(page);
  await inView(page,'#under');
  await snapshot(page,'mobile-initial');
  await page.tap('#nextStep');
  await lookup(page,'ERSD-300Q');
  await snapshot(page,'mobile-model');
  await page.tap('#nextStep');
  await inView(page,'#girthChange');
  await inView(page,'#savePngBtn');
  assert.equal(await page.locator('.selection').getByText('ERSD-300Q').count(),1);
  assert.equal(await page.locator('#effects [data-key=left]').count(),1);
  assert.equal(await page.locator('#effects [data-key=right]').count(),1);
  assert.doesNotMatch(await page.innerText('#projectionProfile'),/左侧|右侧|mm/);
  await snapshot(page,'mobile-result');
  await page.tap('#xray');
  assert.equal(await page.getAttribute('#xray','aria-checked'),'true');
  assert.ok(await page.isHidden('#effectNote') && await page.isHidden('#beforeGirth'));
  assert.ok(await page.isVisible('#afterLabel'));
  await page.tap('#xray');
  const sizes=[[320,568],[360,740],[390,844],[568,320],[667,375],[768,1024],[1024,768]];
  for (const key of ['result','implant','before']) {
    await page.tap('#step-'+key);
    for (const [width,height] of sizes) {
      await page.setViewportSize({width,height});
      await checkLayout(page);
    }
  }
  await page.setViewportSize({width:390,height:844});
  await inView(page,'#parts [data-part=whole]');
  await page.setViewportSize({width:320,height:568});
  for (const key of ['shape','landmarks','coverage','measure']) {
    await page.tap('.preop-groups [data-key='+key+']');
    if (key==='coverage') await page.tap('#coverageDetails > summary');
    await checkLayout(page);
  }
  await page.tap('#step-result');
  await page.tap('#tissuePanel > summary');
  await page.tap('#effects [data-key=right]');
  await checkLayout(page);
  assert.ok(await page.isVisible('#right_pocketWidth'));
  assert.equal(await page.innerText('#tissuePanel > summary span'),'右侧');
  await page.setViewportSize({width:568,height:320});
  await page.tap('#previousStep');
  assert.equal(await focus(page),'panelName');
  await inView(page,'#panelName');
  await page.tap('#nextStep');
  assert.equal(await focus(page),'panelName');
  await inView(page,'#panelName');
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const errors=[];
    for (const mobile of [false,true]) {
      const page=await browser.newPage({isMobile:mobile,hasTouch:mobile,
        viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
      page.setDefaultTimeout(15000);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('requestfailed',request=>errors.push(request.url()));
      await page.route(/^https?:/,route=>route.abort());
      await openPage(page);
      await page.waitForSelector('#status.ready',{state:'attached'});
      if (mobile) await narrow(page);
      else await desktop(page);
      await page.close();
    }
    assert.deepEqual(errors,[]);
    console.log('侧栏布局、键盘焦点、分侧型号、折叠项、方案往返和窄屏通过');
  } finally { await browser.close(); }
})();
