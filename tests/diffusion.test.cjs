const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {meta,evaluate,createGeometryEditor,standingMechanics,tissueDiffusion:d,implantReview:r,
  implantSection,implantBend}=require('../tools/model.cjs');
const {increase,clearance}=require('../tools/volume-check.cjs');
const {measureShape,shapeFailures,controlShape}=require('../tools/shape-check.cjs');
const {rimPlan}=require('./conditions.cjs');
const fixtures=require('./fixtures/bad-shapes.json');

const near=(a,b,tol=1e-8)=>assert.ok(Number.isFinite(a) && Math.abs(a-b)<tol,a+' ≠ '+b);
function single(code,values={},side='left') {
  const state=r.plan(code);
  state.refs={[side]:code};
  Object.assign(state.values,values);
  return state;
}

test('不规则网格扩散守恒三个分量的面积积分，不穿过固定点或不连通的边界',()=>{
  const points=Float64Array.from([0,0,0, .00001,0,0, .012,.001,0, .021,0,.002, .030,.005,0, .031,.005,0]);
  const area=[1,7,3,4,3,1],free=[true,true,true,false,true,true];
  const graph=[[1],[0,2],[1,3],[2,4],[3,5],[4]];
  const start=Float64Array.from([8,-5,1, 0,-2,1, 1,-1,1, 3,3,3, 0,0,0, 0,0,0]);
  const integral=(v,k)=>area.reduce((sum,a,i)=>sum+a*v[3*i+k],0);
  for (const heat of [1,100,864]) {
    const v=d.transport({heat},points,start,graph,area,1000,free);
    for (let k=0;k<3;k++) near(integral(v,k),integral(start,k));
    assert.ok(v[0]<8 && v[0]>0 && v[3]>0 && v[6]>0);
    for (const i of [0,3,6]) {
      assert.ok(v[i]>=0 && v[i]<=8 && v[i+1]>=-5 && v[i+1]<=-1);
      near(v[i+2],1);
    }
    assert.deepEqual(v.slice(9),start.slice(9));
    assert.equal(start[0],8);
  }
});

test('双组分扩散核在改变张力、腔隙和扩散程度后仍只分配压缩后的组织量',()=>{
  for (const code of ['ERSD-300Q','ERSC-725Q','354-1708']) {
    let previous;
    for (const spread of [0,35,49,50,51,65,100]) {
      const plan=single(code,{left_spread:spread,left_upper_gland:10,left_upper_fat:6});
      const region=evaluate(plan).anatomy.left;
      const m=region.mechanics,f=m.diffusion;
      const scale=f.heat/(Math.min(24,Math.max(2,m.transfer))**2);
      assert.ok(scale>.75 && scale<1.25);
      if (spread===50) near(scale,1);
      if (spread===51 || spread===49) near((scale-1)/(spread/100-.5),1,.001);
      assert.ok(f.parts[0].x2<f.parts[1].x2 && f.parts[0].y2<f.parts[1].y2);
      for (const [i,part] of f.parts.entries()) {
        const integral=part.peak*Math.PI*Math.sqrt(part.x2*part.y2)/1000;
        near(integral,i===0?m.Vg*m.Jg:m.Vf*m.Jf);
      }
      // Independently integrate the combined finite kernel and its
      // wider tails. An extra copy of the tissue or a missing 1/4 fails.
      const hx=Math.sqrt(f.parts[1].x2)/8,hy=Math.sqrt(f.parts[1].y2)/8;
      let integral=0;
      for (let x=-64;x<=64;x++) for (let y=-64;y<=64;y++)
        integral+=d.thickness(f,f.cx+x*hx,f.cy+y*hy)-f.skin;
      near(integral*hx*hy/1000,m.Vg*m.Jg+m.Vf*m.Jf,.0001);
      near(d.density(f,f.cx,f.cy),1);
      assert.ok(d.density(f,f.cx+50,f.cy)<1);
      const peak=d.thickness(f,f.cx,f.cy);
      if (previous) {
        assert.ok(f.heat>previous.heat && peak<previous.peak);
        near(m.target,previous.target);
      }
      previous={heat:f.heat,peak,target:m.target};
    }
  }
  const response=values=>evaluate(single('ERSD-300Q',values)).anatomy.left.mechanics.diffusion;
  assert.ok(response({left_skinTension:100}).heat>response({left_skinTension:0}).heat);
  assert.ok(response({left_pocketWidth:135}).rx2>response({left_pocketWidth:95}).rx2);
});

// Count the production calls, without instrumentation in the shipped page.
// The wrappers also verify identity across the FE transfer and any retries.
function trace(state) {
  const source=file=>readFileSync(resolve(__dirname,'..',file),'utf8');
  const records=new Map(),active=[];
  const material={
    clearance:d.clearance,
    prepare(region,...args) {
      const field=d.prepare(region,...args);
      const row={side:region.sign>0?'left':'right',stages:[],density:0,cover:0,lateral:0};
      records.set(field,row);
      return field;
    }
  };
  for (const key of ['transport','relax','density','thickness','lateralMotion']) material[key]=(field,...args)=>{
    const record=records.get(field);
    assert.ok(record,'使用了另一侧或上次计算的扩散状态');
    if (key==='density') record.density++;
    else if (key==='thickness') record.cover++;
    else if (key==='lateralMotion') record.lateral++;
    else record.stages.push(key);
    return d[key](field,...args);
  };
  const solver=Function('tissueDiffusion','implantSection','implantBend',source('model/contact.js')+
    '\nreturn implantContact;')(material,implantSection,implantBend);
  const contact={fit(ctx){
    const record=records.get(ctx.mechanics.diffusion);
    record.stages.push(ctx.model.outOfBounds?'surface':'contact');
    const result=solver.fit(ctx);
    active.push(!!result);
    return result;
  }};
  const factory=Function('standingMechanics','tissueDiffusion','implantContact',source('model/geometry.js')+
    '\nreturn createGeometryEditor;')(standingMechanics,material,contact);
  const q=factory(meta)(state);
  for (const [field,row] of records) {
    assert.equal(field,q.anatomy[row.side].mechanics.diffusion);
    assert.ok(row.density>0);
  }
  return {q,active,records:Array.from(records.values())};
}

test('术前零次，普通、薄覆盖、联合接触和失败回退每个植入侧只扩散一次',()=>{
  const regular=['transport','relax'];
  const empty=r.plan('');
  empty.refs={};
  assert.deepEqual(trace(empty).records,[]);
  const mixed=r.plan('354-1708');
  mixed.refs.right='ERSD-300Q';
  const both=trace(mixed);
  assert.deepEqual(both.records.map(x=>[x.side,...x.stages]),
    [['left',...regular,'contact'],['right',...regular]]);
  assert.ok(both.records[0].cover>0 && both.q.anatomy.left.mechanics.contactFit.extra.length>0);
  assert.ok(both.records[0].lateral>0 && !both.records[1].lateral);
  assert.deepEqual(both.active,[true]);
  for (const region of Object.values(both.q.anatomy)) assert.ok(clearance(both.q.buffer,region).covered);
  const shallow=trace(single('ERSC-440Q',{bust:85,under:80},'right'));
  assert.deepEqual(shallow.records.map(x=>[x.side,...x.stages]),[['right',...regular]]);
  assert.ok(shallow.q.anatomy.right.shallow>0);
  const thick={left_tissueThickness:48,left_support:100};
  const loaded=trace(single('354-1708',thick));
  assert.deepEqual(loaded.records[0].stages,[...regular,'contact']);
  assert.deepEqual(loaded.active,[true]);
  const a=loaded.q.anatomy.left,m=a.mechanics;
  assert.ok(!a.implant.outOfBounds&&clearance(loaded.q.buffer,a).covered);
  assert.ok(m.diffusion.fraction>0&&m.diffusion.fraction<1);
  near(m.diffusion.parts[0].cc+m.diffusion.parts[1].cc,m.Vg*m.Jg+m.Vf*m.Jf);
  near(increase(loaded.q),m.target,.1);
  const restricted=trace(single('354-1708',{...thick,bust:90,under:70}));
  assert.deepEqual(restricted.records[0].stages,[...regular,'contact','surface']);
  assert.deepEqual(restricted.active,[false,true]);
  const {mechanics,implant}=restricted.q.anatomy.left;
  assert.ok(implant.outOfBounds && !mechanics.contactFit && mechanics.surfaceFit);
  near(increase(restricted.q),mechanics.target,.1);
  const measured=single('354-1708',{...thick,left_upper_total:100,left_medial_total:100});
  measured.coverageModes={left:'total'};
  const rejected=trace(measured);
  const failed=rejected.q.anatomy.left;
  assert.ok(failed.mechanics.diffusion.fraction<1);
  assert.ok(failed.implant.outOfBounds && failed.implant.coverageConflict);
  assert.ok(!failed.mechanics.surfaceFit);
  assert.deepEqual(rejected.records[0].stages,[...regular,'contact']);
});

test('薄覆盖外缘按局部层厚减弱曲率修正，不重做组织扩散或牺牲包覆与体积',()=>{
  const code='334-1509';
  const measured={right_upper_skin:1.5,right_upper_fat:9,right_upper_gland:7.5,right_upper_retroFat:2};
  for (const [thickness,readings,passes] of [[8,{},16],[14,{},8],[20,{},0],[48,{},0],[8,measured,0]]) {
    const state=single(code,{right_support:0,right_tissueThickness:thickness,...readings},'right');
    const {q,records,active}=trace(state);
    const a=q.anatomy.right,m=a.mechanics;
    assert.deepEqual(active,[true]);
    assert.deepEqual(records.map(x=>x.stages),[['transport','relax','contact']]);
    assert.equal(m.diffusion.rimPasses,passes);
    assert.ok(m.contactFit && !a.implant.outOfBounds && clearance(q.buffer,a).covered);
    near(increase(q),m.target,.1);
    near(m.diffusion.parts[0].cc,m.Vg*m.Jg);
    near(m.diffusion.parts[1].cc,m.Vf*m.Jf);
  }
});

test('深隆起的高凸外侧随支撑增强而减少额外松弛，胸骨侧不多算一次',()=>{
  for (const code of ['334-1259','334-1309','ERSC-725Q']) {
    const extra=[];
    for (const support of [0,50,100]) {
      const plan=rimPlan(code);
      plan.values.left_support=plan.values.right_support=support;
      const result=evaluate(plan);
      let volume=0;
      for (const region of Object.values(result.anatomy)) {
        const {mechanics:m,implant:g}=region;
        const {passes,axialPasses}=m.diffusion;
        assert.ok(axialPasses>=24 && axialPasses<=passes && passes<=48,code);
        assert.ok(!g.outOfBounds && clearance(result.buffer,region).covered,code);
        volume+=m.target;
      }
      const {passes,axialPasses}=result.anatomy.left.mechanics.diffusion;
      extra.push(passes-axialPasses);
      near(increase(result),volume,.1);
    }
    assert.ok(extra[0]>extra[1] && extra[1]>0 && extra[2]===0,code+' '+extra);
  }
});

test('两侧等宽附近连续，圆形和水滴假体略宽时外侧饱满且体积守恒',()=>{
  // The forward-lateral supporting plane measures the flank. A maximum
  // over X alone can pick a point on the arm or back of the thorax.
  function flank(result,side) {
    const {sign,implant:g}=result.anatomy[side];
    const skin=new Float32Array(result.buffer,0,3*meta.vertices);
    const a=70*Math.PI/180;
    let d=-Infinity;
    for (const id of meta.patches[side][0]) {
      const i=3*id;
      if (Math.abs(skin[i+1]-g.y)>.00055*g.height || skin[i+2]<g.z-.035) continue;
      d=Math.max(d,sign*skin[i]*Math.sin(a)+skin[i+2]*Math.cos(a));
    }
    return 1000*d;
  }
  // The 150 mm model takes a different route on the deeper torso.
  // Test both, plus a small shell, a low dome and a high profile.
  for (const [code,width,makePlan=r.plan] of [
    ['ERSF-775Q',150,rimPlan],['ERSF-775Q',150],['ERSD-300Q',115],['334-1203',120],
    ['ERSD-155Q',90],['ERSM-400Q',135],['SHPX415C',115],['ERSC-650Q',130],
    ['334-1459',145],['354-6007',154,r.widePlan]
  ]) {
    const make=extra=>{
      const state=makePlan(code);
      for (const side of ['left','right']) state.values[side+'_baseWidth']=(width-extra)/10;
      return evaluate(state);
    };
    const ref=make(0);
    const rest=q=>new Float32Array(q.buffer,12*meta.vertices);
    const last={left:0,right:0};
    for (const extra of [-.1,0,.1,2,5,10]) {
      const q=extra===0?ref:make(extra);
      const wide=makePlan===r.widePlan;
      const note=code+' Δ '+extra+' mm '+(wide?'宽体型':makePlan===rimPlan?'深峰':'默认');
      if (makePlan!==rimPlan)
        assert.deepEqual(shapeFailures(controlShape(meta,q,wide),{control:true,wide}),[],note);
      assert.deepEqual(rest(q),rest(ref),note+' 术前面');
      assert.equal(q.measurements[0][1],q.measurements[1][1],note+' 下围');
      let total=0;
      for (const side of ['left','right']) {
        const a=q.anatomy[side],m=a.mechanics,g=a.implant,field=m.diffusion;
        near(m.base,width-extra);
        assert.equal(g.width,width);
        assert.equal(g.projection,m.shell.projection);
        assert.equal(g.height,m.shell.height);
        assert.ok(!g.outOfBounds && !m.infeasible && Math.abs(m.error)<.1,note+' '+side);
        if (width===150) assert.ok(m.contactFit && !m.stop,note+' 等宽附近未完成联合求解');
        const ray=clearance(q.buffer,a);
        assert.ok(ray.covered && ray.gap>=3.999 && ray.strip>=3.999,note+' 包覆');
        total+=m.actual;
        assert.ok(field.lateralTravel>=0 && field.lateralTravel<=1.1*.045*width);
        if (extra<=0) {
          near(field.lateralTravel,0);
          near(field.rimTransfer,0);
          near(field.returnBand,0);
        }
        const delta=flank(q,side)-flank(ref,side);
        if (Math.abs(extra)<=.1) assert.ok(Math.abs(delta)<.1,note+' 外缘跳变 '+delta);
        else {
          assert.ok(delta>last[side]+.1 && delta<5,note+' 外缘变化 '+delta);
          last[side]=delta;
        }
      }
      near(increase(q),total,.001);
    }
  }
});

test('外缘位移受腔隙和局部受压厚度限制，固定边、内侧和对侧不接收额外位移',()=>{
  const make=(changes={})=>{
    const state=rimPlan('ERSF-775Q');
    Object.assign(state.values,{left_baseWidth:14.5},changes);
    return evaluate(state);
  };
  const standard=make(),field=standard.anatomy.left.mechanics.diffusion;
  const tight=make({left_pocketWidth:130});
  const thin=make({left_lateral_skin:1,left_lateral_gland:2,left_lateral_fat:2,left_lateral_retroFat:1});
  assert.ok(field.lateralTravel>0 && tight.anatomy.left.mechanics.diffusion.lateralTravel<field.lateralTravel);
  assert.ok(thin.anatomy.left.layers.lateral.loaded<d.clearance);
  near(thin.anatomy.left.mechanics.diffusion.lateralTravel,0);
  near(thin.anatomy.left.mechanics.diffusion.rimTransfer,0);
  near(thin.anatomy.left.mechanics.diffusion.returnBand,0);
  assert.ok(d.lateralMotion(field,.86,0,40,1)>0);
  for (const point of [[-.4,0,40,1],[.86,0,40,0],[.86,1.4,40,1],[.86,0,-15,1]])
    near(d.lateralMotion(field,...point),0);
  const equal=make({left_baseWidth:15});
  assert.deepEqual(equal.anatomy.right,standard.anatomy.right);
  const a=new Float32Array(equal.buffer),b=new Float32Array(standard.buffer);
  for (let p=0;p<3*meta.vertices;p+=3) if (a[p+3*meta.vertices]<=0)
    for (let j=p;j<p+3;j++) assert.equal(a[j],b[j],'右侧顶点 '+p/3);
});

test('弯曲前后同一截面的前后壁差不变，弧顶和轴向凸度保持',()=>{
  for (const code of ['354-1708','354-8007','ERSM-400Q','334-1409']) {
    const q=evaluate(r.plan(code));
    for (const {implant:m} of Object.values(q.anatomy)) {
      assert.ok(m.curve.outer>0);
      near(implantBend(m,0,-m.drop*m.height/2),0);
      for (const v of [-.8,-m.drop,0,.4,.85]) {
        const row=implantSection(m,v);
        for (const u of [-.98,-.4,0,.6,.99]) {
          const x=m.width*.5*row.width*u,y=m.height*.5*v;
          const front=m.projection*(.09+.91*row.front*(1-u*u)**m.exponent);
          const back=m.projection*.09*(1-row.rear*Math.sqrt(1-u*u));
          const shear=implantBend(m,x,y);
          const expected=(m.x*x<0?m.curve.inner:m.curve.outer)*(2*x/m.width)**2+
            m.curve.top*Math.max(0,v)**2;
          near(shear,expected);
          near((front-shear)-(back-shear),front-back);
        }
      }
    }
  }
});

test('回放旧截面和真实支持点时拦截连乳、两侧失衡、扁平和尖顶',()=>{
  for (const [label,{base,points,section,expected}] of Object.entries(fixtures)) {
    const crown=measureShape({samples:{base,points}});
    const errors=shapeFailures({...section,...crown});
    for (const key of expected) assert.ok(errors.includes(key),label+' 漏检 '+key);
  }
  for (const code of ['354-1708','354-8007','ERSM-400Q','THPX405C','ERSC-725Q','ERSF-625Q']) {
    const q=evaluate(r.plan(code));
    assert.deepEqual(shapeFailures(controlShape(meta,q),{control:true}),[],code);
  }
  assert.deepEqual(shapeFailures({}),['sampling']);
});

test('核对记录包括动态扩展区，双向切换时没有遗留位移或跨侧写入',()=>{
  const code='354-1708',plan=r.plan(code);
  const tuned={...meta.implantTuning,[code]:{}};
  const full=evaluate(plan),small=createGeometryEditor({...meta,implantTuning:tuned})(plan);
  const old=r.snapshot(meta,code,small),current=r.snapshot(meta,code,full);
  assert.ok(current.vertices.length>old.vertices.length);
  assert.deepEqual(new Float32Array(r.restore(meta,small,current).buffer),new Float32Array(full.buffer));
  assert.deepEqual(new Float32Array(r.restore(meta,full,old).buffer),new Float32Array(small.buffer));
  const wrong=structuredClone(current);
  wrong.anatomy.left.mechanics.contactFit.extra[0]=meta.patches.right[0][0];
  assert.throws(()=>r.restore(meta,small,wrong),/扩展区/);
});
