// These stress tests never create approvals or change the standard review.
const assert=require('node:assert/strict');
const {meta,implantReview,evaluate}=require('../tools/model.cjs');
const {increase,clearance}=require('../tools/volume-check.cjs');
const {controlShape,shapeFailures}=require('../tools/shape-check.cjs');
const {condition,kinds,unloaded}=require('./conditions.cjs');
let count=0,largest=0,gap=Infinity;
for (const code of implantReview.order(meta.catalog)) {
  for (const kind of kinds) for (const reverse of [false,true]) {
    const {plan,sides}=condition(code,kind,reverse);
    const result=evaluate(plan);
    const [left,right]=sides.map(s=>result.anatomy[s]);
    const label=code+' '+kind+' '+sides.join(' / ');
    assert.ok(new Float32Array(result.buffer).every(Number.isFinite),label);
    const before=unloaded(plan,kind);
    assert.deepEqual(result.measurements[0],before.girth,label+' 术前围度');
    assert.ok(Buffer.from(result.buffer,12*meta.vertices).equals(Buffer.from(before.buffer)),label+' 术前网格');
    const {mechanics:a}=left,{mechanics:b}=right;
    if (kind==='pocket') assert.ok(a.p>b.p,label);
    if (kind==='tension') assert.ok(a.p<b.p,label);
    if (kind==='spread'||kind==='composition') assert.ok(a.diffusion.heat<b.diffusion.heat,label);
    if (kind==='composition') {
      assert.ok(Math.abs(a.Vg/(a.Vg+a.Vf)-.75)<1e-10,label+' 腺体为主');
      assert.ok(Math.abs(b.Vg/(b.Vg+b.Vf)-.25)<1e-10,label+' 脂肪为主');
    }
    if (kind==='tissue') assert.ok(left.layers.upper.loaded<right.layers.upper.loaded,label);
    for (const region of [left,right]) {
      assert.ok(!region.implant.outOfBounds,label+' 受限');
      assert.ok(Math.abs(region.mechanics.error)<.1,label+' 单侧体积');
      const {Vg,Vf,Jg,Jf,diffusion}=region.mechanics;
      const retained=diffusion.parts.reduce((sum,part)=>sum+part.cc,0);
      assert.ok(Math.abs(retained-(Vg*Jg+Vf*Jf))<1e-8,label+' 组织扩散前后体积');
      const check=clearance(result.buffer,region);
      assert.ok(check.covered&&check.gap>=3.999&&check.strip>=3.999,label+' 包覆');
      gap=Math.min(gap,check.gap,check.strip);
    }
    const diff=Math.abs(increase(result)-a.actual-b.actual);
    assert.ok(diff<.001,label);
    assert.deepEqual(shapeFailures(controlShape(meta,result),{asymmetric:true,control:true}),[],label);
    largest=Math.max(largest,diff);
    count++;
  }
}
assert.equal(count,5080);
console.log('分侧敏感度复算 '+count+' 组通过，最小间隙 '+gap.toFixed(3)+' mm，最大封闭体积差 '+largest.toExponential(3)+' cc');
