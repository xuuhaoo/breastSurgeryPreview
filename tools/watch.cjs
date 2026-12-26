// The model files are evaluated from source strings. Node's module-graph
// watcher would miss those files, so watch the editor inputs explicitly.
const {watch}=require('node:fs');
const {spawn}=require('node:child_process');
const {resolve}=require('node:path');
const root=resolve(__dirname,'..');
let running=false,queued=false,timer;
function check() {
  if (running) {queued=true;return;}
  running=true;
  const child=spawn(process.platform==='win32'?'npm.cmd':'npm',['run','test:contours'],{
    stdio:'inherit',cwd:root,shell:process.platform==='win32'
  });
  child.on('error',error=>console.error(error));
  child.on('close',code=>finish(code!==0));
}
function finish(code) {
  running=false;
  if (queued) {queued=false;check();return;}
  console.log(code?'扩散或轮廓检查失败，等待下一次保存':'扩散与轮廓检查通过，等待下一次保存');
}
for (const dir of ['.','editor','model','catalog','export','review','consent','assets/catalog','assets/catalog/images',
  'assets/model','assets/review','tests','tests/fixtures','tools']) watch(resolve(root,dir),(_,file)=>{
  if (file && !/\.(?:js|cjs|html|css|json|png|webp|svg)$/.test(file)) return;
  clearTimeout(timer);
  timer=setTimeout(check,350);
});
check();
