const test=require('node:test');
const assert=require('node:assert/strict');
const {meta,implantReview:r,evaluate}=require('../tools/model.cjs');
const {enclosed,increase}=require('../tools/volume-check.cjs');
const {projectionFailures}=require('../tools/contour-check.cjs');
const frontAt=require('./front.cjs').frontAt.bind(null,meta);
const curve={body_000:-1,body_001:1.4};
const rows=[[null,null],[96.9,76.9],[100,80],[90,70],[110,90],[95,80],[105,80]];

test('截图机位能独立检出球面采样之间的折角、内侧平台和双峰',()=>{
  const medial=[-88,-85,-82].flatMap(pitch=>[-1,1].map(sign=>({
    pitch,sign,at:94,peak:50,profile:Array.from({length:128},(_,i)=>50-((i-94)/15)**2)
  })));
  const oblique=[-1,1].flatMap(sign=>[[42,-20],[39,-20],[45,-20],[42,-15],[42,-25]]
    .map(([yaw,pitch])=>({yaw:sign*yaw,pitch,max:10,count:60})));
  const report={medial,oblique};
  assert.deepEqual(projectionFailures(report),[]);
  // 334-1506, right thin cover. The 648-direction sweep alone passed.
  oblique[9].max=15.635322413274846;
  assert.match(projectionFailures(report)[0],/42° \/ -25° 轮廓转角/);
  oblique[9].max=10;
  medial[0].profile.fill(42,40,76);
  medial[1].profile[50]-=5;
  assert.deepEqual(projectionFailures(report),['-88° -1 内侧平台','-88° 1 弧顶内侧双峰']);
  assert.deepEqual(projectionFailures({medial,oblique:oblique.slice(1)}),['sampling']);
});

// These are regression bounds for the synthetic model only. Intersect real
// triangles, independently of the spline or mesh vertices used by the editor.
test('术前中线贴近估计胸壁，内侧持续升向弧顶，围度和闭合体积守恒',()=>{
  for (const [bust,under] of rows) {
    const values=bust?{...curve,bust,under}:curve;
    const result=evaluate({values}), v=new Float32Array(result.buffer);
    const label=bust?bust+'/'+under:'默认曲线';
    assert.deepEqual(result.measurements[0],bust?[bust,under]:[96.9,76.9],label);
    assert.ok(result.material,label);
    assert.ok(Math.abs(enclosed(v)-enclosed(result.material))<.001,label+' 组织体积');
    const fold=result.guides[1].points[0][1];
    const top=(result.anatomy.left.center[1]+result.anatomy.right.center[1])/2+.09;
    const lo=frontAt(v,0,fold),hi=frontAt(v,0,top);
    for (const height of [-20,0,20]) {
      const y=result.guides[0].points[0][1]+height/1000;
      const wall=1000*(lo+(hi-lo)*(y-fold)/(top-fold));
      const z=x=>1000*frontAt(v,x/1000,y);
      const mid=z(0);
      const id=label+' 截面 '+height+' mm';
      assert.ok(mid>=wall-.5 && mid<=wall+5,id+' 中线悬空或凹陷');
      assert.ok(Math.abs(z(10)-z(-10))<2,id+' 中线两侧不连续');
      for (const sign of [-1,1]) {
        const p=[0,10,20,30,40,50,60,70].map(x=>z(sign*x));
        assert.ok(p.slice(1).every((h,i)=>h>p[i]+.15),id+' 内侧反折或双峰');
        assert.ok(p[6]-p[4]>4,id+' 内侧平台');
        assert.ok(p[7]-mid>30,id+' 胸骨上方连成一片');
      }
    }
  }
});

test('选入 ERSF-625Q 后，分屏术前面、四区定位和原始术前面一致',()=>{
  for (const [bust,under] of rows.slice(0,5)) {
    const plan=r.plan('ERSF-625Q');
    if (bust) Object.assign(plan.values,{bust,under});
    const before=evaluate({...plan,refs:{}}),pair=evaluate(plan);
    const preop=new Float32Array(pair.buffer,meta.vertices*12);
    assert.deepEqual(preop,new Float32Array(before.buffer));
    assert.deepEqual(pair.measurements[0],before.measurements[0]);
    assert.equal(pair.measurements[0][1],pair.measurements[1][1]);
    let total=0;
    for (const region of Object.values(pair.anatomy)) {
      for (const [name,{p}] of Object.entries(region.layers))
        assert.deepEqual(region.sites[name],[...preop.slice(p,p+3)]);
      total+=region.mechanics.actual;
    }
    assert.ok(Math.abs(increase(pair)-total)<.001);
  }
});
