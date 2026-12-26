// One selected side must leave the unoperated side at its actual unloaded
// position. Verify both orientations across the complete standard catalogue.
const assert=require('node:assert/strict');
const {meta,evaluate,implantReview:r,audit}=require('../tools/model.cjs');
const {clearance,increase}=require('../tools/volume-check.cjs');
const {controlShape,shapeFailures}=require('../tools/shape-check.cjs');
const reference=evaluate({...r.plan(''),refs:{}});
const native=new Float32Array(reference.buffer);
let count=0,hidden=0,maxVolume=0;
for (const code of r.order(meta.catalog)) {
  const paired=evaluate(r.plan(code));
  const both=new Float32Array(paired.buffer,0,meta.vertices*3);
  for (const side of ['left','right']) {
    const plan=r.plan(code);
    plan.refs={[side]:code};
    const result=evaluate(plan);
    const region=result.anatomy[side];
    const tag=code+' '+side;
    const v=new Float32Array(result.buffer,0,meta.vertices*3);
    assert.deepEqual(new Float32Array(result.buffer,meta.vertices*12),native,tag+' 术前面变化');
    assert.deepEqual(shapeFailures(controlShape(meta,result,false,side),{unilateral:side,control:true}),[],tag);
    // Include the extended contact band and check that every vertex
    // outside it stays identical to rest, even on the contralateral rim.
    const changed=new Set(meta.patches[side][0].concat(region.mechanics.contactFit?.extra??[]));
    for (let id=0;id<meta.vertices;id++) {
      const expected=changed.has(id) ? both : native;
      for (let k=3*id;k<3*id+3;k++) if (v[k]!==expected[k])
        assert.fail(tag+' 模型受对侧影响，顶点 '+id);
    }
    assert.equal(!region.implant.outOfBounds,audit[code].visible.includes(side),tag+' 可见性变化');
    if (!region.implant.outOfBounds) assert.ok(clearance(result.buffer,region).covered,tag+' 包覆不足');
    else hidden++;
    const error=Math.abs(increase(result)-region.mechanics.actual);
    assert.ok(error<.001 && Math.abs(region.mechanics.error)<.1,tag+' 体积差');
    maxVolume=Math.max(maxVolume,error);
    count++;
  }
}
assert.equal(count,1016);
assert.equal(hidden,0);
console.log(count+' 组单侧输入，未植入侧逐点不变。'+hidden+' 组受限，封闭体积最大残差 '+maxVolume.toExponential(3)+' cc');
