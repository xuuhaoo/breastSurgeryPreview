// A fresh Chrome profile per run. Fulfil every GET from the static tree under
// one loopback HTTP origin, without binding a port or contacting an external host.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {chromium}=require('playwright-core');

const site='http://127.0.0.1/breastSurgeryPreview/';
const reports=['review/','review/recheck.html'];
const first='本工具仅用于预览隆乳后可能呈现的外观。';
const updated=first+'这是一项测试用的文字修改。';
const database='BreastEnhanceStudio-consent';
const errors=[];

async function session(browser,{mobile=false,storage='normal'}={}) {
  const context=await browser.newContext({isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',
    viewport:mobile?{width:320,height:568}:{width:1440,height:900}});
  let revised=false;
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    const file=url.pathname.slice(new URL(site).pathname.length)+(url.pathname.endsWith('/')?'index.html':'');
    const asset=/^(assets|catalog|consent|docs|editor|export|model|review|vendor)\/[\w./-]+\.(js|css|svg|webp|png)$/.test(file);
    if (!url.href.startsWith(site) || req.method()!=='GET' ||
        !(asset || ['index.html','review/index.html','review/recheck.html'].includes(file))) {
      errors.push('Unexpected request '+req.url());
      return route.abort();
    }
    const path=resolve(__dirname,'..',file);
    if (revised && file==='consent/consent.js') {
      // Keep the same asset URL, changing only what the visitor reads.
      const body=readFileSync(path,'utf8').replace(first,updated);
      return route.fulfill({body,contentType:'text/javascript; charset=utf-8'});
    }
    return route.fulfill({path});
  });
  await context.addInitScript(mode=>{
    if (mode==='blocked') Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Unavailable','SecurityError');}});
    if (mode==='full') {
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args) {
        if (this.name==='notices') throw new DOMException('Full','QuotaExceededError');
        return put.apply(this,args);
      };
    }
    // A closed dialog at the end of page load alone would miss a brief flash.
    window.noticeOpens=0;
    new MutationObserver(changes=>{
      for (const change of changes) if (change.target.id==='disclaimerDialog' && change.oldValue===null)
        window.noticeOpens++;
    }).observe(document,{subtree:true,attributes:true,attributeFilter:['open'],attributeOldValue:true});
  },storage);
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',err=>errors.push(err.message));
  return {page,revise(){revised=true;},close:()=>context.close()};
}

// Read the committed value independently of the implementation. Never create
// a missing database as a side effect of testing a refusal.
function record(page) {
  return page.evaluate(async name=>{
    if (!(await indexedDB.databases()).some(db=>db.name===name)) return null;
    const request=r=>new Promise((resolve,reject)=>{
      r.onsuccess=()=>resolve(r.result);
      r.onerror=()=>reject(r.error);
    });
    const db=await request(indexedDB.open(name));
    try {return (await request(db.transaction('notices').objectStore('notices').get('disclaimer')))??null;}
    finally {db.close();}
  },database);
}

async function locked(page,open=true) {
  if (open) await page.waitForSelector('#disclaimerDialog[open]');
  else await page.waitForSelector('#readDisclaimer');
  assert.equal(await page.locator('#disclaimerDialog').evaluate(d=>d.matches(':modal')),open);
  const workspace=page.locator('#workspace');
  assert.ok(await workspace.isHidden());
  assert.ok(await workspace.evaluate(el=>el.hidden && el.inert && !el.contains(document.activeElement)));
}

async function unlocked(page,opens) {
  await page.waitForSelector('#workspace:not([hidden]):not([inert])',{state:'attached'});
  assert.ok(await page.isHidden('#disclaimerDialog'));
  assert.ok(await page.isHidden('#readDisclaimer'));
  assert.equal(await page.evaluate(()=>window.noticeOpens),opens,'Unexpected consent prompt on '+page.url());
}

// Scroll real scroll containers to both ends. Even a scrollable paragraph
// can be hidden behind fixed action buttons in short landscape viewports.
async function readable(page) {
  const result=await page.locator('#disclaimerText').evaluate(body=>{
    const dialog=body.closest('dialog'),rect=dialog.getBoundingClientRect();
    const inside=r=>r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1;
    const visible=(el,r)=>inside(r) && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
    const nodes=[];
    while (walker.nextNode()) if (walker.currentNode.data.trim()) nodes.push(walker.currentNode);
    function edge(last) {
      const node=last?nodes.at(-1):nodes[0];
      for (let el=node.parentElement;el;el=el.parentElement) {
        if (el.scrollWidth>el.clientWidth+1 && el.clientWidth) return false;
        if (/auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop=last?el.scrollHeight:0;
        if (el===dialog) break;
      }
      const range=document.createRange(),start=last?node.data.trimEnd().length-1:node.data.search(/\S/);
      range.setStart(node,start);
      range.setEnd(node,start+1);
      return visible(body,range.getBoundingClientRect());
    }
    const controls=['acceptDisclaimer','declineDisclaimer'].map(id=>document.getElementById(id));
    return {dialog:inside(rect),first:edge(false),last:edge(true),
      actions:controls.every(button=>visible(button,button.getBoundingClientRect()))};
  });
  assert.ok(Object.values(result).every(Boolean),JSON.stringify([page.viewportSize(),result]));
}

async function desktop(browser) {
  const {page,revise,close}=await session(browser);
  await page.goto(site);
  await locked(page);
  await readable(page);
  const copy=await page.innerText('#disclaimerText');
  assert.ok(copy.includes(first));
  const readme=readFileSync(resolve(__dirname,'../README.md'),'utf8').replaceAll('\r\n','\n');
  const notice=readme.split(/^## 免责声明\s*$/m)[1]?.split(/^## /m)[0];
  const paragraphs=await page.locator('#disclaimerText p').allTextContents();
  assert.ok(notice && paragraphs.length && notice.includes(paragraphs.join('\n\n')),
    'README 免责声明应包含网页的完整正文');
  assert.match(await page.innerText('#acceptDisclaimer'),/我已知晓并同意/);
  assert.equal(await record(page),null);
  assert.ok(await page.isHidden('#viewer'));
  assert.equal(await page.locator('#status.ready').count(),0);
  await page.keyboard.press('Enter');
  await locked(page);
  await page.locator('#compare').evaluate(button=>button.focus());
  for (const key of ['Tab','Shift+Tab','Control+z','Escape']) {
    await page.keyboard.press(key);
    await locked(page);
  }
  await page.mouse.click(1,1);
  await locked(page);
  await page.click('#declineDisclaimer');
  await locked(page,false);
  await page.keyboard.press('Escape');
  await locked(page,false);
  assert.equal(await record(page),null);
  await page.click('#readDisclaimer');
  await locked(page);
  assert.equal(await page.innerText('#disclaimerText'),copy);
  const start=Date.now();
  await page.click('#acceptDisclaimer');
  await unlocked(page,2);
  await page.click('#nextStep');
  await page.waitForSelector('#modelSearch');
  const stored=await record(page);
  assert.deepEqual(Object.keys(stored).sort(),['acceptedAt','version']);
  assert.equal(stored.version,paragraphs.join('\n\n'));
  assert.ok(Number.isInteger(stored.acceptedAt) && stored.acceptedAt>=start && stored.acceptedAt<=Date.now());
  await page.reload();
  await unlocked(page,0);
  await page.waitForSelector('#status.ready',{state:'attached'});
  for (const entry of reports) {
    await page.goto(site+entry);
    await unlocked(page,0);
    await page.fill('#search','ERSF-775Q');
    assert.match(await page.innerText('#total'),/共 1 款/);
  }
  assert.deepEqual(await record(page),stored);
  revise();
  await page.reload();
  await locked(page);
  assert.ok((await page.innerText('#disclaimerText')).includes(updated));
  assert.deepEqual(await record(page),stored);
  await page.click('#acceptDisclaimer');
  await unlocked(page,1);
  assert.ok((await record(page)).version.includes(updated));
  await page.goto(site);
  await unlocked(page,0);
  await page.waitForSelector('#status.ready',{state:'attached'});
  await close();
}

async function smallScreens(browser) {
  for (const [width,height,entry] of [[390,844,''],[320,568,'review/'],[568,320,'review/recheck.html']]) {
    const {page,close}=await session(browser,{mobile:true});
    await page.setViewportSize({width,height});
    await page.goto(site+entry);
    await locked(page);
    await readable(page);
    await page.tap('#declineDisclaimer');
    await locked(page,false);
    await page.tap('#readDisclaimer');
    await locked(page);
    await readable(page);
    await page.tap('#acceptDisclaimer');
    await unlocked(page,2);
    await page.waitForSelector(entry?'#search':'#nextStep');
    await close();
  }
}

async function unavailableStorage(browser,storage) {
  const {page,close}=await session(browser,{storage});
  await page.goto(site+'review/');
  for (let i=0;i<2;i++) {
    if (i) await page.reload();
    await locked(page);
    await page.click('#acceptDisclaimer');
    await unlocked(page,1);
    assert.match(await page.innerText('#consentStorageNotice'),/当前页面/);
    await page.fill('#search','ERSF-775Q');
    assert.match(await page.innerText('#total'),/共 1 款/);
    if (storage==='full') assert.equal(await record(page),null);
  }
  await close();
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    await desktop(browser);
    await smallScreens(browser);
    await unavailableStorage(browser,'blocked');
    await unavailableStorage(browser,'full');
    assert.deepEqual(errors,[]);
    console.log('免责声明首次阻断、拒绝重读、IndexedDB 记录、三入口复用、正文更新、移动端和存储不可用通过');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
