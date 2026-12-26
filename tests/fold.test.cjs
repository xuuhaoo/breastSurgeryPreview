const test=require('node:test');
const assert=require('node:assert/strict');
const {meta,evaluate}=require('../tools/model.cjs');
const {foldPlan,lowerArcs,checkProfiles}=require('./fold.cjs');

function arcs({buffer,guides,anatomy}) {
  return lowerArcs({v:new Float32Array(buffer),index:meta.indices,tape:guides[1].points,regions:anatomy});
}

// Identify the attached edges before the lower pole can cross the tape.
function crossing(v,y) {
  const [a,b]=meta.torsoEdges,edges=[];
  for (let i=0;i<a.length;i++) {
    const p=3*a[i],q=3*b[i];
    if ((v[p+1]>=y)!==(v[q+1]>=y)) edges.push([p,q]);
  }
  return edges;
}

// Integrate projected widths of the mesh section independently of the
// editor's hull and displayed (rounded) circumference.
function perimeter(v,y,edges) {
  const cut=edges.map(([p,q])=>{
    const t=(y-v[p+1])/(v[q+1]-v[p+1]);
    return [v[p]+t*(v[q]-v[p]),v[p+2]+t*(v[q+2]-v[p+2])];
  });
  let length=0;
  for (let i=0;i<256;i++) {
    const angle=i*Math.PI/256,c=Math.cos(angle),s=Math.sin(angle);
    const projection=cut.map(([x,z])=>x*c+z*s);
    length+=Math.max(...projection)-Math.min(...projection);
  }
  return 100*length*Math.PI/256;
}

const plan=foldPlan(5),soft=evaluate(plan),medium=evaluate(foldPlan(50));
const post=evaluate(foldPlan(5,'ERSF-625Q'));
const short=evaluate({values:{...plan.values,left_lowerLength:-50,right_lowerLength:-50}});
const native=new Float32Array(evaluate({values:{...plan.values,bust:null,under:null}}).buffer);
const attached=crossing(native,soft.guides[1].points[0][1]);

test('低丰满度与大围度并用时，两条围线符合网格实际截面，胸廓以外保留原体型',()=>{
  for (const [bust,under] of [[109,89],[110,90]]) {
    const result=evaluate({values:{...plan.values,bust,under}}),v=new Float32Array(result.buffer);
    assert.deepEqual(result.measurements[0],[bust,under]);
    for (const [i,target] of [bust,under].entries()) {
      const {points}=result.guides[i],y=points[0][1];
      const actual=perimeter(v,y,i?attached:crossing(v,y));
      assert.ok(Math.abs(actual-target)<.05,target+' cm，网格实测 '+actual);
      const tape=points.reduce((sum,[x,,z],j)=>{
        const [u,,w]=points[(j+1)%points.length];
        return sum+100*Math.hypot(x-u,z-w);
      },0);
      assert.ok(Math.abs(tape-actual)<.01,'围线与网格截面不符');
    }
    for (let p=0;p<v.length;p+=3) {
      const y=meta.template[p+1];
      if (meta.torsoStrength[p/3] && y>.88 && y<1.41) continue;
      for (let k=p;k<p+3;k++) assert.equal(v[k],native[k],'胸廓外顶点 '+p/3);
    }
  }
});

test('同下围改变上围、支撑、下缘延伸或植入时，附着边、下围线和背腰固定',()=>{
  const fixed=new Set(attached.flat()),v=new Float32Array(soft.buffer);
  for (const [ids] of Object.values(meta.patches))
    assert.ok(ids.some(id=>fixed.has(3*id)),'未取到胸前附着边');
  const larger=evaluate({values:{...plan.values,bust:110}});
  for (const result of [larger,medium,short,post]) {
    assert.deepEqual(result.guides[1],soft.guides[1]);
    const w=new Float32Array(result.buffer);
    for (let p=0;p<v.length;p+=3) {
      if (!fixed.has(p) && meta.template[p+2]>0 && meta.template[p+1]>1.04) continue;
      for (let k=p;k<p+3;k++) assert.equal(w[k],v[k],'附着边或背腰顶点 '+p/3);
    }
  }
  for (const result of [medium,short,post]) assert.deepEqual(result.measurements[0],soft.measurements[0]);
  assert.equal(post.measurements[1][1],soft.measurements[0][1]);
  assert.ok(Buffer.from(post.buffer,soft.buffer.byteLength).equals(Buffer.from(soft.buffer)));
});

test('双侧自由下缘呈圆弧，减弱支撑和延长下极都能使下缘下移，植入后仍有弧度',()=>{
  const low=arcs(soft),retracted=arcs(short);
  checkProfiles(low,arcs(medium),arcs(post));
  for (const [i,row] of low.entries())
    assert.ok(Number.isFinite(retracted[i][2]) && row[2]<retracted[i][2]-1,'下缘延伸失效');
  for (const {implant,mechanics} of Object.values(post.anatomy))
    assert.ok(!implant.outOfBounds && Math.abs(mechanics.error)<.1,'ERSF-625Q 植入未生效');
});
