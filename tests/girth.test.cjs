// Run with node --test tests/girth.test.cjs. Use the same packed model as the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {gunzipSync} = require('node:zlib');

const load = (file, key) => runInNewContext(readFileSync(join(__dirname, '..', file), 'utf8')+'\n'+key);
const meta = JSON.parse(gunzipSync(Buffer.from(load('assets/body.js', 'bodyArchive'), 'base64')));
meta.catalog = load('assets/catalog.js', 'implantCatalog');
const {createGeometryEditor,implantSection} = load('geometry.js', '({createGeometryEditor,implantSection})');
const evaluate = createGeometryEditor(meta);
const curve = {body_000:-1, body_001:1.4};

// Check actual mesh sections independently of the editor's convex hull.
// The integral of projected widths over a half turn is the perimeter.
function section(buffer, y) {
  const v = new Float32Array(buffer), [a,b] = meta.torsoEdges, cut = [];
  for (let i=0; i<a.length; i++) {
    const p=3*a[i], q=3*b[i];
    if ((v[p+1]>=y)===(v[q+1]>=y)) continue;
    const t=(y-v[p+1])/(v[q+1]-v[p+1]);
    cut.push([v[p]+t*(v[q]-v[p]), v[p+2]+t*(v[q+2]-v[p+2])]);
  }
  const span = projections => 100*(Math.max(...projections)-Math.min(...projections));
  let perimeter=0;
  for (let i=0; i<512; i++) {
    const angle=Math.PI*i/512, c=Math.cos(angle), s=Math.sin(angle);
    perimeter+=span(cut.map(([x,z])=>x*c+z*s))*Math.PI/512;
  }
  return {perimeter, width:span(cut.map(p=>p[0])), depth:span(cut.map(p=>p[1]))};
}

test('相同围差下，网格和两条围线分别符合绝对尺寸', () => {
  let previous;
  for (const [bust,under] of [[90,70],[100,80],[110,90],[95.6,75.4],[85,80]]) {
    const {buffer,guides,measurements}=evaluate({values:{...curve,bust,under}});
    assert.deepEqual([...measurements[0]],[bust,under]);
    for (const [i,target] of [bust,under].entries()) {
      const {points}=guides[i];
      const {perimeter}=section(buffer,points[0][1]);
      assert.ok(Math.abs(perimeter-target)<.05);
      const tape=points.reduce((length,[x,,z],j)=>{
        const [u,,w]=points[(j+1)%points.length];
        return length+100*Math.hypot(x-u,z-w);
      },0);
      assert.ok(Math.abs(tape-perimeter)<.01);
    }
    if (previous) assert.ok(!Buffer.from(buffer).equals(previous));
    previous=Buffer.from(buffer);
  }
});

test('可选截面尺寸、整体缩放和超限过渡', () => {
  const values={...curve,bust:100,under:80};
  for (const [chestWidth,chestDepth] of [[28,22],[30,20],[30],[undefined,19]]) {
    const {buffer,guides,measurements}=evaluate({values:{...values,chestWidth,chestDepth,scale:10}});
    const {width,depth}=section(buffer,guides[1].points[0][1]);
    assert.deepEqual([...measurements[0]],[100,80]);
    if (chestWidth) assert.ok(Math.abs(width-chestWidth)<.05);
    if (chestDepth) assert.ok(Math.abs(depth-chestDepth)<.05);
  }
  const a=evaluate({values:{...values,chestWidth:35}});
  const b=evaluate({values:{...values,chestWidth:35.1}});
  assert.ok(Math.abs(a.guides[1].width-b.guides[1].width)<.15);
  assert.deepEqual([...b.measurements[0]],[100,80]);
});

test('缺项或倒置时保持原体型，植入示意不修改术前网格', () => {
  const original=Buffer.from(evaluate({values:curve}).buffer);
  for (const pair of [{bust:90},{under:70},{chestWidth:29},{bust:80,under:80},{bust:70,under:80}]) {
    assert.ok(Buffer.from(evaluate({values:{...curve,...pair}}).buffer).equals(original));
  }
  const values={...curve,bust:100,under:80,left_projection:10,right_width:4};
  const base=evaluate({values});
  const preview=evaluate({values, refs:{left:meta.catalog[0].sizes[0][0]}});
  assert.deepEqual([...preview.measurements[0]],[100,80]);
  assert.equal(preview.measurements[1][1],80);
  assert.ok(Buffer.from(preview.buffer,base.buffer.byteLength).equals(Buffer.from(base.buffer)));
});

test('固定下围改变上围，只增加胸前的宽度和前凸，背部、侧胸壁和下围保持原位', () => {
  const a=evaluate({values:{...curve,bust:110,under:90}});
  const b=evaluate({values:{...curve,bust:120,under:90}});
  assert.deepEqual([...b.measurements[0]],[120,90]);
  assert.deepEqual(b.guides[1],a.guides[1]);
  const patch=new Set([...meta.patches.left[0],...meta.patches.right[0]]);
  const v=new Float32Array(a.buffer), w=new Float32Array(b.buffer);
  for (let p=0;p<v.length;p+=3) {
    if (patch.has(p/3) && meta.template[p+2]>.05) continue;
    assert.ok(v[p]===w[p] && v[p+1]===w[p+1] && v[p+2]===w[p+2], '顶点 '+p/3);
  }
  const first=section(a.buffer,a.guides[0].points[0][1]);
  const next=section(b.buffer,b.guides[0].points[0][1]);
  assert.ok(Math.abs(next.perimeter-120)<.05);
  assert.ok(next.width>first.width+2 && next.depth>first.depth+2);
});

// Intersect a front-view ray with the actual triangles, independently of the
// editor's tape, support estimate and implant-local clearance checks.
function frontAt(v,x,y) {
  let z=-Infinity;
  for (let i=0;i<meta.indices.length;i+=3) {
    const a=3*meta.indices[i], b=3*meta.indices[i+1], c=3*meta.indices[i+2];
    const dx=x-v[a], dy=y-v[a+1];
    const ux=v[b]-v[a], uy=v[b+1]-v[a+1], vx=v[c]-v[a], vy=v[c+1]-v[a+1];
    const det=ux*vy-uy*vx;
    if (det<=0) continue;
    const u=(dx*vy-dy*vx)/det, w=(ux*dy-uy*dx)/det;
    if (u<0 || w<0 || u+w>1) continue;
    z=Math.max(z,(1-u-w)*v[a+2]+u*v[b+2]+w*v[c+2]);
  }
  assert.ok(Number.isFinite(z));
  return z;
}

test('乳头参考位置有柔和弧顶，下极比等距的上极更饱满', () => {
  for (const [bust,under] of [[100,80],[120,90]]) {
    const {buffer,anatomy}=evaluate({values:{...curve,bust,under}});
    const v=new Float32Array(buffer);
    for (const {sign,center:[cx,y]} of Object.values(anatomy)) {
      const x=cx+sign*.015;
      const tip=frontAt(v,x,y);
      for (const dy of [-.02,.02]) {
        const rise=tip-frontAt(v,x,y+dy);
        assert.ok(rise>.001 && rise<.012);
      }
      assert.ok(frontAt(v,x,y-.03)>frontAt(v,x,y+.03));
    }
  }
});

test('同底盘提高凸度时支撑面不后退，透视前缘和预览体表都向前移动', () => {
  const values={...curve,bust:100,under:80};
  let anchor, lastTip=0, lastSurface=0;
  for (const [left,depth] of [['ERSM-245Q',28],['ERSD-300Q',39],['ERSF-355Q',47],['ERSC-440Q',57]]) {
    const {buffer,anatomy,measurements}=evaluate({values,refs:{left},planes:{left:'dual'}});
    const {implant:m,center:[cx,cy],under}=anatomy.left;
    assert.ok(!m.outOfBounds);
    assert.deepEqual([m.width,m.height,m.projection],[115,115,depth]);
    assert.equal(measurements[1][1],80);
    const {x,y,z,yaw,pitch}=m, pose=[x,y,z,yaw,pitch];
    anchor??=pose;
    assert.deepEqual(pose,anchor);
    const skin=new Float32Array(buffer,0,3*meta.vertices);
    const base=new Float32Array(buffer,3*meta.vertices*4);
    const high=cy+1.25*(cy-under);
    const lo=frontAt(base,x,under), hi=frontAt(base,x,high);
    for (const h of [-.05,0,.05]) {
      const wall=lo+(hi-lo)*(y+h-under)/(high-under);
      assert.ok(z+h*Math.tan(pitch)/Math.cos(yaw)>=wall-.001);
    }
    const b=-m.drop*m.height/2000;
    const axial=b*Math.sin(pitch)+depth/1000*Math.cos(pitch);
    const tip=z+Math.cos(yaw)*axial;
    const tipY=y+b*Math.cos(pitch)-depth/1000*Math.sin(pitch);
    assert.ok(frontAt(skin,x+Math.sin(yaw)*axial,tipY)>tip);
    const surface=frontAt(skin,cx+.015,cy);
    assert.ok(tip>lastTip+.006 && surface>lastSurface+.002);
    lastTip=tip;
    lastSurface=surface;
  }
});

test('同为 300 cc 的底宽、高度、凸度分别取自型号，圆形和水滴形在站立位有不同的上极', () => {
  const values={...curve,bust:100,under:80};
  const models=[];
  for (const [left,w,h,p] of [['ERSD-300Q',115,115,39],['ERSC-300Q',102.5,102.5,49],['334-1203',120,123,39]]) {
    const {anatomy,buffer}=evaluate({values,refs:{left}});
    const {implant:m,center:[x,y]}=anatomy.left;
    assert.ok(!m.outOfBounds);
    assert.deepEqual([m.width,m.height,m.projection],[w,h,p]);
    assert.ok(implantSection(m,-.5).front>implantSection(m,.5).front);
    assert.equal(implantSection(m,-m.drop).front,1);
    const v=new Float32Array(buffer);
    models.push({m,upper:frontAt(v,x+.015,y+.04),lower:frontAt(v,x+.015,y-.035)});
  }
  const [round,,anatomic]=models;
  assert.ok(round.m.drop>0 && round.m.drop<anatomic.m.drop);
  assert.equal(implantSection(round.m,.6).width,implantSection(round.m,-.6).width);
  assert.ok(implantSection(anatomic.m,.6).width<implantSection(anatomic.m,-.6).width);
  assert.ok(implantSection(round.m,.6).front>implantSection(anatomic.m,.6).front);
  assert.ok(round.upper>anatomic.upper && round.lower<anatomic.lower);
});

test('已知覆盖厚度无法容纳时只隐藏该侧透视，另一侧不受影响', () => {
  const settings={values:{...curve,bust:100,under:80,left_upper_total:200,left_medial_total:200},
    planes:{left:'dual'},coverageModes:{left:'total'}};
  const a=evaluate({...settings,refs:{right:'ERSD-300Q'}});
  const b=evaluate({...settings,refs:{left:'ERSC-440Q',right:'ERSD-300Q'}});
  assert.equal(b.anatomy.left.implant.outOfBounds,true);
  assert.ok(!b.anatomy.right.implant.outOfBounds);
  assert.deepEqual(a.anatomy.right.implant,b.anatomy.right.implant);
  const v=new Float32Array(a.buffer), w=new Float32Array(b.buffer);
  for (const id of meta.patches.right[0]) {
    for (let k=0;k<3;k++) assert.equal(v[3*id+k],w[3*id+k]);
  }
});
