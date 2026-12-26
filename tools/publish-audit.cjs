// Combine the full browser sweep with independent quadrature, ray casting
// and closed-body integration. Never write manual approvals from this tool.
const {resolve}=require('node:path');
const original=require('../docs/initial-restrictions.json');
const {existsSync,mkdirSync,readFileSync,writeFileSync}=require('node:fs');
const {meta,evaluate,confirmed,implantReview:r,implantSection}=require('./model.cjs');
const {surfaceFailures,renderRevision}=require('./surface-check.cjs');
const {projectionFailures}=require('./contour-check.cjs');
const {shapeFailures,controlShape}=require('./shape-check.cjs');
const {clearance,shellVolume,increase}=require('./volume-check.cjs');
const root=resolve(__dirname,'..');
const round=(x,places=3)=>Number.isFinite(x)?Number(x.toFixed(places)):null;

function measure(code,wide,record,result) {
  const snap=r.snapshot(meta,code,result);
  if (record.code!==code || record.wide!==wide || record.eligible!==snap.eligible ||
      record.stamp!==snap.stamp || record.restStamp!==snap.restStamp || record.revision!==renderRevision)
    throw Error('请重新渲染 '+code);
  if (!wide && confirmed[code] && confirmed[code].stamp!==snap.stamp) throw Error('已锁定的轮廓发生变化 '+code);
  const {surface}=record;
  if (!surface.visualStamp || record.projection?.stamp!==surface.visualStamp ||
      (record.visualStamp && surface.visualStamp!==record.visualStamp))
    throw Error('细分网格记录不完整 '+code);
  const issues=new Set(surfaceFailures(surface));
  const add=key=>issues.add(key);
  projectionFailures(record.projection,{wide}).forEach(add);
  shapeFailures(record.shape,{wide}).forEach(add);
  shapeFailures(controlShape(meta,result,wide),{wide,control:true}).forEach(add);
  const shape=Object.fromEntries(Object.entries(record.shape).map(([key,value])=>[key,round(value)]));
  const visible=['left','right'].filter(s=>!result.anatomy[s].implant.outOfBounds);
  if (visible.join()!==record.visible.join() || record.gaps.length!==visible.length ||
      record.gaps.some(x=>!x.covered || !(x.gap>0))) add('gap');
  const sides=[result.anatomy.left,result.anatomy.right];
  const m=sides[0].mechanics;
  let shellError=0,meshError=0,delta=0,minGap=Infinity;
  for (const region of sides) {
    const {implant:g,mechanics:q}=region;
    const err=Math.abs(shellVolume(q.shell)-q.shell.cc);
    const cut=x=>implantSection(q.shell,x);
    shellError=Math.max(shellError,err);
    meshError=Math.max(meshError,Math.abs(q.error));
    if (!(err<.05)) add('capacity');
    if (!(q.Js>=1 && q.Jf>0 && q.Jf<=q.Jg && q.Jg<=1 && q.target>0 &&
          Math.abs(q.glandLoss+q.fatLoss+q.target-q.shell.cc)<1e-6 &&
          Math.abs(q.residual)<.001 && !q.infeasible)) add('compression');
    if (!(q.shell.drop>0 && cut(-.55).front>cut(.55).front &&
          Math.abs(cut(-q.shell.drop).front-1)<1e-7)) add('posture');
    if (g.outOfBounds) add(g.volumeConflict?'balance':'envelope');
    const ray=clearance(result.buffer,region);
    if (!g.outOfBounds && (!ray.covered || ray.gap<3.999 || ray.strip<3.999)) add('gap');
    if (!g.outOfBounds && ray.gap!=null) minGap=Math.min(minGap,ray.gap);
    delta+=q.actual;
  }
  const deviation=Math.abs(delta-increase(result));
  if (!(meshError<.1 && deviation<.001)) add('mesh');
  if (result.measurements[0][1]!==result.measurements[1][1] ||
      !result.measurements[0].every((x,i)=>surface.measured[i]===x)) add('tape');
  const {peaks,dihedral}=surface;
  const angles=[peaks.outer.turn,peaks.hollow.turn,peaks.fold.turn,dihedral];
  if (!angles.every(Number.isFinite)) throw Error('无效的角度 '+code);
  return {stamp:snap.stamp,restStamp:snap.restStamp,visualStamp:surface.visualStamp,
    visible,displayGap:visible.length?round(Math.min(...record.gaps.map(x=>x.gap))):null,issues:[...issues],limited:result.limited,cc:round(m.actual),
    target:round(m.target),drop:round(m.shell.drop*m.shell.height/2,2),
    gland:round(m.glandLoss),fat:round(m.fatLoss),gap:visible.length?round(minGap,3):null,
    shellError:round(shellError,6),meshError:round(meshError,6),closedError:round(deviation,6),
    turns:angles.map(x=>round(x,3)),samples:surface.count,shape};
}

// Pack original equal-scale WebGL captures into twelve-row contact sheets.
async function sheets(paths,dir=resolve(root,'docs/previews')) {
  const {chromium}=require('playwright-core');
  const browser=await chromium.launch({channel:'chrome'});
  mkdirSync(dir,{recursive:true});
  try {
    const page=await browser.newPage();
    for (let i=0;i<paths.length;i+=12) {
      const data=paths.slice(i,i+12).map(p=>readFileSync(p).toString('base64'));
      const bytes=await page.evaluate(async inputs=>{
        const canvas=document.createElement('canvas');
        canvas.width=1020;
        canvas.height=244*12;
        const ctx=canvas.getContext('2d');
        for (const [j,src] of inputs.entries()) {
          const img=new Image();
          img.src='data:image/webp;base64,'+src;
          await img.decode();
          if (img.width!==1020 || img.height!==244) throw Error('图片尺寸错误');
          ctx.drawImage(img,0,j*244);
        }
        return canvas.toDataURL('image/webp',.94).split(',')[1];
      },data);
      writeFileSync(resolve(dir,(i/12)+'.webp'),Buffer.from(bytes,'base64'));
    }
  } finally {await browser.close();}
}

async function publish(dir,allow) {
  const file=resolve(root,'assets/review/audit.js');
  const {previous,protocol}=existsSync(file)?Function(readFileSync(file,'utf8')+
    ';return {previous:implantAudit,protocol:typeof implantAuditProtocol==="string"?implantAuditProtocol:"curve-20-v1"}')():{previous:{}};
  // A review protocol change invalidates every preoperative fingerprint.
  // A per-product adjustment cannot use this path to refresh other SKUs.
  const migrate=protocol && protocol!==r.protocol && allow.includes('--protocol='+r.protocol);
  if (migrate && Object.keys(confirmed).length) throw Error('迁移前必须重新核对原人工记录');
  const data={},images=[],extra=[];
  const codes=r.order(meta.catalog);
  function audit(code,wide=false) {
    const path=resolve(dir,code+(wide?'-wide':''));
    const record=JSON.parse(readFileSync(path+'.json','utf8'));
    const result=evaluate(wide?r.widePlan(code):r.plan(code));
    const item=measure(code,wide,record,result);
    item.tile=images.push(path+'.webp')-1;
    if ((!record.eligible || original[code]) && !wide) extra.push(code);
    return item;
  }
  for (const code of codes) data[code]=audit(code);
  for (const code of extra) data[code].wide=audit(code,true);
  const summary={};
  for (const [code,row] of Object.entries(data)) {
    const old=previous[code];
    if (migrate) {
      if (!old || row.issues.length || row.wide?.issues.length)
        throw Error(code+' 未通过全量迁移复核 '+[...row.issues,...(row.wide?.issues??[])].join(','));
    } else if (old) {
      const changed=(a,b)=>a?.stamp!==b?.stamp || a?.visualStamp!==b?.visualStamp;
      if (old.restStamp && (old.restStamp!==row.restStamp || old.wide?.restStamp!==row.wide?.restStamp))
        throw Error(code+' 术前网格已变更，请先核对基准');
      if (changed(old,row) && confirmed[code])
        throw Error(code+' 的已锁定网格发生了变化，请先还原');
      if ((changed(old,row) || changed(old.wide,row.wide)) && !allow.includes(code))
        throw Error(code+' 已偏离原审核基准。核实该型号后，单独追加其型号参数再更新。');
    }
    const key=confirmed[code]?'locked':r.grade(row);
    summary[key]=(summary[key]??0)+1;
    if (row.wide) {
      const k='wide-'+r.grade(row.wide);
      summary[k]=(summary[k]??0)+1;
    }
  }
  console.log('审核汇总',summary);
  console.log('最大误差 cc',...['shellError','meshError','closedError'].map(k=>Math.max(...Object.values(data).map(row=>row[k]))));
  await sheets(images);
  const entries=Object.entries(data).map(([k,v])=>'  '+JSON.stringify(k)+': '+JSON.stringify(v));
  writeFileSync(file,'// Generated by tools/publish-audit.cjs. Numerical checks only.\n'+
    'const implantAuditProtocol='+JSON.stringify(r.protocol)+';\nconst implantAudit=Object.freeze({\n'+entries.join(',\n')+'\n});\n');
}
if (require.main===module) {
  const [dir,...allow]=process.argv.slice(2);
  if (!dir) throw Error('请指定 audit-surfaces.cjs 的工作目录');
  publish(dir,allow).catch(error=>{console.error(error); process.exitCode=1;});
}
module.exports={measure,sheets};
