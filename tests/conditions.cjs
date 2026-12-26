// Deliberately asymmetric combinations. Reversing the assignments catches
// dependence on the underlying left/right triangles and on processing order.
const {meta,implantReview}=require('../tools/model.cjs');
const sizes=new Map(meta.catalog.flatMap(g=>g.sizes.map(row=>[row[0],row])));
function condition(code,kind,reverse=false) {
  const plan=implantReview.plan(code);
  const [,,w,h]=sizes.get(code);
  const pair={
    tension:[{skinTension:0},{skinTension:100}],
    pocket:[{pocketWidth:.85*w,pocketHeight:.92*h},{pocketWidth:1.15*w,pocketHeight:1.08*h}],
    tissue:[{tissueThickness:8,support:0},{tissueThickness:48,support:100}]
  }[kind];
  const sides=reverse?['right','left']:['left','right'];
  for (const [i,side] of sides.entries()) for (const [key,value] of Object.entries(pair[i]))
    plan.values[side+'_'+key]=value;
  return {plan,sides};
}
module.exports={condition};
