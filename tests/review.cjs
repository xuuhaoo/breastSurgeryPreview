// Exercise real file:// pages in temporary browser storage only.
// Local test approvals are never imported into the release fixtures.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {openPage,acceptDisclaimer}=require('../tools/open-page.cjs');
const {chromium}=require('playwright-core');
const {confirmed,implantReview}=require('../tools/model.cjs');
const {merge}=require('../tools/lock-review.cjs');

async function download(page,selector) {
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
  return JSON.parse(readFileSync(await file.path(),'utf8'));
}
async function open(page,code) {
  await openPage(page,code?'?review='+encodeURIComponent(code):'index.html');
  await page.waitForSelector(code?'#reviewSku':'#status.ready');
}
async function measurements(page) {
  await open(page);
  const input=async (id,value)=>{
    await page.fill(id,value);
    await page.press(id,'Enter');
  };
  await input('#bust','88');
  assert.match(await page.innerText('#measured'),/补填下胸围/);
  await input('#under','90');
  assert.match(await page.innerText('#measured'),/上胸围应大于下胸围/);
  await input('#under','75');
  assert.equal(await page.innerText('#measured'),'');
  assert.equal(await page.locator('#chestWidth,#chestDepth,#settings [id*="shapeDetail"]').count(),0);
  assert.doesNotMatch(await page.innerText('#settings'),/下胸围截面尺寸|模型上胸围/);
  await page.click('.preop-groups [data-key=shape]');
  assert.doesNotMatch(await page.innerText('#settings'),/隐式曲面细化|局部形变已限幅/);
  // No hidden value may silently disappear on import/save. If an old
  // section conflicts with the tapes, release only those two dimensions.
  const old=implantReview.plan('ERSD-300Q');
  const keep={...old.values,bust:94,under:80,left_shapeDetail:0,right_shapeDetail:65};
  old.values={...keep,chestWidth:36,chestDepth:22};
  await page.setInputFiles('#file',{name:'legacy.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({version:'body-v4',state:old}))});
  await page.waitForSelector('#fitWarning .restore-torso');
  await page.click('#plans');
  const exported=await download(page,'#save');
  assert.deepEqual(exported.state.values,old.values);
  await page.click('#fitWarning .restore-torso');
  assert.deepEqual(await page.evaluate(()=>state.values),keep);
  assert.deepEqual(await page.evaluate(()=>state.refs),old.refs);
  assert.equal(await page.locator('.restore-torso').count(),0);
  await page.click('#undo');
  assert.deepEqual(await page.evaluate(()=>state.values),old.values);
  await page.click('#step-before');
  await page.click('#measured .restore-torso');
  assert.deepEqual(await page.evaluate(()=>state.values),keep);
  assert.equal(await page.innerText('#measured'),'');
  console.log('围度输入提示、简化后的界面和旧方案自动拟合通过');
}
async function editor(page) {
  await open(page);
  const menu=page.locator('#tissuePanel > summary');
  const noReview=async()=>{
    assert.equal(await page.locator('#settings a:is([href*="?review="],[href*="review/index.html"],[href*="recheck.html"])').count(),0);
  };
  await page.click('#workflow [data-key=implant]');
  await noReview();
  await page.evaluate(()=>{
    state.refs={left:'ERSD-300Q',right:'ERSD-300Q'};
    refresh();
    goToStep('result');
  });
  const left=page.locator('#left_pocketWidth');
  await noReview();
  assert.ok(await menu.isVisible() && !await left.isVisible());
  await menu.press('Enter');
  assert.ok(await left.isVisible());
  assert.equal(await left.getAttribute('placeholder'),'自动 115');
  const baseline=await page.evaluate(()=>anatomy.left.mechanics.target);
  const input=async(selector,text)=>{
    const field=page.locator(selector);
    await field.fill(text);
    await field.press('Tab');
  };
  await input('#left_pocketWidth','102.5');
  assert.equal(await page.evaluate(()=>state.values.left_pocketWidth),102.5);
  assert.ok(await page.evaluate(x=>anatomy.left.mechanics.target<x,baseline));
  const before=await page.evaluate(()=>past.length);
  for (const text of ['20','223','115.25']) {
    await input('#left_pocketWidth',text);
    assert.equal(await left.getAttribute('aria-invalid'),'true');
    assert.ok(await page.locator('#left_pocketWidth-error').isVisible());
    assert.equal(await page.evaluate(()=>past.length),before);
    assert.equal(await page.evaluate(()=>state.values.left_pocketWidth),102.5);
  }
  await input('#left_pocketWidth','102.5');
  await input('#left_pocketHeight','117.5');
  const tension='#effects input[aria-label="皮肤预张力数值"]';
  await input(tension,'84');
  assert.equal(await page.evaluate(()=>state.values.left_skinTension),84);
  await page.click('#undo');
  assert.equal(await page.locator(tension).inputValue(),'50');
  await page.click('#redo');
  assert.equal(await page.locator(tension).inputValue(),'84');
  await page.click('#effects [data-key="right"]');
  assert.ok(await page.locator('#right_pocketWidth').isVisible());
  assert.equal(await page.locator('#right_pocketWidth').inputValue(),'');
  assert.equal(await page.locator(tension).inputValue(),'50');
  await input('#right_pocketHeight','151.2');
  await page.click('#plans');
  const plan=await download(page,'#save');
  assert.equal(plan.state.values.left_pocketWidth,102.5);
  assert.equal(plan.state.values.left_pocketHeight,117.5);
  assert.equal(plan.state.values.left_skinTension,84);
  assert.equal(plan.state.values.right_pocketHeight,151.2);
  await page.click('#reset');
  const upload=payload=>page.setInputFiles('#file',{name:'plan.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(payload))});
  await page.evaluate(()=>{
    const solve=evaluate;
    window.solutionCount=0;
    evaluate=plan=>{window.solutionCount++;return solve(plan);};
  });
  await upload(plan);
  await page.waitForSelector('#left_pocketHeight',{state:'attached'});
  assert.ok(!await left.isVisible());
  await menu.click();
  await page.waitForSelector('#left_pocketHeight');
  assert.deepEqual(await page.evaluate(()=>state),plan.state);
  assert.equal(await page.evaluate(()=>window.solutionCount),1,'导入方案重复计算');
  assert.match(await page.locator('#mechanicsReport').textContent(),/扩散半径/);
  assert.match(await page.locator('#mechanicsReport').textContent(),/外缘斜向变化 · 70°\+\d+(?:\.\d+)? mm/);
  await page.evaluate(()=>{
    $('compare').click();
    $('compare').click();
  });
  assert.equal(await page.evaluate(()=>window.solutionCount),1,'分屏重复计算');
  await input('#left_pocketWidth','');
  assert.equal(await page.evaluate(()=>anatomy.left.mechanics.width),115);
  await page.click('#effects h3 button');
  assert.equal(await page.locator(tension).inputValue(),'50');
  assert.equal(await page.evaluate(()=>state.values.right_pocketHeight),151.2);
  assert.equal(await page.locator('#left_pocketHeight').inputValue(),'');
  const legacy={version:'body-v4',state:{values:{body_000:-1,body_001:1.4},
    tissue:{},refs:{left:'ERSD-300Q',right:'ERSD-300Q'}}};
  await upload(legacy);
  await page.waitForFunction(()=>state.values.right_pocketHeight===undefined);
  assert.equal(await page.evaluate(()=>anatomy.left.mechanics.target),baseline);
  assert.equal(await page.locator(tension).inputValue(),'50');
  assert.equal(await left.inputValue(),'');
  const invalid=structuredClone(plan);
  invalid.state.values.right_pocketHeight=999;
  await upload(invalid);
  await page.waitForFunction(()=>document.getElementById('message').textContent.includes('无法打开方案'));
  assert.equal(await page.evaluate(()=>state.values.right_pocketHeight),undefined);
  // A live edit must use exactly one *new* field. Changing only spread
  // must not alter the pressure target or the opposite side.
  const distribution=()=>page.evaluate(()=>{
    const {mechanics:m}=anatomy.left;
    const position=current.geometry.attributes.position.array;
    const stamp=side=>implantReview.checksum(meta.patches[side][0].flatMap(id=>
      [...position.subarray(3*id,3*id+3)]),1e6);
    return {heat:m.diffusion.heat,rx2:m.diffusion.rx2,target:m.target,
      left:stamp('left'),right:stamp('right'),count:window.solutionCount};
  });
  const initial=await distribution();
  await page.click('#workflow [data-key=before]');
  await page.click('#preopTissue > summary');
  await page.click('#preopTissue [data-key=left]');
  const spread='#settings input[aria-label="形变分散程度数值"]';
  await input(spread,'90');
  const changed=await distribution();
  assert.equal(changed.count,initial.count+1);
  assert.ok(changed.rx2>initial.rx2 && changed.heat>initial.heat);
  assert.equal(changed.target,initial.target);
  assert.equal(changed.right,initial.right);
  assert.notEqual(changed.left,initial.left);
  await page.click('#undo');
  assert.deepEqual(await distribution(),{...initial,count:initial.count+2});
  await page.click('#redo');
  assert.deepEqual(await distribution(),{...changed,count:initial.count+3});
  await page.click('#settings [data-key=fatty]');
  assert.equal(await page.locator(spread).inputValue(),'65');
  const preset=await distribution();
  assert.equal(preset.count,initial.count+4);
  assert.equal(preset.right,initial.right);
  assert.notEqual(preset.target,initial.target);
  await page.click('#workflow [data-key=result]');
  assert.equal((await distribution()).count,preset.count);
  const typed=structuredClone(legacy);
  typed.state.tissue={left:'glandular',right:'fatty'};
  typed.state.values.right_spread=0;
  await upload(typed);
  await page.waitForFunction(()=>state.tissue.left==='glandular');
  assert.deepEqual(await page.evaluate(()=>[state.values.left_spread,state.values.right_spread]),[35,0]);
  const imported=await distribution();
  assert.equal(imported.count,preset.count+1);
  assert.ok(imported.heat<initial.heat && imported.target>initial.target);
  await page.click('#workflow [data-key=before]');
  await page.click('#preopTissue > summary');
  await page.click('#preopTissue [data-key=left]');
  assert.equal(await page.locator(spread).inputValue(),'35');
  await page.click('#preopTissue [data-key=right]');
  assert.equal(await page.locator(spread).inputValue(),'0');
  await page.click('#workflow [data-key=result]');
  await page.setViewportSize({width:390,height:844});
  assert.ok(!await left.isVisible());
  await menu.click();
  assert.ok(await left.isVisible());
  assert.ok(await page.evaluate(()=>settings.scrollWidth<=settings.clientWidth+1));
  await menu.click();
  assert.ok(!await left.isVisible());
  console.log('分侧输入校验、撤销重做、方案往返和窄屏通过');
}

// Check both halves of the live THREE implant and the SVG cut against the
// same analytic shell. A change in a clearance helper alone cannot pass.
async function checkShell(page) {
  const errors=await page.evaluate(()=>{
    const {unit,layer}=implantView;
    let meshError=0,cutError=0,outer=0,top=0;
    for (const mesh of layer.children) {
      const g=anatomy[mesh.name].implant;
      const p=mesh.geometry.attributes.position;
      if (!mesh.visible || mesh.userData.model!==g) throw Error('透视网格没有更新');
      outer=Math.max(outer,g.curve.outer);
      top=Math.max(top,g.curve.top);
      for (let i=0;i<p.count;i++) {
        const v=unit.getY(i),line=implantSection(g,v),r=Math.hypot(unit.getX(i),unit.getZ(i))||1;
        const x=g.width*.5*line.width*unit.getX(i)/r,y=v*g.height/2;
        const z=unit.getZ(i)/r;
        const profile=z>0 ? .09+.91*line.front*z**(2*g.exponent) : .09*(1+line.rear*z);
        const expected=g.projection*profile-implantBend(g,x,y);
        meshError=Math.max(meshError,Math.abs(x-p.getX(i)*mesh.scale.x*1000),
          Math.abs(y-p.getY(i)*mesh.scale.y*1000),Math.abs(expected-p.getZ(i)*mesh.scale.z*1000));
      }
    }
    const cut=document.querySelector('#projectionProfile svg polygon').points;
    const g=anatomy[inspectionSide].implant;
    if (cut.length!==162) throw Error('假体剖面不完整');
    for (let i=0;i<=80;i++) {
      const v=Math.cos(i*Math.PI/80),line=implantSection(g,v),y=g.height*v/2;
      const bend=implantBend(g,0,y);
      const a=cut.getItem(i),b=cut.getItem(161-i);
      cutError=Math.max(cutError,Math.abs(a.y+y),Math.abs(b.y+y),
        Math.abs(a.x+bend-g.projection*(.09+.91*line.front)),
        Math.abs(b.x+bend-g.projection*.09*(1-line.rear)));
    }
    return {meshError,cutError,outer,top};
  });
  assert.ok(errors.outer>0 && errors.top>0 && errors.meshError<.0001 && errors.cutError<.0001,
    JSON.stringify(errors));
}

async function review(page) {
  await page.setViewportSize({width:1350,height:910});
  const first=implantReview.first[0];
  // Simulate a returning browser with a decision from the previous review.
  // Use the disposable test context. Old data must never force a lock.
  await page.evaluate(async code=>{
    for (const protocol of ['curve-20-v1','curve-20-v2']) {
      const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('BreastEnhance-'+protocol,1);
        request.onupgradeneeded=()=>request.result.createObjectStore('decisions',{keyPath:'code'});
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
      });
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('decisions','readwrite');
        tx.objectStore('decisions').put({code,protocol,decision:'approved',stamp:'old'});
        tx.oncomplete=resolve;
        tx.onabort=()=>reject(tx.error);
      });
      db.close();
    }
  },first);
  await open(page,first);
  const choose=code=>page.selectOption('#reviewSku',code);
  const alert=()=>page.locator('#reviewAlert').innerText();
  const read=()=>page.inputValue('#reviewSku');
  assert.equal(await page.locator('#reviewSku option').count(),508);
  const count=Object.keys(confirmed).length;
  if (count) assert.match(await page.innerText('#reviewCount'),new RegExp(count+' 已锁定'));
  else assert.doesNotMatch(await page.innerText('#reviewCount'),/已锁定/);
  for (const code of new Set([...implantReview.first,...Object.keys(confirmed)])) {
    await choose(code);
    const locked=!!confirmed[code];
    assert.equal((await alert()).includes('本款已锁定'),locked,code);
    assert.match(await alert(),/已通过体积、包覆及 648 个视角/);
    assert.doesNotMatch(await alert(),/输出已变化|版本不同|重新自动审核/);
    assert.equal(await page.isDisabled('#nextStep'),locked);
    assert.equal(await page.isHidden('#previousStep'),locked);
    assert.ok(await page.isVisible('#projectionProfile'));
    await page.waitForFunction(()=>!current.pending);
    const visual=await page.evaluate(code=>{
      const positions=current.solid.geometry.attributes.position.array;
      return [implantAudit[code].visualStamp,implantReview.checksum(positions,1e6)];
    },code);
    if (visual[0]) assert.equal(visual[0],visual[1],code);
  }
  await page.click('#xray');
  await page.click('#compare');
  assert.equal(await page.getAttribute('#xray','aria-checked'),'true');
  assert.ok(await page.isVisible('#divider'));
  await page.click('#compare');
  const shown=()=>page.evaluate(()=>implantView.layer.children.filter(x=>x.visible).map(x=>x.name));
  await choose('354-1708');
  assert.match(await alert(),/已通过体积、包覆/);
  assert.deepEqual(await shown(),['left','right']);
  assert.ok(await page.isEnabled('#nextStep'));
  await checkShell(page);
  await page.click('#wideCase');
  assert.deepEqual(await shown(),['left','right']);
  await choose('350-8001BC');
  assert.deepEqual(await shown(),['left','right']);
  await checkShell(page);
  await choose(first);
  assert.ok(await page.isDisabled('#unseen'));
  await choose('354-8007');
  const original=await read();
  assert.ok(await page.isEnabled('#nextStep'));
  assert.ok(await page.isVisible('#wideCase'));
  await page.click('#wideCase');
  assert.match(await alert(),/宽体型/);
  assert.ok(await page.isDisabled('#nextStep'));
  assert.ok(await page.isVisible('#projectionProfile'));
  await page.reload();
  await acceptDisclaimer(page);
  await page.waitForSelector('#wideCase');
  assert.equal(await read(),original);
  assert.match(await alert(),/宽体型/);
  await page.click('#wideCase');
  await choose('ERSM-105Q');
  await page.fill('#reviewNote','核对笔记');
  await page.click('#nextSku');
  await page.click('#backSku');
  assert.equal(await page.inputValue('#reviewNote'),'核对笔记');
  await page.click('#previousStep');
  await page.waitForFunction(()=>document.getElementById('reviewCount').textContent.includes('1 待调整'));
  await page.reload();
  await acceptDisclaimer(page);
  await page.waitForSelector('#reviewSku');
  assert.equal(await read(),'ERSM-105Q');
  assert.equal(await page.inputValue('#reviewNote'),'核对笔记');
  await choose('ERSM-125Q');
  await page.click('#unseen');
  assert.equal(await read(),'ERSM-105Q');
  await choose('ERSM-125Q');
  await page.click('#nextStep');
  await page.waitForFunction(()=>document.getElementById('previousStep').textContent.includes('解除本地锁定'));
  await page.reload();
  await acceptDisclaimer(page);
  await page.waitForSelector('#reviewSku');
  assert.match(await alert(),/本款已锁定/);
  const exported=await download(page,'#exportReview');
  assert.equal(exported.protocol,implantReview.protocol);
  assert.ok(exported.records.every(x=>!x.vertices && !x.anatomy && !x.values));
  assert.equal(exported.records.find(x=>x.code==='ERSM-105Q').note,'核对笔记');
  const next=merge(exported);
  assert.equal(Object.keys(next).length,Object.keys(confirmed).length+1);
  assert.ok(next['ERSM-125Q']);
  assert.ok(!next['ERSM-105Q']);
  page.once('dialog',d=>d.accept());
  await page.click('#previousStep');
  await page.waitForFunction(()=>!document.getElementById('nextStep').disabled);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>settings.scrollWidth<=settings.clientWidth+1));
  console.log('旧锁定隔离、六款重测、分侧透视和本地审核记录通过');
}

async function atlas(page) {
  await openPage(page,'review/index.html');
  const rows=page.locator('article');
  await page.waitForSelector('.scene img');
  assert.equal(await rows.count(),8);
  assert.match(await page.innerText('#total'),/508/);
  assert.match(await page.innerText('#summary'),/0 款双侧受限，0 款单侧受限/);
  await page.click('#moreFilters');
  await page.click('#mobileAngles [data-view="90"]');
  assert.equal(await page.getAttribute('#list','data-view'),'90');
  await page.fill('#search','SHPX-790');
  // Open a later row directly, without first loading its contact sheet.
  const imageLoaded=()=>page.waitForFunction(()=>{
    const img=document.querySelector('.scene img');
    return img?.complete && img.naturalHeight===2928;
  });
  await imageLoaded();
  await page.click('article .wide');
  await imageLoaded();
  await page.click('article .wide');
  await page.click('#clearFilters');
  assert.equal(await page.locator('[data-key=restricted]').count(),0);
  await page.fill('#search','354-1708');
  assert.match(await page.innerText('article[data-code="354-1708"]'),/默认体型复核通过/);
  await page.click('article details summary');
  assert.match(await page.innerText('article details'),/胸骨中线相对术前最大偏移/);
  await page.locator('article .wide').first().click();
  assert.match(await rows.first().innerText(),/宽体型测试/);
  await page.click('#clearFilters');
  await page.selectOption('#shape','round');
  await page.selectOption('#base','115');
  await page.selectOption('#sort','projection');
  await page.fill('#search','motiva');
  assert.equal(await rows.count(),4);
  assert.deepEqual(await rows.evaluateAll(list=>list.map(x=>x.dataset.code)),
    ['ERSM-245Q','ERSD-300Q','ERSF-355Q','ERSC-440Q']);
  for (let i=0;i<4;i++) await page.locator('.pick').nth(i).click();
  await page.click('#clearFilters');
  await page.click('#compare');
  assert.equal(await rows.count(),4);
  const data=await download(page,'#download');
  assert.equal(data.records.length,4);
  await page.click('#clearPicked');
  await page.click('#next');
  assert.match(await page.innerText('#total'),/第 9/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1320,height:860});
  const ok=await page.evaluate(async()=>{
    const ids=new Set(Object.values(implantAudit).flatMap(x=>[x,x.wide].filter(Boolean).map(a=>Math.floor(a.tile/12))));
    for (const id of ids) {
      const img=new Image();
      img.src='../docs/previews/'+id+'.webp';
      await img.decode();
      if (img.naturalWidth!==1020 || img.naturalHeight!==2928) return false;
    }
    return true;
  });
  assert.ok(ok);
  console.log('全目录图片解码、筛选、同底宽对比、分页和导出通过');
}

async function report(page) {
  await openPage(page,'review/recheck.html');
  const rows=page.locator('.entry');
  assert.equal(await rows.count(),68);
  const exportFile=async()=>{
    const [file]=await Promise.all([page.waitForEvent('download'),page.click('#download')]);
    return readFileSync(await file.path(),'utf8');
  };
  assert.equal(await exportFile(),readFileSync(resolve(__dirname,'../docs/recheck.csv'),'utf8'));
  assert.equal(await page.locator('.grade.passed').count(),68);
  await page.click('[data-filter=footprint]');
  assert.equal(await rows.count(),4);
  assert.equal((await exportFile()).trim().split(/\r?\n/).length,5);
  await page.click('[data-filter=rim]');
  assert.equal(await rows.count(),1);
  assert.equal((await exportFile()).trim().split(/\r?\n/).length,2);
  await page.locator('[id="354-1708"] summary').click();
  await page.waitForSelector('.evidence');
  assert.match(await page.innerText('.evidence'),/右侧外下缘额外 2 mm/);
  assert.match(await page.innerText('.evidence'),/左侧 · 通过/);
  assert.match(await page.innerText('.evidence'),/右侧 · 通过/);
  assert.match(await page.innerText('.evidence'),/沿体表扩展.*最大位移/);
  assert.match(await page.innerText('.evidence'),/1\.87 mm 未发现冲突，1\.88 mm 已出现冲突/);
  await page.click('[data-filter=recovered]');
  assert.equal(await rows.count(),63);
  await page.fill('#search','ersm-475q');
  assert.equal(await rows.count(),1);
  await rows.first().locator('summary').click();
  await page.waitForSelector('.comparison');
  assert.match(await rows.first().innerText(),/最小采样间隙/);
  await page.evaluate(()=>Promise.all([...document.images].map(img=>img.decode())));
  await page.fill('#search','000000');
  assert.ok(await page.isDisabled('#download'));
  await page.click('#clear');
  await page.selectOption('#sort','width');
  const widths=await rows.evaluateAll(items=>items.map(x=>Number(x.querySelector('summary span:nth-child(2)').childNodes[1].textContent.split(' × ')[0])));
  assert.deepEqual(widths,[...widths].sort((a,b)=>a-b));
  await openPage(page,'review/recheck.html#354-8007');
  await page.waitForSelector('[id="354-8007"][open] .evidence');
  assert.match(await page.getAttribute('.evidence a','href'),/review=354-8007$/);
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:880});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.getElementById('records').scrollWidth<=document.getElementById('records').clientWidth+1),width+'px');
  }
  await page.evaluate(async()=>{
    for (let i=0;i<6;i++) {
      const image=new Image();
      image.src='../docs/before/'+i+'.webp';
      await image.decode();
      if (image.naturalWidth!==1020 || image.naturalHeight!==2928) throw Error('原始三视图缺失');
    }
  });
  console.log('68 款逐侧复核、原因分组、历史对比图、直达链接、CSV 和手机布局通过');
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:1360,height:930}});
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.message);});
    await measurements(page);
    await editor(page);
    await review(page);
    await atlas(page);
    await report(page);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})();
