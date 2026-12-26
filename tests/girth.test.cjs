// Run with node --test tests/girth.test.cjs. Use the same packed model as the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {gunzipSync} = require('node:zlib');

const load = (file, key) => runInNewContext(readFileSync(join(__dirname, '..', file), 'utf8')+'\n'+key);
const meta = JSON.parse(gunzipSync(Buffer.from(load('assets/model/body.js', 'bodyArchive'), 'base64')));
meta.catalog = load('assets/catalog/catalog.js', 'implantCatalog');
meta.shape = load('assets/model/shape.js', 'shapeModel');
meta.febio = JSON.parse(gunzipSync(Buffer.from(load('assets/model/febio.js', 'febioArchive'), 'base64')));
meta.implantTuning = load('assets/model/implant-tuning.js','implantTuning');
const {createGeometryEditor,implantSection,implantProfile} = runInNewContext(
  ['model/mechanics.js','model/tissue.js','model/contact.js','model/geometry.js'].map(name=>readFileSync(join(__dirname,'..',name),'utf8')).join('\n')+
  '\n({createGeometryEditor,implantSection,implantProfile})');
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

test('胸廓和胸前两次拟合叠加后，极端输入也不会使三角面相对初始体型翻转', () => {
  function normal(v,a,b,c) {
    const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
    const u=v[c]-v[a],w=v[c+1]-v[a+1],h=v[c+2]-v[a+2];
    return [y*h-z*w,z*u-x*h,x*w-y*u];
  }
  for (const [values,bust,under] of [
    [{body_000:-1.1,body_001:-.4},80,50],
    [{body_000:1.1,body_001:-.5},105,65],
    [{...curve,left_outward:8,right_projection:10,left_lift:3,left_upper:8,right_lower:-2,waist:10,back:3},150,110]
  ]) {
    const start=new Float32Array(evaluate({values}).buffer);
    const result=evaluate({values:{...values,bust,under}});
    assert.ok(result.limited);
    const end=new Float32Array(result.buffer);
    for (let i=0;i<meta.indices.length;i+=3) {
      const a=3*meta.indices[i],b=3*meta.indices[i+1],c=3*meta.indices[i+2];
      const [x,y,z]=normal(start,a,b,c),[u,w,h]=normal(end,a,b,c);
      assert.ok(x*u+y*w+z*h>0,'围度 '+bust+'/'+under+' 面 '+i/3);
    }
  }
});

const frontAt=require('./front.cjs').frontAt.bind(null,meta);

test('形态归零后恢复原方案，改变形态时植入预览保留术前网格', () => {
  const values={...curve,bust:100,under:80,left_projection:5}, refs={left:'ERSD-300Q'};
  const original=Buffer.from(evaluate({values,refs}).buffer);
  const edited={...values,left_poleBalance:55,left_roundness:40,right_lateralBias:-45,right_lowerLength:60};
  const base=Buffer.from(evaluate({values:edited}).buffer);
  const {buffer,anatomy}=evaluate({values:edited,refs});
  assert.ok(!anatomy.left.implant.outOfBounds);
  assert.equal(buffer.byteLength,2*base.length);
  assert.ok(Buffer.from(buffer,base.length).equals(base));
  assert.ok(!Buffer.from(buffer,0,base.length).equals(base));
  assert.ok(!original.subarray(base.length).equals(base));

  const reset={...values,left_poleBalance:0,left_roundness:0,right_lateralBias:0,right_lowerLength:0,
    left_shapeDetail:0,right_shapeDetail:100};
  assert.ok(Buffer.from(evaluate({values:reset,refs}).buffer).equals(original));
});

test('固定上下围时四个形态参数分别改变上下极、圆润度、内外侧与下缘', () => {
  const values={...curve,bust:100,under:80};
  const ref=evaluate({values}), original=new Float32Array(ref.buffer);
  const [x,y]=ref.anatomy.left.nipple, fold=ref.guides[1].points[0][1];
  // An extended lower pole can hang across the tape. Check the actual
  // chest-wall edges at the fold independently of that extra surface.
  const [a,b]=meta.torsoEdges, fixed=new Set();
  assert.ok(Math.abs(section(ref.buffer,fold).perimeter-80)<.05);
  for (let i=0;i<a.length;i++) {
    const p=3*a[i],q=3*b[i];
    if ((original[p+1]>=fold)===(original[q+1]>=fold)) continue;
    fixed.add(p); fixed.add(q);
  }
  // Keep the same sampling locations across edits, even if the marker moves.
  for (const [key,profile] of [
    ['poleBalance',z=>z(0,.035)-z(0,-.035)],
    ['roundness',z=>(z(.035,0)+z(-.035,0)+z(0,.035)+z(0,-.035))/4-z(0,0)],
    ['lateralBias',z=>z(.035,0)-z(-.035,0)],
    ['lowerLength',z=>z(0,-.05)]
  ]) {
    const [low,high]=[-80,80].map(amount=>{
      const {buffer,guides,measurements}=evaluate({values:{...values,['left_'+key]:amount}});
      assert.deepEqual([...measurements[0]],[100,80]);
      const {perimeter}=section(buffer,guides[0].points[0][1]);
      assert.ok(Math.abs(perimeter-100)<.05,key+' '+amount+' 上围 '+perimeter);
      assert.deepEqual(guides[1],ref.guides[1]);
      const v=new Float32Array(buffer);
      for (const p of fixed) assert.deepEqual(v.subarray(p,p+3),original.subarray(p,p+3));
      return profile((dx,dy)=>frontAt(v,x+dx,y+dy));
    });
    assert.ok(high-low>.001,key+' 轮廓变化 '+(high-low)*1000+' mm');
  }
});

test('形态参数同时到达极值时仍能拟合 5 cm 围差', () => {
  for (const under of [70,80,90]) for (const roundness of [-100,100]) {
    const bust=under+5, values={...curve,bust,under};
    for (const s of ['left','right']) {
      values[s+'_poleBalance']=-100;
      values[s+'_lateralBias']=-100;
      values[s+'_lowerLength']=100;
      values[s+'_roundness']=roundness;
    }
    const {buffer,guides,measurements}=evaluate({values});
    assert.deepEqual([...measurements[0]],[bust,under]);
    assert.ok(Math.abs(section(buffer,guides[0].points[0][1]).perimeter-bust)<.05);
  }
});

test('未输入围度时单侧形态与隐式细化只影响该侧，默认细化为 100%', () => {
  const original=new Float32Array(evaluate({values:curve}).buffer);
  for (const side of ['left','right']) {
    const values={...curve,[side+'_roundness']:75,[side+'_poleBalance']:-60};
    const full=new Float32Array(evaluate({values}).buffer);
    const coarse=new Float32Array(evaluate({values:{...values,[side+'_shapeDetail']:0}}).buffer);
    assert.ok(Buffer.from(evaluate({values:{...values,[side+'_shapeDetail']:100}}).buffer).equals(Buffer.from(full.buffer)));
    const patch=new Set(meta.patches[side][0]);
    let correction=0,change=0;
    for (let i=0;i<full.length;i++) {
      if (patch.has(Math.floor(i/3))) {
        change=Math.max(change,Math.abs(coarse[i]-original[i]));
        correction=Math.max(correction,Math.abs(full[i]-coarse[i]));
      } else {
        assert.equal(coarse[i],original[i]);
        assert.equal(full[i],original[i]);
      }
    }
    assert.ok(change>.001 && correction>.00001,side+' 主形态或细化未生效');
  }
});

test('乳头参考位置有柔和弧顶，下极比等距的上极更饱满', () => {
  for (const [bust,under] of [[100,80],[120,90]]) {
    const {buffer,anatomy}=evaluate({values:{...curve,bust,under}});
    const v=new Float32Array(buffer);
    for (const {nipple:[x,y]} of Object.values(anatomy)) {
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
    const {buffer,anatomy,measurements}=evaluate({values,refs:{left}});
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
    coverageModes:{left:'total'}};
  const a=evaluate({...settings,refs:{right:'ERSD-300Q'}});
  const b=evaluate({...settings,refs:{left:'ERSC-440Q',right:'ERSD-300Q'}});
  assert.equal(b.anatomy.left.implant.outOfBounds,true);
  assert.equal(b.anatomy.left.implant.coverageConflict,true);
  assert.ok(!b.anatomy.right.implant.outOfBounds);
  assert.deepEqual(a.anatomy.right.implant,b.anatomy.right.implant);
  const v=new Float32Array(a.buffer), w=new Float32Array(b.buffer);
  for (const id of meta.patches.right[0]) {
    for (let k=0;k<3;k++) assert.equal(v[3*id+k],w[3*id+k]);
  }
});

test('双侧宽底盘的内缘均在体表内，后处理另一侧时不回拉已校验的网格', () => {
  const values={...curve,bust:85,under:80};
  for (const code of ['354-4009','354-4509']) {
    const pair=evaluate({values,refs:{left:code,right:code}});
    const v=new Float32Array(pair.buffer);
    for (const side of ['left','right']) {
      const {sign,implant:m}=pair.anatomy[side];
      assert.ok(!m.outOfBounds);
      const one=new Float32Array(evaluate({values,refs:{[side]:code}}).buffer);
      for (const id of meta.patches[side][0]) {
        for (let k=3*id;k<3*id+3;k++) assert.equal(v[k],one[k],code+' '+side+' 顶点 '+id);
      }
      for (const h of [-.1,0,.1,.2]) for (const u of [.9,.96,.98,.99,.999,1]) {
        const row=implantSection(m,h);
        const x=-sign*u*row.width*m.width/2000, y=h*m.height/2000;
        const z=m.projection/1000*(.09+.91*row.front*(1-u*u)**m.exponent);
        const d=y*Math.sin(m.pitch)+z*Math.cos(m.pitch);
        const skin=frontAt(v,m.x+x*Math.cos(m.yaw)+d*Math.sin(m.yaw),
          m.y+y*Math.cos(m.pitch)-z*Math.sin(m.pitch));
        assert.ok(skin>m.z-x*Math.sin(m.yaw)+d*Math.cos(m.yaw));
      }
    }
  }
});

test('完整目录的每个型号都使用匹配的离线接触解，重力向下且受支撑影响', () => {
  const {version,n,depths,moduli,lookup,profiles,fields,metrics}=meta.febio;
  assert.match(version,/^4\.13\./);
  assert.deepEqual(depths,[8,20,48,74,100]);
  assert.deepEqual(moduli,[6,11,18]);
  assert.equal(profiles[0],null);
  const codes=new Set();
  for (const group of meta.catalog) for (const row of group.sizes) {
    codes.add(row[0]);
    assert.deepEqual(profiles[lookup[row[0]]],{...implantProfile(group,row)});
  }
  assert.equal(codes.size,508);
  assert.deepEqual(new Set(Object.keys(lookup)),codes);
  const block=depths.length*moduli.length, center=3*n*(n+1);
  assert.equal(fields.length,profiles.length*block);
  assert.equal(fields.length,metrics.cases);
  assert.ok(metrics.minJ>0 && metrics.maxVolumeChange<.06 && metrics.maxMeanGap<=2);
  for (const [i,row] of fields.entries()) {
    assert.equal(row.length,3*(n+1)*(2*n+1));
    assert.ok(row.every(Number.isInteger));
    if (i<block) {
      assert.ok(row[center+1]<0);
      if (i%moduli.length) assert.ok(row[center+1]>fields[i-1][center+1]);
    } else assert.ok(row[center+2]>0);
  }
});

test('自动定位随围度、支撑和植入后的弧顶变化，输入零偏移仍保留', () => {
  const values={...curve,bust:85,under:80};
  const small=evaluate({values});
  const normal=evaluate({values:{...values,bust:100}});
  const soft=evaluate({values:{...values,bust:100,left_support:0}});
  const firm=evaluate({values:{...values,bust:100,left_support:100}});
  assert.deepEqual(soft.measurements[0],firm.measurements[0]);
  assert.ok(soft.anatomy.left.nipple[1]<firm.anatomy.left.nipple[1]-.004);
  for (const s of ['left','right']) {
    const [x,y]=small.anatomy[s].nipple, [u,v]=normal.anatomy[s].nipple;
    assert.ok(Math.abs(x-u)>.005 && Math.abs(y-v)>.005);
  }
  const refs={left:'ERSD-300Q',right:'334-1203'};
  const result=evaluate({values,refs}), skin=new Float32Array(result.buffer);
  let tape=0;
  for (const side of Object.values(result.anatomy)) {
    const [x,y]=side.previewNipple;
    assert.ok(y>side.nipple[1]+.003);
    tape+=y/2;
    const tip=frontAt(skin,x,y);
    for (const dy of [-.02,.02]) assert.ok(tip>frontAt(skin,x,y+dy));
  }
  assert.ok(Math.abs(section(result.buffer,tape).perimeter-result.measurements[1][0])<.055);
  const manual=evaluate({values:{...values,left_nippleX:0,left_nippleY:0},refs}).anatomy.left;
  assert.deepEqual(manual.nipple,manual.center);
  assert.equal(manual.previewNipple,undefined);
});

test('自测仅提供单侧预览初值，默认 20 mm，分区记录和手调值独立', () => {
  const values={...curve,bust:100,under:80}, refs={left:'ERSD-300Q'};
  const original=evaluate({values,refs});
  assert.equal(original.anatomy.left.tissueThickness,20);
  const fold=evaluate({values:{...values,left_selfFold:4},refs});
  assert.ok(Buffer.from(fold.buffer).equals(Buffer.from(original.buffer)));
  const estimate=evaluate({values:{...values,left_selfFold:3},refs}).anatomy;
  assert.equal(estimate.left.tissueThickness,15);
  assert.equal(estimate.right.tissueThickness,20);
  assert.ok(Object.values(estimate.left.layers).every(l=>l.known==null && l.effective===15));
  assert.equal(evaluate({values:{...values,left_selfFold:1}}).anatomy.left.tissueThickness,8);
  const manual=evaluate({values:{...values,left_selfFold:3,left_tissueThickness:27,
    left_upper_total:9,left_upper_gland:3,left_upper_retroFat:0,left_upper_muscle:7},
    refs,coverageModes:{left:'total'}}).anatomy.left;
  assert.equal(manual.layers.upper.effective,12);
  assert.equal(manual.layers.lower.effective,27);
});

test('小围差不再出现第二个上胸隆起，覆盖较厚时形状差异减弱', () => {
  const values={...curve,bust:85,under:80};
  const {buffer,anatomy}=evaluate({values});
  const v=new Float32Array(buffer), [a,b]=meta.torsoEdges;
  let last=Infinity;
  for (let h=.075;h<=.17;h+=.005) {
    const y=anatomy.left.under+h;
    let maxZ=-Infinity;
    for (let j=0;j<a.length;j++) {
      const p=3*a[j],q=3*b[j];
      if ((v[p+1]>=y)===(v[q+1]>=y)) continue;
      const f=(y-v[p+1])/(v[q+1]-v[p+1]);
      maxZ=Math.max(maxZ,v[p+2]+f*(v[q+2]-v[p+2]));
    }
    assert.ok(Number.isFinite(maxZ) && maxZ<=last+.0002);
    last=maxZ;
  }
  for (const bust of [85,100]) {
    const differences=[];
    for (const left_tissueThickness of [8,20,48]) {
      const upper=[];
      for (const left of ['ERSD-300Q','334-1203','ERSC-440Q']) {
        const obj=evaluate({values:{...values,bust,left_tissueThickness},refs:{left}});
        const {center:[cx,cy],implant}=obj.anatomy.left;
        assert.ok(!implant.outOfBounds);
        upper.push(frontAt(new Float32Array(obj.buffer),cx+.014,cy+.055));
      }
      assert.ok(upper[2]>upper[0] && upper[0]>upper[1]);
      differences.push(upper[0]-upper[1]);
    }
    assert.ok(differences[2]<.85*Math.min(differences[0],differences[1]));
  }
});

// Intersect a vertical ray with the downward-facing skin. This checks
// the underside independently of the shading, guides and nipple decals.
test('植入后下缘形成双侧圆弧，最低点位于下围附着处前方', () => {
  function below(v,x,z,under) {
    let bottom=Infinity;
    for (let i=0;i<meta.indices.length;i+=3) {
      const a=3*meta.indices[i], b=3*meta.indices[i+1], c=3*meta.indices[i+2];
      if (Math.abs(v[a+1]-under)>.15) continue;
      const dx=x-v[a], dz=z-v[a+2];
      const ux=v[b]-v[a], uz=v[b+2]-v[a+2], vx=v[c]-v[a], vz=v[c+2]-v[a+2];
      const det=ux*vz-uz*vx;
      if (det<=0) continue;
      const u=(dx*vz-dz*vx)/det, w=(ux*dz-uz*dx)/det;
      if (u<0 || w<0 || u+w>1) continue;
      bottom=Math.min(bottom,(1-u-w)*v[a+1]+u*v[b+1]+w*v[c+1]);
    }
    assert.ok(Number.isFinite(bottom));
    return (bottom-under)*1000;
  }
  const refs={left:'ERSF-500Q',right:'ERSF-500Q'};
  for (const dims of [{},{bust:90,under:70},{bust:100,under:80},{bust:85,under:80}]) {
    const values={...curve,...dims}, pre=evaluate({values}), result=evaluate({values,refs});
    assert.deepEqual(result.guides[1],pre.guides[1]);
    assert.deepEqual(result.measurements[0],pre.measurements[0]);
    assert.equal(result.measurements[1][1],pre.measurements[0][1]);
    assert.ok(Buffer.from(result.buffer,12*meta.vertices).equals(Buffer.from(pre.buffer)));
    const v=new Float32Array(result.buffer,0,3*meta.vertices);
    for (const {center:[cx],sign,under,implant,previewNipple,mechanics} of Object.values(result.anatomy)) {
      assert.ok(!implant.outOfBounds);
      // The shallow support now lies under the tissue. A horizontal ray
      // on its medial side could sample the abdomen instead of the breast.
      // Follow the tilted transverse plane at a fixed normal depth.
      const height=(u,d)=>{
        const z=mechanics.inset ? (d-u*sign*Math.sin(implant.yaw))/Math.cos(implant.yaw) : d;
        return below(v,cx+sign*(12+u)/1000,implant.z+z/1000,under);
      };
      const low=height(0,32);
      assert.ok(height(-40,32)>low+6 && height(40,32)>low+6);
      if (dims.bust===85) {
        // A shallow envelope must retain the curve above and below
        // its apex even when several triangles share a fixed edge.
        const z=dy=>frontAt(v,cx+sign*.006,under+dy/1000)-implant.z;
        assert.ok(low<7 && z(30)>.060 && z(90)>.065);
        const [x,y]=previewNipple;
        for (const h of [-.02,.02]) assert.ok(frontAt(v,x,y)>frontAt(v,x,y+h));
      } else {
        assert.ok(low<0 && height(0,6)>low+1.5 && height(0,60)>low+4);
      }
    }
  }
});

test('对侧换成超大规格不改变本侧的体表或透视可见性', () => {
  const values={...curve,bust:85,under:80};
  for (const side of ['left','right']) {
    const other=side==='left'?'right':'left';
    const single=evaluate({values,refs:{[side]:'ERSF-500Q'}});
    // Include the former limit case as well as a still-restricted product.
    for (const [code,blocked] of [['ERSC-725Q',false],['ERSF-775Q',true]]) {
      const pair=evaluate({values,refs:{[side]:'ERSF-500Q',[other]:code}});
      assert.equal(!!pair.anatomy[other].implant.outOfBounds,blocked);
      assert.ok(!pair.anatomy[side].implant.outOfBounds);
      const v=new Float32Array(single.buffer), w=new Float32Array(pair.buffer);
      for (const id of meta.patches[side][0]) {
        for (let k=3*id;k<3*id+3;k++) assert.equal(v[k],w[k]);
      }
    }
  }
});

// Trace both silhouettes of the original triangles, independently of
// lighting, normal smoothing and the denser display mesh. The eye and
// target match the desktop chest camera. Distances below are in mm.
test('外上缘折角回归，水平每 1° 扫一圈，俯仰从 −90° 至 90° 每 15° 一档', () => {
  const weights=new Float32Array(meta.vertices);
  for (const [ids,w] of Object.values(meta.patches)) ids.forEach((id,i)=>weights[id]=w[i]);
  const members=new Set(), edges=[];
  for (let j=0;j<meta.indices.length;j+=3) for (let k=0;k<3;k++) {
    const p=meta.indices[j+k], q=meta.indices[j+(k+1)%3];
    if (p>q || !(weights[p] || weights[q])) continue;
    members.add(p); members.add(q);
    edges.push(p,q);
  }
  const ids=[...members], x=new Float64Array(meta.vertices), y=x.slice(), z=x.slice();
  const N=601, edge=new Float64Array(2*N), distance=edge.slice(), source=new Int32Array(2*N);
  const eye=550/.49, d=8;
  for (const [bust,under,code,t] of [[90,70,'ERSF-500Q',20],[85,80,'ERSF-500Q',20],
       [85,80,'ERSC-440Q',20],[85,80,'334-1203',20],
       [85,80,'ERSF-355Q',8],[100,80,'ERSC-440Q',20],[120,90,'ERSC-440Q',20]]) {
    const {buffer,anatomy}=evaluate({values:{...curve,bust,under,left_tissueThickness:t,right_tissueThickness:t},
      refs:{left:code,right:code}});
    const v=new Float32Array(buffer), check=new Uint8Array(meta.vertices);
    for (const {implant:m} of Object.values(anatomy)) assert.ok(!m.outOfBounds,code);
    for (const id of ids) {
      const {implant:m,sign,mechanics}=v[3*id]>0?anatomy.left:anatomy.right;
      const dx=v[3*id]-m.x, dy=v[3*id+1]-m.y, dz=v[3*id+2]-m.z;
      const axial=Math.sin(m.yaw)*dx+Math.cos(m.yaw)*dz;
      const u=2000*sign*(Math.cos(m.yaw)*dx-Math.sin(m.yaw)*dz)/m.width;
      const h=2000*(Math.cos(m.pitch)*dy+Math.sin(m.pitch)*axial)/m.height;
      // Keep the previous skin-based region of interest. Moving the
      // support under the skin must not add the stationary axillary fold.
      const forward=Math.cos(m.pitch)*axial-Math.sin(m.pitch)*dy-mechanics.inset/1000;
      check[id]=weights[id]>=.04 && u>=.2 && h>.18 && Math.hypot(u,h)<=1.4 && forward>.001;
    }
    const limit=bust===85?15:19;
    let count=0;
    for (const pitch of [-90,-75,-60,-45,-30,-15,0,15,21,30,45,60,75,90]) for (let yaw=0;yaw<360;yaw++) {
      const a=yaw*Math.PI/180, b=pitch*Math.PI/180;
      const c=Math.cos(a), s=Math.sin(a), up=Math.cos(b), tilt=Math.sin(b);
      for (const id of ids) {
        const u=v[3*id]*1000, h=v[3*id+1]*1000-1242, w=v[3*id+2]*1000-75;
        const depth=s*u+c*w;
        z[id]=up*depth+tilt*h;
        const scale=eye/(eye-z[id]);
        x[id]=(c*u-s*w)*scale;
        y[id]=300+(up*h-tilt*depth)*scale;
      }
      edge.fill(-Infinity);
      for (let j=0;j<edges.length;j+=2) {
        const p=edges[j], q=edges[j+1];
        const lo=Math.max(0,Math.ceil(Math.min(y[p],y[q])));
        const hi=Math.min(N,Math.ceil(Math.max(y[p],y[q])));
        for (let k=lo;k<hi;k++) {
          const f=(k-y[p])/(y[q]-y[p]), w=x[p]+f*(x[q]-x[p]);
          for (let i=k;i<2*N;i+=N) {
            const side=i<N?w:-w;
            if (side<=edge[i]) continue;
            edge[i]=side;
            source[i]=f<.5?p:q;
            distance[i]=z[p]+f*(z[q]-z[p]);
          }
        }
      }
      // From slightly above, a second bulge can have no sharp corner.
      // Test each outer-to-lower arc against the chord across the recess.
      if (code==='ERSF-500Q' && under===70 && pitch===21 && yaw===0) {
        for (const center of [300,N+300]) {
          for (let i=center-78;i<=center-34;i++) {
            const dip=(edge[i-14]+edge[i+14])/2-edge[i];
            assert.ok(Number.isFinite(dip) && dip<1,'外侧弧线回凹 '+dip+' mm');
          }
        }
      }
      for (let i=d;i<2*N-d;i++) {
        if (!check[source[i]] || i%N<d || i%N>=N-d || !Number.isFinite(edge[i-d]+edge[i]+edge[i+d])) continue;
        // An occlusion crossing or a near-horizontal tangent does not
        // measure one continuous segment of the lateral breast surface.
        const l=distance[i-d]-distance[i], r=distance[i+d]-distance[i];
        if (Math.max(Math.abs(l),Math.abs(r))>20 || Math.abs(l+r)>12 || v[3*source[i-d]]*v[3*source[i+d]]<0) continue;
        const left=edge[i]-edge[i-d], right=edge[i+d]-edge[i];
        const t0=Math.atan2(left,d), t1=Math.atan2(right,d);
        if (Math.abs(t0+t1)>1.72) continue;
        const turn=(t0-t1)*180/Math.PI*2*d/(Math.hypot(left,d)+Math.hypot(right,d));
        if (turn>limit || turn< -33) assert.fail([code,bust,under,yaw,pitch,turn].join(' / '));
        count++;
      }
    }
    assert.ok(count>10000,code+' 可见轮廓样本不足');
  }
});
