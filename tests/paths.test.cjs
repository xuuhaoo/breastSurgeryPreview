const test=require('node:test');
const assert=require('node:assert/strict');
const {readdirSync,readFileSync,statSync}=require('node:fs');
const {join}=require('node:path');

const root=join(__dirname,'..');
const text=file=>readFileSync(join(root,file),'utf8');
const site=new URL('https://pages.invalid/project/');
const pages=['index.html','review/index.html','review/recheck.html'];

// Pages serves a project below the domain root. Check names one component
// at a time so a case-insensitive development volume cannot hide a 404.
function local(from,ref) {
  const url=new URL(ref,new URL(from,site));
  const context=from+' → '+ref;
  assert.ok(url.href.startsWith(site.href),context+' 离开项目目录');
  const path=decodeURIComponent(url.pathname.slice(site.pathname.length));
  const file=url.pathname.endsWith('/')?path+'index.html':path;
  let directory=root;
  for (const name of file.split('/')) {
    assert.ok(readdirSync(directory).includes(name),context+' 路径或大小写错误 '+name);
    directory=join(directory,name);
  }
  assert.ok(statSync(directory).isFile(),context+' 缺少文件');
  return file;
}

test('根目录只保留主网页入口',()=>{
  assert.deepEqual(readdirSync(root).filter(name=>/\.(html|css|js)$/i.test(name)),['index.html']);
});

for (const page of pages) test(page+' 子目录资源和跨页面跳转',()=>{
  const targets=new Set();
  for (const [,ref] of text(page).matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    if (/^(?:data:|https?:\/\/)/i.test(ref)) continue;
    const file=local(page,ref);
    if (file.endsWith('.html')) targets.add(file);
    if (file.endsWith('.css')) {
      for (const [,asset] of text(file).matchAll(/url\(\s*["']?([^"')]+?)["']?\s*\)/gi))
        if (!asset.startsWith('data:')) local(file,asset);
    }
    // Static portions of links such as ?review=<model> and #<model>
    // resolve against the HTML document, unlike images in a stylesheet.
    if (file.endsWith('.js') && !/^(assets|vendor)\//.test(file)) {
      for (const [,link,review] of text(file).matchAll(/["']([.\w/-]+\.html)(\?review=)?(?=["'?#])/g)) {
        const target=local(page,link);
        if (review) assert.equal(target,'index.html',file+' 三维核对应打开编辑器');
        targets.add(target);
      }
    }
  }
  for (const other of pages)
    if (other!==page) assert.ok(targets.has(other),page+' 缺少通往 '+other+' 的入口');
});
