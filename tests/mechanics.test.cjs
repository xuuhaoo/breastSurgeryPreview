const test=require('node:test');
const assert=require('node:assert/strict');
const {meta,evaluate,confirmed,audit,implantReview,createGeometryEditor,implantSection}=require('../tools/model.cjs');
const {merge}=require('../tools/lock-review.cjs');
const {plan,snapshot,restore,protect,order,protocol}=implantReview;
const curve=plan('ERSD-300Q');

const {increase,shellVolume,clearance}=require('../tools/volume-check.cjs');
const {shapeFailures,controlShape}=require('../tools/shape-check.cjs');
const previous=require('../docs/previous-review.json');

function verifyAudit(code,r,row,wide=false) {
  const frame=snapshot(meta,code,r);
  assert.equal(frame.restStamp,row.restStamp,'术前网格发生变化 '+code);
  assert.equal(frame.stamp,row.stamp,'型号需单独复核 '+code);
  assert.ok(row.samples>10000 && row.turns.length===4 && row.turns.every(Number.isFinite));
  assert.match(row.visualStamp,/^[a-f0-9]{16}$/);
  assert.ok(row.issues.every(key=>implantReview.reasons[key]));
  assert.deepEqual(shapeFailures(controlShape(meta,r,wide),{wide,control:true}),[],code+' 控制网格轮廓');
  assert.deepEqual(shapeFailures(row.shape,{wide}),[],code+' 最终网格轮廓');
  assert.ok(Math.abs(r.anatomy.left.mechanics.actual-row.cc)<.00051);
  const visible=['left','right'].filter(s=>!r.anatomy[s].implant.outOfBounds);
  assert.deepEqual(visible,row.visible,code);
  if (!frame.eligible) assert.equal(implantReview.grade(row),'restricted');
  if (visible.length) {
    const check=visible.map(s=>clearance(r.buffer,r.anatomy[s]));
    assert.ok(check.every(a=>a.covered && a.gap>=3.999 && a.strip>=3.999),code);
    assert.ok(Math.abs(Math.min(...check.map(a=>a.gap))-row.gap)<.00051);
    assert.ok(row.displayGap>0,code);
  } else {
    assert.equal(row.displayGap,null);
    assert.equal(row.gap,null);
  }
}

test('全目录独立积分核对站立假体、两侧体表和组织体积平衡',t=>{
  let hidden=0,maxProfile=0,maxSurface=0;
  const ids=order(meta.catalog);
  assert.equal(ids.length,508);
  assert.deepEqual(Object.keys(audit).sort(),[...ids].sort());
  assert.equal(new Set(ids).size,508);
  for (const code of ids) {
    const r=evaluate(plan(code));
    verifyAudit(code,r,audit[code]);
    const {left,right}=r.anatomy;
    if (left.implant.outOfBounds || right.implant.outOfBounds) {
      hidden++;
      assert.ok(audit[code].wide,code);
    } else assert.equal(implantReview.grade(audit[code]),'passed',code);
    if (audit[code].wide) {
      const alternate=evaluate(implantReview.widePlan(code));
      verifyAudit(code,alternate,audit[code].wide,true);
      assert.equal(implantReview.grade(audit[code].wide),'passed');
      assert.notEqual(audit[code].wide.stamp,audit[code].stamp);
      assert.ok(Object.values(alternate.anatomy).every(a=>!a.implant.outOfBounds));
    }
    let actual=0;
    for (const {implant:g,mechanics:m} of [left,right]) {
      assert.ok(m.Js>1 && m.Jf<m.Jg && m.Jg<1 && m.p>0 && !m.infeasible,code);
      assert.ok(m.target>0 && Math.abs(m.glandLoss+m.fatLoss+m.target-m.shell.cc)<1e-8,code);
      assert.ok(Math.abs(m.residual)<1e-4,code);
      const err=Math.abs(shellVolume(g)-m.shell.cc);
      maxProfile=Math.max(maxProfile,err);
      maxSurface=Math.max(maxSurface,Math.abs(m.error));
      assert.ok(err<.05,code+' 假体误差 '+err);
      assert.ok(Math.abs(m.error)<.1,code+' 网格误差 '+m.error);
      assert.ok(implantSection(g,-.55).front>implantSection(g,.55).front,code);
      actual+=m.actual;
    }
    assert.ok(Math.abs(increase(r)-actual)<.001,code+' 网格体积不一致');
  }
  const tiles=Object.values(audit).flatMap(a=>a.wide?[a.tile,a.wide.tile]:[a.tile]).sort((a,b)=>a-b);
  const alternatives=Object.values(audit).filter(a=>a.wide).length;
  assert.equal(alternatives,68);
  assert.equal(hidden,0);
  assert.deepEqual(tiles,Array.from({length:ids.length+alternatives},(_,i)=>i));
  t.diagnostic('双侧可透视 '+(ids.length-hidden)+'，至少一侧受限 '+hidden+'，最大假体误差 '+maxProfile.toFixed(5)+' cc，最大体表残差 '+maxSurface.toFixed(5)+' cc');
});

test('仅填写部分超声层时，已测值完整保留并按层计算受载下限',()=>{
  const run=fields=>evaluate({...curve,values:{...curve.values,...fields}}).anatomy.left;
  const a=run({left_upper_gland:27,left_upper_retroFat:5});
  const layer=a.layers.upper;
  assert.equal(layer.known,32);
  assert.equal(layer.effective,32);
  assert.deepEqual(layer.partition,{skin:0,gland:27,fat:5});
  assert.equal(layer.loadedMin,layer.loaded);
  const b=run({left_medial_fat:10,left_medial_gland:6});
  const {Js,Jg,Jf}=b.mechanics;
  assert.ok(Math.abs(b.layers.medial.loadedMin-(6*Jg+10*Jf)/Js)<1e-9);
  assert.ok(b.layers.medial.loaded>b.layers.medial.loadedMin);
  const c=run({left_lower_skin:1,left_lower_fat:3,left_lower_retroFat:0,left_lower_gland:0});
  assert.equal(c.layers.lower.effective,4);
  assert.equal(c.layers.lower.loadedMin,c.layers.lower.loaded);
});

test('预张力增加时，局部组织变薄、压力上升，壳体和术前体表保持原有体积',()=>{
  let previous;
  const before=evaluate({...curve,refs:{}});
  for (const left_skinTension of [0,25,50,75,100]) {
    const result=evaluate({...curve,values:{...curve.values,left_skinTension}});
    const {mechanics:m,layers,implant:g}=result.anatomy.left;
    assert.ok(Math.abs(shellVolume(g)-300)<.05);
    assert.ok(Buffer.from(result.buffer,meta.vertices*12).equals(Buffer.from(before.buffer)));
    assert.ok(layers.upper.loaded<layers.upper.effective);
    if (previous) {
      assert.ok(m.p>previous.p && m.T>previous.T);
      assert.ok(m.target<previous.target && m.shell.drop<previous.shell.drop);
    }
    previous=m;
  }
});

test('横纵腔隙和基底宽分别参与接触，单侧更改不传到对侧',()=>{
  const run=fields=>evaluate({...curve,values:{...curve.values,...fields}});
  const ref=run({}), m=ref.anatomy.left.mechanics;
  for (const [fields,tight] of [[{left_pocketWidth:92},true],[{left_pocketHeight:90},true],
    [{left_pocketHeight:145},false],[{left_pocketWidth:150},false],[{left_baseWidth:10},true]]) {
    const r=run(fields);
    const q=r.anatomy.left.mechanics;
    assert.ok(tight?q.p>m.p:q.p<m.p);
    assert.ok(tight?q.target<m.target:q.target>m.target);
    assert.ok(Math.abs(q.error)<.1);
    assert.deepEqual(r.anatomy.right,ref.anatomy.right);
    const a=new Float32Array(r.buffer),b=new Float32Array(ref.buffer);
    assert.notDeepEqual(a,b);
    for (const id of meta.patches.right[0]) for (let k=3*id;k<3*id+3;k++) assert.equal(a[k],b[k]);
  }
});

test('分区读数和成分估计分开，完整分层覆盖类型初值，筋膜与肌肉只记录',()=>{
  const run=(left,values={})=>evaluate({...curve,tissue:{left},values:{...curve.values,...values}}).anatomy.left;
  const gland=run('glandular'),fat=run('fatty');
  assert.ok(gland.mechanics.Vg>fat.mechanics.Vg && gland.mechanics.target>fat.mechanics.target);
  const fields={};
  for (const zone of ['medial','lateral','upper','lower'])
    for (const [part,value] of Object.entries({gland:10,skin:1.5,fat:5,retroFat:3.5})) fields['left_'+zone+'_'+part]=value;
  const a=run('fatty',fields),b=run('glandular',{...fields,left_upper_muscle:12,left_upper_fascia:4});
  assert.deepEqual(a.mechanics,b.mechanics);
  const layer=a.layers.upper;
  assert.deepEqual(layer.partition,{skin:1.5,gland:10,fat:8.5});
  assert.equal(layer.effective,20);
  assert.equal(layer.known,20);
  assert.ok(layer.loaded>0 && layer.loaded<20);
  assert.ok(Math.abs(20-layer.loaded)>20*(1-a.mechanics.Jf));
});

test('整体缩放、薄覆盖和极端腔隙保持数值有效，无法满足的包覆约束有明确标识',()=>{
  for (const fields of [{scale:-12},{scale:12},{left_pocketWidth:40,left_pocketHeight:40},
    {left_pocketWidth:220,left_pocketHeight:220},{left_upper_total:200,left_medial_total:200},
    {bust:85,under:80,left_tissueThickness:8}]) {
    const r=evaluate({...curve,values:{...curve.values,...fields},coverageModes:{left:'total'}});
    const {left:l,right}=r.anatomy;
    assert.ok(new Float32Array(r.buffer).every(Number.isFinite));
    assert.ok(Math.abs(increase(r)-l.mechanics.actual-right.mechanics.actual)<.02);
    if (fields.left_upper_total) assert.ok(l.implant.outOfBounds && l.implant.coverageConflict);
    for (const s of [l,right]) {
      const m=s.mechanics;
      if (Math.abs(m.error)>.1 || m.infeasible) assert.ok(s.implant.outOfBounds);
    }
  }
});

test('更改同一离线形状中的单款参数，另一款以及所有已确认网格逐点不变',()=>{
  const one='354-5001',other='324-5500';
  assert.equal(meta.febio.lookup[one],meta.febio.lookup[other]);
  const altered=createGeometryEditor({...meta,implantTuning:{...meta.implantTuning,[one]:{settling:1.25,roll:.86,spread:1.15}}});
  const match=c=>Buffer.from(altered(plan(c)).buffer).equals(Buffer.from(evaluate(plan(c)).buffer));
  assert.ok(!match(one));
  assert.ok(match(other));
  for (const code of new Set([...implantReview.first,...Object.keys(confirmed)])) assert.ok(match(code),code);
  for (const bad of [{bogus:{roll:1}},{[one]:{roll:Infinity}},{[one]:{group:1}},
    {[one]:{contact:1.26}},{[one]:{contact:-1}},{[one]:{contactFold:7}},
    {[one]:{foldBand:80}},{[one]:{foldPasses:1.5}}])
    assert.throws(()=>createGeometryEditor({...meta,implantTuning:bad}));
});

test('旧版确认全部失效，原六款与全目录使用相同的验收标准',()=>{
  assert.notEqual(previous.protocol,protocol);
  assert.deepEqual(previous.records.map(x=>x.code),[...implantReview.first]);
  assert.throws(()=>merge(previous));
  for (const item of previous.records) {
    const {code}=item;
    assert.notEqual(confirmed[code]?.protocol,previous.protocol);
    assert.deepEqual(audit[code].issues,[],code);
    assert.ok(audit[code].turns[2]<=30,code);
    const check=protect(meta,evaluate,{[code]:item})(plan(code));
    assert.ok(!check.restored);
    assert.equal(snapshot(meta,code,check).stamp,audit[code].stamp);
  }
});

test('新核对记录可还原，调校只影响对应型号，个人方案始终按实际输入计算',()=>{
  // Exercise future approvals with in-memory fixtures only.
  const records=implantReview.first.map(code=>{
    const {stamp,restStamp}=snapshot(meta,code,evaluate(plan(code)));
    return {code,stamp,restStamp,decision:'approved'};
  });
  const testBook=merge({protocol,records});
  for (const [code,lock] of Object.entries(testBook)) {
    const state=plan(code),result=evaluate(state);
    const frame=snapshot(meta,code,result);
    assert.ok(frame.eligible);
    assert.deepEqual(Buffer.from(frame.vertices.buffer),Buffer.from(lock.vertices,'base64'),code+' 原始坐标发生变化');
    assert.equal(frame.stamp,lock.stamp,code+' 需重新核对');
    assert.equal(lock.code,code);
    const modified=createGeometryEditor({...meta,implantTuning:{[code]:{settling:.65}}});
    const candidate=modified(state);
    assert.notDeepEqual(new Float32Array(candidate.buffer),new Float32Array(result.buffer));
    assert.deepEqual(restore(meta,candidate,lock).buffer,result.buffer);
    const safe=protect(meta,modified,testBook);
    assert.ok(safe(state).restored);
    assert.deepEqual(safe(state).buffer,result.buffer);
    const local=protect(meta,modified,{},new Map([[code,{...lock,decision:'approved'}]]));
    assert.deepEqual(local(state).buffer,result.buffer);
    const damaged=structuredClone(frame);
    damaged.vertices[3]+=.001;
    assert.throws(()=>restore(meta,result,damaged));
    const custom=plan(code);
    custom.values.left_pocketWidth=125;
    assert.deepEqual(safe(custom).buffer,modified(custom).buffer);
    assert.throws(()=>restore(meta,result,{...lock,baseline:'changed'}));
    assert.throws(()=>merge({protocol,records:[{decision:'approved',code,stamp:'wrong'}]}));
  }
  assert.deepEqual(merge({protocol,records:[{decision:'changes',code:'ERSM-125Q'}]}),confirmed);
});
