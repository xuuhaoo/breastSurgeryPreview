// No output directory: every run checks fresh WebGL surfaces and neither
// reads a screenshot cache nor regenerates the expected audit or approvals.
const assert=require('node:assert/strict');
const {run}=require('../tools/audit-surfaces.cjs');
const {measure}=require('../tools/publish-audit.cjs');
const {audit,evaluate,implantReview:r}=require('../tools/model.cjs');
const {condition}=require('./conditions.cjs');
const mode=process.argv[2];
const side=['left','right'].includes(mode)?mode:undefined;
const asymmetric=['tissue','tension','pocket'].includes(mode);
if (mode&&!side&&!asymmetric) throw Error('未知复测条件 '+mode);
const variations=asymmetric ? code=>[false,true].map(reverse=>{
  const {plan,sides}=condition(code,mode,reverse);
  return {custom:plan,tag:mode+' '+sides.join('/')};
}) : undefined;

(async()=>{
  const verified=new Set();
  let angles=0;
  await run(null,[],(code,wide,record,variant)=>{
    const key=code+(wide?'-wide':'')+(variant?' '+variant:'');
    assert.ok(!verified.has(key),key);
    assert.equal(record.surface.views,648,key);
    angles+=record.surface.views;
    verified.add(key);
    if (asymmetric) {
      assert.ok(variant && !wide && record.eligible,key);
      assert.deepEqual(record.visible,['left','right'],key);
      assert.equal(record.gaps.length,2,key);
      assert.deepEqual(record.issues,[],key+' 分侧条件下的显示网格异常 '+JSON.stringify(record));
      assert.deepEqual(record.surface.measured,[96.9,76.9],key+' 术前围度改变');
      return;
    }
    if (side) {
      const tag=code+' '+side;
      assert.equal(wide,false,tag);
      assert.equal(record.eligible,audit[code].visible.includes(side),tag+' 透视状态改变');
      assert.equal(record.gaps.length,record.eligible?1:0,tag);
      assert.deepEqual(record.issues,[],tag+' 单侧细分表面或包覆异常 '+JSON.stringify(record));
      assert.deepEqual(record.surface.measured,[96.9,76.9],tag+' 术前围度改变');
      return;
    }
    const expected=wide?audit[code].wide:audit[code];
    assert.ok(expected,key+' 缺少审核记录');
    const result=evaluate(wide?r.widePlan(code):r.plan(code));
    const actual=measure(code,wide,record,result);
    const {tile,wide:alternate,...baseline}=expected;
    assert.deepEqual(actual,baseline,key+' 审核结果发生变化');
    assert.deepEqual(actual.issues,[],key+' 新增限制或图形警告');
  },{unilateral:side,variations});
  assert.equal(verified.size,asymmetric?1016:side?508:576);
  assert.equal(angles,verified.size*648);
  const label=asymmetric?'508 款分侧双向 '+mode:side?'508 款单侧 '+side:'508 款默认体型与 68 组宽体型';
  console.log(label+'已核对，共 '+angles+' 个投影视角');
})();
