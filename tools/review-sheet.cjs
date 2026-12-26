// Run with playwright-core and local Chrome. Only the fixed review phantom
// is rendered. Each tile uses the app's WebGL surface or its axial cut.
const {chromium}=require('playwright-core');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {writeFileSync}=require('node:fs');

async function sheet(codes) {
  const tile=360,row=264,left=222,top=119,gap=6;
  const grid=document.createElement('canvas'), ctx=grid.getContext('2d');
  const width=left+3*(tile+gap)+226, height=top+(codes.length+1)*row+58;
  const dpr=1.5;
  grid.width=width*dpr; grid.height=height*dpr;
  ctx.scale(dpr,dpr);
  const paper='#10161e',mint='#71e1cd',muted='#afbdce',white='#edf4ff',gold='#ffc172';
  const label=(value,x,y,size,color=white,bold=false)=>{
    ctx.font=(bold?'600 ':'400 ')+size+'px system-ui, sans-serif';
    ctx.fillStyle=color; ctx.fillText(value,x,y);
  };
  ctx.fillStyle=paper;
  ctx.fillRect(0,0,width,height);
  label('站立位轮廓对照',22,44,28,white,true);
  label('曲线体型   /   双侧同款   /   覆盖 20 mm   /   支撑与预张力 50%   /   腔隙跟随底盘',280,42,17,muted);
  label('尺寸 mm  /  体积 cc',width-207,42,16,muted);
  ctx.fillStyle='#34404c'; ctx.fillRect(22,66,width-44,1);
  label('方案 / 单侧',22,100,15,muted);
  ['正面','斜面 45°','侧面 90°','左侧轴向剖面'].forEach((v,i)=>label(v,left+i*(tile+gap)+12,100,16,muted));
  step='result'; showShapeGuides=false; guideMode='off';
  for (const [j,code] of [null,...codes].entries()) {
    state=structuredClone(initial);
    state.markers={left:'none',right:'none'};
    if (code) state.refs={left:code,right:code};
    refresh();panel();
    await new Promise(requestAnimationFrame);
    const y=top+row*j;
    ctx.fillStyle=j%2?'#19232d':'#141c25';
    ctx.fillRect(0,y,width,row-gap);
    if (!code) {
      label('术前',22,y+96,24,white,true);
      label('模型围度',22,y+134,16,muted);
      label(girths[0].join(' / ')+' cm',22,y+163,18);
      const x=left+3*(tile+gap)+12;
      label('剖面图例',x,y+62,16,muted);
      for (const [k,[text,color]] of [['术前体表',gold],['植入后体表',white],['假体外壳',mint]].entries()) {
        const line=y+99+34*k;
        ctx.beginPath();ctx.setLineDash(k?[]:[5,4]);ctx.strokeStyle=color;ctx.lineWidth=2.5;
        ctx.moveTo(x,line);ctx.lineTo(x+30,line);ctx.stroke();ctx.setLineDash([]);
        label(text,x+45,line+6,16,color);
      }
    } else {
      const {implant:m,mechanics:q}=anatomy.left;
      if (!m || m.outOfBounds || anatomy.right.implant.outOfBounds) throw Error(code+' 无法显示透视');
      const group=meta.catalog.find(g=>g.sizes.some(r=>r[0]===code));
      label(group.brand+'   /   '+q.shell.cc+' cc',22,y+48,16,mint);
      label(code,22,y+82,22,white,true);
      label((m.shape==='round'?'圆形':'水滴形')+'  ·  凸度 '+m.projection+' mm',22,y+117,16);
      label('底宽 '+m.width+'  ·  高 '+m.height+' mm',22,y+146,15,muted);
      label('最凸点下移 '+(m.drop*m.height/2).toFixed(1)+' mm',22,y+191,15,muted);
      label('体表增量 '+q.actual.toFixed(1)+' cc',22,y+219,15,muted);
      const fig=document.createElement('figure');
      drawProfile(fig,'left',m);
      const cut=fig.querySelector('svg');
      cut.setAttribute('xmlns','http://www.w3.org/2000/svg');
      cut.setAttribute('viewBox','-23 -104 161 208');
      cut.setAttribute('width','322');cut.setAttribute('height','416');
      const img=new Image();
      img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(cut.outerHTML);
      await img.decode();
      ctx.drawImage(img,left+3*(tile+gap)+16,y+8,188,243);
    }
    const w=tile*dpr,h=(row-gap)*dpr;
    orbit.target.set(0,1.228,.106);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(1);
    renderer.setSize(w,h,false);
    renderer.setScissorTest(false);
    renderer.setViewport(0,0,w,h);
    for (const [i,yaw] of [0,45,90].entries()) {
      viewAngle(yaw,.645);
      renderer.render(scene,camera);
      ctx.drawImage(canvas,left+i*(tile+gap),y,tile,row-gap);
    }
    resize();
  }
  label('各行使用相同镜头和比例。最凸点相对假体底盘中心测量。体表增量由左侧术前、植入后三角网格积分得到。',22,height-21,15,muted);
  return grid.toDataURL('image/png').split(',')[1];
}
(async()=>{
  const [file,...codes]=process.argv.slice(2);
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:960}});
    await page.goto(pathToFileURL(resolve(__dirname,'../index.html')).href);
    await page.waitForSelector('#status.ready');
    const data=await page.evaluate(sheet,codes.length?codes:['ERSD-300Q','ERSC-300Q','334-1203']);
    writeFileSync(resolve(file||'docs/review.png'),Buffer.from(data,'base64'));
  } finally {await browser.close();}
})();
