// Chrome + playwright-core, isolated browser storage and synthetic plans only.
// Pass a directory to keep the actual downloaded PNGs for visual inspection.
const assert=require('node:assert/strict');
const {mkdirSync,readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {openPage}=require('../tools/open-page.cjs');
const {chromium}=require('playwright-core');
const out=process.argv[2];
if (out) mkdirSync(out,{recursive:true});
const options=['Implants','Changes','Guides'];
const errors=[],downloads=[];
const stateOf=p=>p.evaluate(()=>({
  state,past,future,display,comparing,spinning,xray,focused,step,side,inspectionSide,
  target:orbit.target.toArray(),eye:camera.position.toArray(),rotation:camera.quaternion.toArray(),
  projection:camera.projectionMatrix.toArray(),ratio:renderer.getPixelRatio(),width:canvas.width,
  height:canvas.height,scroll:settings.scrollTop,labels:guideLabels.length,
  marks:measureOverlay.children.length,mode:orbit.autoRotate
}));

async function setup(browser,mobile=false) {
  const page=await browser.newPage(mobile ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    deviceScaleFactor:3} : {viewport:{width:1440,height:900}});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('download',d=>downloads.push(d.suggestedFilename()));
  await page.route(/^https?:/,route=>{errors.push(route.request().url());return route.abort();});
  await openPage(page);
  await page.waitForSelector('#status.ready',{state:'attached'});
  assert.ok(await page.isHidden('#savePngBtn'));
  // Check the exact strings painted into the PNG itself, independently
  // of the dialog copy, and compare the decoded download to that canvas.
  await page.evaluate(()=>{
    window.pngText=[];
    const proto=CanvasRenderingContext2D.prototype, paint=proto.fillText, copy=proto.drawImage;
    proto.fillText=function(...args) {
      if (this.canvas.id==='pngPreview') pngText.push(args[0]);
      return paint.apply(this,args);
    };
    proto.drawImage=function(...args) {
      if (this.canvas.id==='pngPreview') pngText.length=0;
      return copy.apply(this,args);
    };
    window.sample=image=>{
      const {width,height}=image;
      const probe=image instanceof HTMLCanvasElement ? image : Object.assign(document.createElement('canvas'),{width,height});
      const ctx=probe.getContext('2d');
      if (probe!==image) ctx.drawImage(image,0,0);
      const data=ctx.getImageData(0,0,width,height).data;
      const pixels=[];
      for (let j=0;j<72;j++) for (let i=0;i<72;i++) {
        const p=4*(Math.floor((i+.5)*width/72)+width*Math.floor((j+.5)*height/72));
        pixels.push(data[p],data[p+1],data[p+2],data[p+3]);
      }
      return pixels;
    };
  });
  return page;
}

async function plan(page,refs,markers={left:'none',right:'none'}) {
  const state={values:{body_000:-1,body_001:1.4},refs,tissue:{},coverageModes:{},markers};
  await page.setInputFiles('#file',{name:'synthetic.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({version:'body-v4',state}))});
  await page.waitForFunction(({refs,markers})=>JSON.stringify(state.refs)===JSON.stringify(refs) &&
    JSON.stringify(state.markers)===JSON.stringify(markers),{refs,markers});
  if (!Object.keys(refs).length) await page.click('#step-result');
  await page.waitForSelector('#savePngBtn:visible');
  const cuts=await page.evaluate(()=>[tapePaths,previewTapePaths].map((paths,i)=>paths.map(({points},j)=>{
    const cm=points.reduce((length,p,k)=>{
      const q=points[(k+1)%points.length];
      return length+100*Math.hypot(...p.map((x,t)=>q[t]-x));
    },0);
    return [Math.round(cm*10)/10,girths[i][j]];
  })));
  for (const [actual,expected] of cuts.flat()) assert.equal(actual,expected);
}

async function open(page) {
  await page.click('#savePngBtn');
  await page.waitForSelector('#pngDialog[open]');
  assert.equal(await page.locator('#pngDialog input:checked').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'pngImplants');
  const ui=await page.evaluate(()=>{
    const dlg=$('pngDialog'), layout=dlg.querySelector('.png-layout'), r=dlg.getBoundingClientRect();
    const button=$('pngDownload').getBoundingClientRect();
    // A compressed grid row can leave the dialog within the viewport
    // while its canvas and caption paint underneath the first checkbox.
    const caption=dlg.querySelector('figcaption').getBoundingClientRect();
    const fields=dlg.querySelector('fieldset').getBoundingClientRect();
    return [dlg.matches(':modal'),r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight,
      dlg.scrollWidth<=dlg.clientWidth+1,layout.scrollWidth<=layout.clientWidth+1,
      caption.right<=fields.left || caption.bottom<=fields.top,
      button.y>=0 && button.bottom<=innerHeight && button.height>=44];
  });
  assert.ok(ui.every(Boolean),'Dialog fit and native modal '+JSON.stringify(ui));
}

async function shortScreen(page,width,height) {
  await page.setViewportSize({width,height});
  await open(page);
  // Check initial tap targets before any scrolling by Playwright.
  const obscured=await page.evaluate(()=>{
    const controls=[...$('pngDialog').querySelectorAll('label,#pngInspect,#pngCancel,#pngDownload')];
    return controls.filter(control=>{
      const r=control.getBoundingClientRect();
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return r.height<44 || !control.contains(hit);
    }).map(el=>el.id || el.htmlFor);
  });
  assert.deepEqual(obscured,[],width+'×'+height+' overlapping PNG controls');
  for (const option of options) await page.tap('label[for="png'+option+'"]');
  await page.tap('#pngInspect');
  assert.ok(await page.isHidden('#pngDialog fieldset'));
  await page.tap('#pngInspect');
  assert.equal(await page.locator('#pngDialog input:checked').count(),3);
  await page.tap('#pngCancel');
  await closed(page);
}

async function closed(page) {
  await page.waitForFunction(()=>!$('pngDialog').open && !$('pngPreview').width);
  assert.equal(await page.locator('#pngDialog input:checked').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'savePngBtn');
}

async function cancel(page) {
  const before=await stateOf(page);
  await open(page);
  await page.press('#pngImplants','Space');
  assert.ok(await page.isChecked('#pngImplants'));
  await page.press('#pngDownload','Control+z');
  await page.keyboard.press('Escape');
  await closed(page);
  await open(page);
  await page.click('#pngCancel');
  await closed(page);
  await open(page);
  await page.mouse.click(2,2);
  await closed(page);
  // Dismissing while the browser encodes must also cancel the download.
  await open(page);
  await page.evaluate(()=>{
    $('pngPreview').toBlob=fn=>fn(null);
    $('pngDownload').click();
  });
  assert.ok(await page.isEnabled('#pngDownload'));
  assert.match(await page.textContent('#pngWarning'),/重试/);
  await page.evaluate(()=>{
    $('pngPreview').toBlob=fn=>{window.finishPng=fn;};
    $('pngDownload').click();
  });
  await page.click('#pngCancel');
  await closed(page);
  await page.evaluate(()=>{
    window.finishPng(new Blob(['cancelled']));
    delete $('pngPreview').toBlob;
  });
  assert.deepEqual(await stateOf(page),before);
  assert.deepEqual(downloads,[]);
  await page.click('#spin');
  await open(page);
  const paused=await stateOf(page);
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  assert.deepEqual(await stateOf(page),paused);
  await page.click('#pngDialog .png-heading button');
  await closed(page);
  await page.waitForFunction(x=>spinning && camera.position.x!==x,paused.eye[0]);
  await page.click('[data-angle="0"]');
}

async function save(page,name,flags) {
  // ResizeObserver refreshes the WebGL buffer on the next layout pass
  // after a phone rotation or a test viewport resize.
  await page.waitForFunction(()=>Math.floor(canvas.clientWidth*renderer.getPixelRatio())===canvas.width &&
    Math.floor(canvas.clientHeight*renderer.getPixelRatio())===canvas.height);
  const before=await stateOf(page);
  await open(page);
  const clean=await page.evaluate(()=>({
    w:$('pngPreview').width,h:$('pngPreview').height,mode:$('pngSize').textContent,
    rows:[...$('girthChange').rows].map(row=>[...row.cells].map(c=>c.textContent)),
    catalog:['left','right'].map(s=>{
      const group=meta.catalog.find(g=>g.sizes.some(r=>r[0]===state.refs[s]));
      return group && [group.brand,group.name,group.shape,...group.sizes.find(r=>r[0]===state.refs[s]).slice(0,5)];
    })
  }));
  assert.ok(clean.w>=before.width-1 && clean.h>=before.height-1);
  assert.ok(Math.abs(clean.w/clean.h-before.width/before.height)<.005);
  if (before.display==='solid') {
    // Independent reference from the normal renderer, including transparent
    // canvas regions. Compare opaque model pixels in each viewport before
    // any optional text, allowing subpixel differences from supersampling.
    const panes=await page.evaluate(()=>{
      const probe=Object.assign(document.createElement('canvas'),{width:canvas.width,height:canvas.height});
      const ctx=probe.getContext('2d');
      drawFrame();
      ctx.drawImage(canvas,0,0);
      const visible=sample(probe), photo=sample($('pngPreview'));
      const panes=Array.from({length:comparing?2:1},()=>({count:0,error:0}));
      for (let i=0;i<visible.length;i+=4) if (visible[i+3]===255) {
        const pane=panes[comparing && (i/4)%72>=36?1:0];
        pane.count++;
        for (let k=i;k<i+3;k++) pane.error+=Math.abs(visible[k]-photo[k])/3;
      }
      return panes;
    });
    for (const {count,error} of panes)
      assert.ok(count>15 && error/count<5,name+' rendered frame differs, mean '+error/count+' over '+count+' samples');
  }
  for (const [i,option] of options.entries()) if (flags & 1<<i) await page.check('#png'+option);
  const edited=await page.evaluate(()=>({
    width:$('pngPreview').width,height:$('pngPreview').height,warning:$('pngWarning').textContent,
    text:pngText,pixels:sample($('pngPreview'))
  }));
  assert.equal(edited.width,clean.w);
  assert.equal(edited.height>clean.h,!!(flags&3));
  assert.equal(edited.warning,'',name);
  assert.equal(edited.text.includes('假体参数'),!!(flags&1));
  assert.equal(edited.text.includes('身体前后变化'),!!(flags&2));
  assert.equal(edited.text.some(t=>t.startsWith('下胸围截面')),!!(flags&4));
  assert.ok(clean.mode.includes(({solid:'实体',wire:'线框',points:'点云'})[before.display]));
  assert.equal(clean.mode.includes('透视'),before.display==='solid' && before.xray);
  if (!flags) assert.deepEqual(edited.text,[]);
  for (const [i,row] of clean.catalog.entries()) {
    if (!row) {
      if (flags&1) assert.equal(edited.text[edited.text.indexOf(i?'右侧':'左侧')+1],'未选假体');
      continue;
    }
    const [brand,series,shape,code,cc,w,h,projection]=row;
    assert.equal(edited.text.some(t=>t.includes(code)),!!(flags&1));
    if (!(flags&1)) continue;
    const start=edited.text.indexOf(i?'右侧':'左侧');
    assert.equal(edited.text[start+1],[brand,code,'·',shape==='round'?'圆形':'水滴形','·',cc+' cc'].join('   '));
    assert.equal(edited.text[start+2],series);
    assert.equal(edited.text[start+3],'底宽 '+w+' mm     高度 '+h+' mm     凸度 '+projection+' mm');
  }
  if (flags&2) assert.deepEqual(edited.text.slice(-12),clean.rows.flat());
  if (flags&4) {
    const views=before.comparing?[1,2]:[2];
    for (const column of views) for (const [i,row] of clean.rows.slice(0,2).entries()) {
      const expected=row[column]==='—' ? row[1] : row[column];
      assert.ok(edited.text.includes(row[0]+'  '+expected+' cm'),name+' tape '+i);
    }
  }
  if (name.endsWith('all')) {
    if (out) await page.screenshot({path:resolve(out,'dialog-'+name+'.png'),scale:'css'});
    await page.click('#pngInspect');
    assert.equal(await page.getAttribute('#pngInspect','aria-expanded'),'true');
    assert.ok(await page.isHidden('#pngDialog fieldset'));
    const size=await page.evaluate(()=>{
      const box=$('pngViewport');
      box.scrollTo(0,box.scrollHeight);
      return [box.scrollTop,$('pngPreview').clientWidth,$('pngDialog').scrollWidth-$('pngDialog').clientWidth,
        box.scrollWidth-box.clientWidth];
    });
    assert.ok(size[0]>0 && size[1]>=320 && size[2]===0 && size[3]===0,'enlarged preview '+size);
    if (out) await page.screenshot({path:resolve(out,'detail-'+name+'.png'),scale:'css'});
    await page.click('#pngInspect');
    assert.equal(await page.locator('#pngDialog input:checked').count(),3);
  }
  const count=downloads.length;
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#pngDownload')]);
  assert.equal(downloads.length,count+1);
  assert.equal(file.suggestedFilename(),'BreastEnhanceStudio-效果呈现.png');
  await closed(page);
  assert.deepEqual(await stateOf(page),before);
  const data=readFileSync(await file.path());
  assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(data.readUInt32BE(16),edited.width);
  assert.equal(data.readUInt32BE(20),edited.height);
  const pixels=await page.evaluate(async raw=>{
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(raw),c=>c.charCodeAt(0))],{type:'image/png'}));
    const pixels=sample(bitmap);
    bitmap.close();
    return pixels;
  },data.toString('base64'));
  assert.ok(pixels.every((v,i)=>i%4!==3 || v===255),'opaque background');
  assert.ok(pixels.some((v,i)=>i%4===1 && v>120),'model is visible');
  const diff=pixels.reduce((sum,v,i)=>sum+Math.abs(v-edited.pixels[i]),0)/pixels.length;
  assert.equal(diff,0,'decoded download differs from dialog by '+diff);
  if (out) await file.saveAs(resolve(out,name+'.png'));
  console.log(name,edited.width+' × '+edited.height);
  return pixels;
}

async function markers(page,refs) {
  // Every image has identical geometry, camera and lighting. The marker
  // shader tints the affected patch, so red minus blue rises only on the
  // selected anatomical side. In a front view the model's left is on the
  // viewer's right, in both the baseline and current pane.
  const plain=await save(page,'front',0);
  for (const right of ['none','both']) {
    await plan(page,refs,{left:'both',right});
    const marked=await save(page,right==='none'?'left-markers':'both-markers',0);
    const tint=[0,0,0,0];
    for (let i=0;i<plain.length;i+=4) {
      const change=marked[i]-marked[i+2]-(plain[i]-plain[i+2]);
      if (change>8) tint[Math.floor(((i/4)%72)/18)]++;
    }
    assert.deepEqual(tint.map(Boolean),[right==='both',true,right==='both',true],'marker tint per quarter '+tint);
  }
  await plan(page,refs);
  const reset=await save(page,'markers-hidden',0);
  assert.deepEqual(reset,plain,'marker toggle must be reversible');
  return plain;
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const page=await setup(browser);
    const refs={left:'ERSM-245Q',right:'334-1203'};
    await plan(page,refs);
    await cancel(page);
    const front=await markers(page,refs);
    await save(page,'split-all',7);
    await page.click('#compare');
    await page.click('[data-angle="90"]');
    await save(page,'side-changes',2);
    await page.click('#xray');
    await page.evaluate(()=>{
      const pan=new THREE.Vector3(.018,-.016,0);
      camera.position.add(pan);
      orbit.target.add(pan);
      viewAngle(-36,camera.position.distanceTo(orbit.target),.2);
    });
    await save(page,'angle-all',7);
    await page.click('#in');
    await save(page,'zoom-guides',4);
    await page.click('[data-angle="180"]');
    await save(page,'back-implants-guides',5);
    await page.click('#home');
    await save(page,'full-body',3);
    await page.click('[data-display="wire"]');
    const wire=await save(page,'wire',0);
    await page.click('[data-display="points"]');
    const points=await save(page,'points',0);
    assert.notDeepEqual(wire,points);
    assert.notDeepEqual(front,wire);
    await page.click('[data-display="solid"]');
    await plan(page,{right:'334-1203'});
    await save(page,'unilateral',1);
    await plan(page,{});
    await save(page,'preop-all',7);
    await page.close();
    const mobile=await setup(browser,true);
    await plan(mobile,{left:'ERSD-300Q',right:'334-1203'});
    await save(mobile,'mobile-all',7);
    await shortScreen(mobile,320,568);
    await save(mobile,'small-changes-guides',6);
    await shortScreen(mobile,568,320);
    await shortScreen(mobile,667,375);
    assert.deepEqual(errors,[]);
    console.log('Verified all eight combinations and '+downloads.length+' actual Chrome downloads');
  } finally {
    await browser.close();
  }
})();
