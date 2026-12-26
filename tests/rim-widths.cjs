// Vary only the measured native base. Every shell, including the largest,
// must be realizable at the requested width on its reference torso.
const assert=require('node:assert/strict');
const {meta,evaluate,implantReview}=require('../tools/model.cjs');
const {increase,clearance}=require('../tools/volume-check.cjs');
const {controlShape,shapeFailures}=require('../tools/shape-check.cjs');

function flank(result,side) {
  const {sign,implant:g}=result.anatomy[side];
  const skin=new Float32Array(result.buffer,0,3*meta.vertices);
  const angle=70*Math.PI/180,nx=sign*Math.sin(angle),nz=Math.cos(angle);
  let support=-Infinity;
  for (const id of meta.patches[side][0]) {
    const p=3*id;
    if (Math.abs(skin[p+1]-g.y)>.00055*g.height || skin[p+2]<g.z-.035) continue;
    support=Math.max(support,nx*skin[p]+nz*skin[p+2]);
  }
  assert.ok(Number.isFinite(support));
  return support*1000;
}

const products=meta.catalog.flatMap(group=>group.sizes);
let checked=0,min=Infinity,max=-Infinity;
for (const [code,,width] of products) {
  const wide=width>150;
  const first={},last={};
  let rest;
  for (const extra of [0,2,5,10]) {
    const plan=(wide?implantReview.widePlan:implantReview.plan)(code);
    const tag=code+' 宽度差 '+extra+' mm';
    for (const side of ['left','right']) plan.values[side+'_baseWidth']=(width-extra)/10;
    const result=evaluate(plan);
    const raw=Buffer.from(result.buffer,12*meta.vertices);
    if (!extra) rest=Buffer.from(raw);
    assert.ok(rest.equals(raw),tag+' 术前网格');
    assert.deepEqual(shapeFailures(controlShape(meta,result,wide),{control:true,wide}),[],tag);
    let total=0;
    for (const side of ['left','right']) {
      const region=result.anatomy[side],m=region.mechanics,g=region.implant;
      const note=tag+' '+side;
      assert.ok(!g.outOfBounds && !m.infeasible && Math.abs(m.error)<.1,note+' 植入');
      assert.equal(g.width,width,note+' 假体底宽');
      assert.ok(Math.abs(m.base-width+extra)<.001,note+' 原生底宽');
      const ray=clearance(result.buffer,region);
      assert.ok(ray.covered && ray.gap>=3.999 && ray.strip>=3.999,note+' 包覆');
      total+=m.actual;
      const current=flank(result,side);
      if (!extra) first[side]=current;
      else {
        const change=current-first[side];
        assert.ok(current>last[side] && change<5,note+' 外缘斜向变化 '+change);
        if (extra===10) {min=Math.min(min,change);max=Math.max(max,change);}
      }
      last[side]=current;
    }
    assert.ok(Math.abs(increase(result)-total)<.001,tag+' 闭合体积');
    checked++;
  }
}
assert.equal(checked,2032);
console.log(checked+' 组相对底宽检查通过，宽 10 mm 的外缘斜向变化为 '+min.toFixed(2)+' 至 '+max.toFixed(2)+' mm');
