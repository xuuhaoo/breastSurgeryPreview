// Deliberately asymmetric combinations. Reversing the assignments catches
// dependence on the underlying left/right triangles and on processing order.
const assert=require('node:assert/strict');
const {meta,implantReview,evaluate}=require('../tools/model.cjs');
const sizes=new Map(meta.catalog.flatMap(g=>g.sizes.map(row=>[row[0],row])));
const kinds=['tension','pocket','tissue','spread','composition'];
function condition(code,kind,reverse=false) {
  const plan=implantReview.plan(code);
  const [,,w,h]=sizes.get(code);
  const pair={
    tension:[{skinTension:0},{skinTension:100}],
    spread:[{spread:0},{spread:100}],
    composition:[{spread:35},{spread:65}],
    pocket:[{pocketWidth:.85*w,pocketHeight:.92*h},{pocketWidth:1.15*w,pocketHeight:1.08*h}],
    tissue:[{tissueThickness:8,support:0},{tissueThickness:48,support:100}]
  }[kind];
  const sides=reverse?['right','left']:['left','right'];
  if (kind==='composition') {
    plan.tissue[sides[0]]='glandular';
    plan.tissue[sides[1]]='fatty';
  }
  for (const [i,side] of sides.entries()) for (const [key,value] of Object.entries(pair[i]))
    plan.values[side+'_'+key]=value;
  return {plan,sides};
}
// Support and thickness affect the gravity-only solution too. Compare to
// the same plan without any implants, including the side assignment.
const topology=implantReview.checksum(meta.indices);
function unloaded(plan,kind) {
  const {measurements:[girth],buffer}=evaluate({...plan,refs:{}});
  assert.deepEqual(girth,[kind==='tissue'?96.7:96.9,76.9],kind+' 术前基准围度改变');
  assert.equal(buffer.byteLength,12*meta.vertices);
  return {girth,buffer,restStamp:topology+implantReview.checksum(new Float32Array(buffer),1e6)};
}
// Synthetic deeper torso with a measured base. Deliberately use the same
// rest surface across the width sweep, including both sides of equality.
function rimPlan(code,baseMM=150) {
  const plan=implantReview.plan(code);
  Object.assign(plan.values,{bust:109,under:89});
  for (const side of ['left','right']) {
    plan.values[side+'_baseWidth']=baseMM/10;
    plan.values[side+'_support']=5;
    plan.values[side+'_spread']=55;
    plan.tissue[side]='mixed';
  }
  return plan;
}
module.exports={condition,kinds,unloaded,rimPlan};
