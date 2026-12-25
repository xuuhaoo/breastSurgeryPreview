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
const evaluate = load('geometry.js', 'createGeometryEditor')(meta);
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
