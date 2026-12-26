// Only synthetic selections in a fresh local browser context. Never follow
// external links or load external images when exercising the catalog.
const assert = require('node:assert/strict');
const {openPage} = require('../tools/open-page.cjs');
const {chromium} = require('playwright-core');
const {meta} = require('../tools/model.cjs');
const snapshot = page => page.evaluate(()=>JSON.stringify([state,side,step,past,future]));
const cards = '.catalog-sizes', thumbs = '.catalog-thumb';

async function load(page) {
  await openPage(page);
  await page.waitForSelector('#status.ready',{state:'attached'});
  await page.click('#workflow [data-key=implant]');
  assert.equal(await page.locator(cards).count(),2);
}

async function verifyCatalog(page) {
  const plan = await snapshot(page);
  await page.locator(cards).first().click();
  assert.equal(await page.locator('#chartSelection button').count(),0);
  assert.equal(await page.locator('#chartFamily option').count(),11);
  assert.equal(await page.locator('#chartFamily optgroup').count(),2);

  const seen = new Set();
  let index=0, pairs=0;
  // One Motiva matrix, seven separate round Mentor families and three CPG
  // height bands. Verify all profile columns in catalog order independently.
  for (const [id,count] of [4,3,3,3,2,2,3,2,3,3,3].entries()) {
    const groups = meta.catalog.slice(index,index+count);
    index+=count;
    await page.selectOption('#chartFamily',String(id));
    const {brand,registration,shape,name} = groups[0];
    const note = await page.textContent('#chartSource');
    const actual = await page.locator('#chartView table').evaluate(t=>({
      profiles:[...t.querySelectorAll('.chart-profile')].map(el=>el.textContent),
      widths:[...t.tBodies[0].rows].map(tr=>Number(tr.cells[0].textContent)),
      entries:[...t.querySelectorAll('.chart-entry')].map(entry=>{
        const link=entry.firstChild, td=entry.parentNode;
        return {col:td.cellIndex-1, width:Number(td.parentNode.cells[0].textContent),
          code:link.textContent, values:[...entry.querySelectorAll('span')].map(el=>Number(el.textContent)),
          url:link.href, title:link.title};
      }),
      pairs:t.querySelectorAll('.chart-entry + .chart-entry').length
    }));
    pairs+=actual.pairs;
    const widths = new Set(groups.flatMap(g=>g.sizes.map(row=>row[2])));
    assert.deepEqual(actual.widths,[...widths].sort((a,b)=>a-b));
    assert.ok(note.includes(registration));
    assert.equal(actual.profiles.length,count);
    for (const [col,group] of groups.entries()) {
      const profile = group.name.split(' · ').at(-1).replace('水滴形 ','');
      assert.ok(actual.profiles[col].includes(profile),group.name);
      assert.equal(group.registration,registration);
      assert.equal(group.shape,shape);
      const entries = actual.entries.filter(e=>e.col===col);
      assert.equal(entries.length,group.sizes.length);
      for (const [code,cc,w,h,p,key,di] of group.sizes) {
        const entry = entries.find(e=>e.code===code);
        assert.ok(entry && !seen.has(code),code);
        seen.add(code);
        assert.equal(entry.width,w,code);
        assert.deepEqual(entry.values,shape==='anatomic'?[h,p,cc]:[p,cc],code);
        assert.equal(entry.url,'https://udi.nmpa.gov.cn/showDetailCX.html?deviceRecordKey='+encodeURIComponent(key));
        assert.ok(entry.title.includes(di));
      }
    }
    if (brand==='Motiva') {
      assert.deepEqual(actual.profiles,['MINI','DEMI','FULL','CORSÉ']);
      assert.deepEqual(groups.map(g=>g.sizes.length),[20,20,20,17]);
      assert.match(note,/Q Inside/);
      assert.equal(await page.getAttribute('#chartOfficial','href'),'https://motiva.health/app/implant-matrix/motiva/ergonomix/');
      const svg = await page.locator('.chart-profile img').evaluateAll(async imgs=>{
        await Promise.all(imgs.map(i=>i.decode()));
        return imgs.map(i=>i.src.split('/').at(-1));
      });
      assert.deepEqual(svg,['size-mini.svg','size-demi.svg','size-full.svg','size-corse.svg']);
    }
    if (actual.entries.some(e=>e.code==='334-1357')) assert.match(note,/334-1357.*119 mm.*120 mm/);
    if (actual.entries.some(e=>e.code==='354-2759')) assert.match(note,/354-2759.*126 mm.*125 mm/);
    await page.click('#chartPhoto');
    const image = await page.locator('#chartView img').evaluate(async i=>{await i.decode();return i.src.split('/').at(-1)});
    const expected = brand==='Motiva'?'ergonomix.png':shape==='anatomic'?'serial_one_product_2.png':
      name.includes('微绒面')?'serial_two_product_1.png':'serial_three_product.png';
    assert.equal(image,expected);
    assert.equal(new URL(await page.getAttribute('#chartOfficial','href')).host,
      brand==='Motiva'?'motiva.health':'mentor.jjmc.com.cn');
    await page.click('#chartMatrix');
  }
  assert.equal(seen.size,508);
  assert.equal(pairs,5);
  await page.keyboard.press('Escape');
  assert.ok(await page.locator(cards).first().evaluate(button=>document.activeElement===button));
  await page.locator(thumbs).last().click();
  assert.ok(await page.isVisible('#chartView img'));
  await page.click('#chartPlus');
  assert.equal(await page.textContent('#chartReset'),'120%');
  await page.mouse.click(2,2);
  assert.ok(await page.isHidden('#implantChart'));
  assert.equal(await snapshot(page),plan);
}

async function visibleSelection(page,code) {
  const selected = page.locator('.chart-selected a',{hasText:code});
  const visible = await selected.evaluate(a=>{
    const box=a.getBoundingClientRect(), frame=document.getElementById('chartView').getBoundingClientRect();
    const corner=document.querySelector('#chartView thead th').getBoundingClientRect();
    return box.left>=corner.right-1 && box.top>=corner.bottom-1 && box.right<=frame.right+1 && box.bottom<=frame.bottom+1;
  });
  assert.ok(visible,code+' should be in view beyond the sticky column and header');
}

async function verifySides(page) {
  for (const [side,code] of [['left','ERSF-775Q'],['right','334-1203']]) {
    await page.click('#settings .segments [data-key='+side+']');
    const search = page.locator('#settings input[type=search]');
    await search.fill(code);
    await search.press('Enter');
    assert.equal(await page.evaluate(side=>state.refs[side],side),code);
    await page.locator(cards).nth(side==='left'?0:1).click();
    assert.equal(await page.locator('#chartSelection button').count(),1);
    await visibleSelection(page,code);
    await page.click('#chartClose');
  }
  await page.click('#settings .segments [data-key=both]');
  const plan = await snapshot(page);
  await page.locator(cards).first().click();
  assert.equal(await page.locator('#chartSelection button').count(),2);
  await page.keyboard.press('Control+z');
  await visibleSelection(page,'ERSF-775Q');
  await page.click('#chartSelection button:last-child');
  await visibleSelection(page,'334-1203');
  await page.click('#chartPhoto');
  assert.match(await page.getAttribute('#chartView img','src'),/serial_one_product_2/);
  await page.keyboard.press('Escape');
  assert.equal(await snapshot(page),plan);
}

async function verifyMobile(page) {
  await page.evaluate(()=>edit(()=>{state.refs={left:'ERSD-300Q',right:'ERSC-440Q'};}));
  await page.locator(cards).first().tap();
  assert.equal(await page.locator('.chart-selected').count(),2);
  for (const [width,height] of [[320,568],[390,844],[568,320],[667,375],[768,1024]]) {
    await page.setViewportSize({width,height});
    await page.tap('#chartSelection button:last-child');
    await visibleSelection(page,'ERSC-440Q');
    await page.tap('#chartPlus');
    await visibleSelection(page,'ERSC-440Q');
    await page.tap('#chartMinus');
    if (Math.min(width,height)===320) {
      await page.evaluate(()=>{for(let n=0;n<5;n++) document.getElementById('chartPlus').click()});
      assert.equal(await page.textContent('#chartReset'),'200%');
      await visibleSelection(page,'ERSC-440Q');
      await page.tap('#chartReset');
    }
    await page.tap('#chartSelection button:first-child');
    await visibleSelection(page,'ERSD-300Q');
    assert.ok(await page.locator('#implantChart').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await page.tap('#chartClose');
  await page.locator(thumbs).first().tap();
  assert.ok(await page.isVisible('#chartView img'));
  await page.tap('#chartClose');
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const errors=[];
    for (const mobile of [false,true]) {
      const page=await browser.newPage({isMobile:mobile,hasTouch:mobile,
        viewport:mobile?{width:390,height:844}:{width:1280,height:850}});
      page.setDefaultTimeout(12000);
      page.on('pageerror',error=>errors.push(error.message));
      page.on('requestfailed',request=>errors.push(request.url()));
      page.on('request',request=>{if (/^https?:/.test(request.url())) errors.push(request.url());});
      await load(page);
      if (mobile) await verifyMobile(page);
      else { await verifyCatalog(page); await verifySides(page); }
      await page.close();
    }
    assert.deepEqual(errors,[]);
    console.log('两品牌 508 款规格、11 组尺寸表、官网图、双侧定位、移动端缩放和只读预览通过');
  } finally { await browser.close(); }
})();
