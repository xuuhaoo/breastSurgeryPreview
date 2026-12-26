// A two-factor audit. Replay the historical control before isolating the
// effect of the new rest surface and the updated transfer/contact solver.
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {meta,evaluate,implantReview:r,audit,createGeometryEditor}=require('./model.cjs');
const {clearance,increase,obstruction}=require('./volume-check.cjs');
const original=require('../docs/initial-restrictions.json');
const file=resolve(__dirname,'../assets/review/recheck.js');
const sides=['left','right'];
const round=(x,n=3)=>x==null?null:+x.toFixed(n);

function legacy(replayOriginal=true) {
  const tuning=require('../docs/initial-tuning.json');
  return createGeometryEditor({...meta,implantTuning:tuning},{replayOriginal,legacyTransfer:true});
}

function witness(result,region) {
  const direct=obstruction(result,region,false);
  const hit=direct??obstruction(result,region);
  if (!hit) return null;
  const {face,ray,x,y,z,depth,offset,deficit}=hit;
  assert.ok(deficit>0 && face.length===3);
  assert.ok(face.every(id=>sides.every(s=>!meta.patches[s][0].includes(id))));
  const resultHit={face,ray,offset:offset||0,x:round(x),y:round(y),z:round(z),depth:round(depth),deficit:round(deficit)};
  if (offset) {
    // Bracket the onset at 8 times the production angular density. Do not
    // reduce the 2 mm guard in the preview or infer an anatomical threshold.
    assert.equal(obstruction(result,region,false,8),null);
    const test=x=>obstruction(result,region,true,8,x);
    let lo=0,hi=200;
    while (hi-lo>1) {
      const mid=(lo+hi)>>1;
      if (test(mid/100)) hi=mid;
      else lo=mid;
    }
    assert.equal(test(lo/100),null);
    assert.deepEqual(test(hi/100)?.face,face);
    resultHit.bracket=[lo/100,hi/100];
  }
  return resultHit;
}

function recheck() {
  const old=legacy(),restOnly=legacy(false),contactOnly=createGeometryEditor(meta,{replayOriginal:true});
  const data={},counts={recovered:0,footprint:0,rim:0};
  const catalog=new Map(meta.catalog.flatMap(g=>g.sizes.map(row=>[row[0],row])));
  assert.equal(Object.keys(original).length,68);
  for (const [code,prior] of Object.entries(original)) {
    const plan=r.plan(code),before=old(plan),after=evaluate(plan),seated=restOnly(plan),coupled=contactOnly(plan);
    const row=audit[code],label=code+' 默认条件';
    const pre=r.snapshot(meta,code,before),post=r.snapshot(meta,code,after);
    assert.ok(!pre.eligible,label);
    assert.equal(pre.stamp,prior.stamp,label+' 历史限制未复现');
    const rest=q=>new Float32Array(q.buffer,meta.vertices*12);
    assert.deepEqual(rest(before),after.material,label+' 初始体型不同');
    assert.deepEqual(rest(before),rest(coupled),label+' 旧术前面漂移');
    assert.deepEqual(rest(seated),rest(after),label+' 新术前面漂移');
    assert.deepEqual(before.measurements[0],after.measurements[0],label+' 术前围度变化');
    assert.equal(post.stamp,row.stamp,label+' 待重新审核');
    assert.equal(post.restStamp,row.restStamp,label);
    assert.equal(r.snapshot(meta,code,old(r.widePlan(code))).stamp,prior.wideStamp,code+' 历史宽体型未复现');
    assert.equal(r.snapshot(meta,code,evaluate(r.widePlan(code))).stamp,row.wide.stamp,code+' 宽体型需复核');
    assert.equal(r.grade(row.wide),'passed');
    const [,cc,w,h,p]=catalog.get(code);
    const records=sides.map(side=>{
      const prev=before.anatomy[side],next=after.anatomy[side];
      const {implant:g,mechanics:a}=prev,{implant:m,mechanics:b}=next;
      const tag=code+' '+side;
      for (const key of ['width','height','projection','shape','x','y','z','pitch','yaw','drop','exponent'])
        assert.equal(m[key],g[key],tag+' 假体尺寸或位姿发生变化 '+key);
      assert.deepEqual([b.shell.cc,m.width,m.height,m.projection],[cc,w,h,p]);
      for (const key of ['base','width','height','tension','Vf','Vg','p','Jg','Jf','Js','target'])
        assert.equal(b[key],a[key],tag+' 组织或腔隙参数被改动 '+key);
      assert.ok(w>b.base && Math.abs(b.error)<.1,tag);
      // A witness is meaningful only on the old fixed mask. Do not label
      // that software boundary as a permanent anatomical incompatibility.
      const obstacle=witness(before,prev);
      const oldReason=!g.outOfBounds?'ok':g.volumeConflict?'balance':'envelope';
      const fit=b.contactFit,trace=a.stop;
      const check=clearance(after.buffer,next);
      assert.equal(row.visible.includes(side),!m.outOfBounds,tag);
      assert.ok(!m.outOfBounds && fit && !b.surfaceFit && check.covered,tag);
      assert.ok(check.gap>=3.999 && check.strip>=3.999 && row.displayGap>0,tag+' 最小采样间隙不足');
      assert.ok(fit.extra.length && fit.reach>0 && Number.isFinite(fit.movement),tag);
      if (obstacle) assert.ok(obstacle.face.some(id=>fit.extra.includes(id)),tag+' 旧冲突面未进入扩展区');
      return {base:round(b.base),excess:round(w-b.base),oldReason,
        stop:trace?.kind??null,pass:trace?.pass??null,pending:trace?.pending??null,
        step:round(trace?.step),previousError:round(a.contactError,4),obstacle,
        factor:fit.factor,iterations:fit.iterations,
        restOnly:!seated.anatomy[side].implant.outOfBounds,contactOnly:!coupled.anatomy[side].implant.outOfBounds,
        extra:fit.extra.length,reach:round(fit.reach),movement:round(fit.movement),
        curve:[m.curve.inner,m.curve.outer,m.curve.top].map(v=>round(v)),
        radii:[b.diffusion.rx2,b.diffusion.ry2].map(v=>round(Math.sqrt(v))),
        gap:round(check.gap),strip:round(check.strip),
        target:round(b.target),actual:round(b.actual),error:round(b.error,6)};
    });
    const evidence=records.map(x=>x.obstacle).filter(Boolean);
    const cause=!evidence.length?'recovered':evidence.some(x=>!x.offset)?'footprint':'rim';
    const oldIssues=[...new Set(records.map(x=>x.oldReason).filter(x=>x!=='ok'))];
    assert.deepEqual(oldIssues.sort(),prior.issues.filter(k=>['envelope','balance'].includes(k)).sort(),code);
    assert.ok(post.eligible,label);
    assert.deepEqual(row.issues,[],code);
    const total=sides.reduce((sum,s)=>sum+after.anatomy[s].mechanics.actual,0);
    assert.ok(Math.abs(total-increase(after))<.001,label);
    counts[cause]++;
    data[code]={cause,beforeTile:Object.keys(data).length,oldTurns:prior.turns,sides:records};
  }
  assert.deepEqual(counts,{recovered:63,footprint:4,rim:1});
  const base=Math.max(...Object.values(data)[0].sides.map(x=>x.base));
  const controls=[...catalog].filter(([code,[,,w]])=>w>base && !original[code] &&
    r.grade(audit[code])==='passed').length;
  assert.equal(controls,62);
  console.log('原受限 68 款均已通过 · 旧迭代限制 '+counts.recovered+' · 原固定区冲突 '+counts.footprint+
    ' · 仅外缘检查带冲突 '+counts.rim+' · 原有宽底通过对照 '+controls);
  return {controls,data};
}

if (require.main===module) {
  const {controls,data}=recheck();
  const rows=Object.entries(data).map(([k,v])=>'  '+JSON.stringify(k)+': '+JSON.stringify(v));
  const text='// Generated by tools/recheck.cjs from paired default plans.\n'+
    'const implantRecheck=Object.freeze({controls:'+controls+',data:{\n'+rows.join(',\n')+'\n}});\n';
  if (process.argv[2]==='--write') writeFileSync(file,text);
  else assert.ok(readFileSync(file,'utf8')===text,'68 款复核数据已变动，请检查后用 --write 更新');
}
module.exports={recheck,legacy};
