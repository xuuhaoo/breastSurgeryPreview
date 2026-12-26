const test=require('node:test');
const assert=require('node:assert/strict');
const {meta,evaluate,implantReview}=require('../tools/model.cjs');
const {enclosed,increase,clearance}=require('../tools/volume-check.cjs');
const {foldPlan}=require('./fold.cjs');
const size=3*meta.vertices;

// Follow a small cap on the actual mesh independently of the landmark
// solver. Looking slightly outward avoids picking the sternum instead of
// the crest on a shallow, inclined chest. Never use the marker as a seed.
function tip(result,side,loaded) {
  const v=new Float32Array(result.buffer,loaded?0:size*4,size);
  const {center:[cx,cy],sign}=result.anatomy[side];
  let sum=0,X=0,Y=0;
  for (const id of meta.patches[side][0]) {
    const i=3*id,x=sign*(v[i]-cx)*1000,y=(v[i+1]-cy)*1000;
    if (Math.abs(x)>65 || Math.abs(y)>55) continue;
    const w=Math.exp((v[i+2]*1000+.16*x-150)/1.6);
    sum+=w; X+=w*x; Y+=w*y;
  }
  return [X/sum,Y/sum];
}

function checkEdit(input,base,side,params) {
  const revised=structuredClone(input);
  const region=base.anatomy[side];
  for (const [key,value] of Object.entries(params)) revised.values[side+'_'+key]=value;
  const result=evaluate(revised);
  const tag=side+' '+JSON.stringify(params);
  assert.deepEqual(result.measurements[0],base.measurements[0],tag+' 术前围度');
  assert.deepEqual(result.guides[1],base.guides[1],tag+' 下围线');
  const before=new Float32Array(base.buffer),after=new Float32Array(result.buffer);
  const volumeChange=enclosed(after.subarray(size))-enclosed(before.subarray(size));
  assert.ok(Math.abs(volumeChange)<.001,tag+' 术前体积变化 '+volumeChange);
  // Test both the rest and loaded meshes, not just the visible surface.
  for (let i=0;i<before.length;i+=3) {
    if (before[i]*region.sign>=-.005) continue;
    if (after[i]!==before[i] || after[i+1]!==before[i+1] || after[i+2]!==before[i+2])
      assert.fail(tag+' 对侧发生变化 '+i/3);
  }
  const edited=result.anatomy[side];
  assert.ok(!edited.implant.outOfBounds && clearance(result.buffer,edited).covered,tag+' 包覆');
  assert.ok(Math.abs(edited.mechanics.error)<.1,tag+' 植入体积');
  const change=Object.values(result.anatomy).reduce((v,a)=>v+a.mechanics.actual,0);
  assert.ok(Math.abs(increase(result)-change)<.001,tag+' 闭合体积');
  return result;
}

const standard=implantReview.plan('ERSD-300Q');
const shallow=structuredClone(standard);
Object.assign(shallow.values,{bust:85,under:80});

test('从自动定位切到相同的手动坐标，不改变表面、围线或植入后的标记',()=>{
  for (const plan of [standard,shallow,foldPlan(5,'ERSF-625Q')]) {
    const base=evaluate(plan);
    const [x,y]=base.anatomy.left.auto;
    const manual=evaluate({...plan,values:{...plan.values,left_nippleX:x,left_nippleY:y}});
    assert.ok(Buffer.from(manual.buffer).equals(Buffer.from(base.buffer)));
    assert.deepEqual(manual.previewGuides,base.previewGuides);
    assert.deepEqual(manual.anatomy.left.manualMarker,base.anatomy.left.previewNipple);
  }
});

for (const [name,plan] of [['默认',standard],['浅隆起',shallow],['较低支撑',foldPlan(5,'ERSF-625Q')]]) {
  test(name+'双侧分别调节乳头、乳晕，术前与植入后的弧顶随动且守恒',()=>{
    const base=evaluate(plan);
    for (const side of ['left','right']) {
      const [x,y]=base.anatomy[side].auto;
      const edits=[
        [{nippleX:x+10},0,1],[{nippleX:x-10},0,-1],
        [{nippleY:y+10},1,1],[{nippleY:y-5},1,-1],
        [{areolaX:8},0,1],[{areolaY:8},1,1]
      ];
      for (const [params,axis,direction] of edits) {
        const result=checkEdit(plan,base,side,params);
        const delta=loaded=>direction*(tip(result,side,loaded)[axis]-tip(base,side,loaded)[axis]);
        const pre=delta(false),post=delta(true);
        const tag=side+' '+JSON.stringify(params)+' 位移 '+pre+' / '+post;
        if (params.areolaX || params.areolaY) {
          assert.deepEqual(result.anatomy[side].nipple,base.anatomy[side].nipple,tag);
          assert.ok(pre>1 && pre<3 && post>.25 && post<4,tag);
        } else {
          assert.ok(pre>(direction<0?3:5) && pre<11 && post>.5 && post<13,tag);
        }
      }
    }
  });
}

test('长距离斜向调节逐渐减小随动量，限制在本侧，不给植入侧增加额外体积',()=>{
  const base=evaluate(standard);
  for (const [x,y] of [[50,30],[-30,-30]]) {
    const result=checkEdit(standard,base,'left',{nippleX:x,nippleY:y});
    for (const loaded of [false,true]) {
      const initial=tip(base,'left',loaded);
      const [dx,dy]=tip(result,'left',loaded).map((v,i)=>v-initial[i]);
      assert.ok(dx*x>0 && dy*y>0 && Math.hypot(dx,dy)<27);
    }
  }
});
