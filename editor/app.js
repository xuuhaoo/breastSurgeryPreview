'use strict';

const $ = id => document.getElementById(id);
const icons = {
  undo:'M4 10h10a6 6 0 010 12h-2M4 10l6-6m-6 6 6 6',
  redo:'M20 10H10a6 6 0 000 12h2M20 10l-6-6m6 6-6 6',
  book:'M12 6c-3-2-6-2-10-2v15c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2v15',
  compare:'M12 2v20M8 5H3v14h5m8 0h5V5h-5',
  folder:'M3 6a2 2 0 012-2h5l2 3h7a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 10h18',
  down:'M5 9l7 7 7-7',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  save:'M4 3h13l4 4v14H3V3h1m3 0v6h9V3m-9 18v-8h10v8',
  reset:'M3 4v6h6M3.5 10A8.7 8.7 0 112 15',
  whole:'M9.5 4a2.5 2.5 0 105 0 2.5 2.5 0 10-5 0M3 8l6 1 1 5-2 8m13-14-6 1-1 5 2 8m-6-8h4',
  neck:'M9 2v5c0 3-7 3-7 7v5m13-17v5c0 3 7 3 7 7v5M6 13l4 1m8-1-4 1',
  chest:'M8 2C8 7 2 4 2 10m14-8c0 5 6 2 6 8M5 9c0 3-3 3-1 7 2 3 7 1 7-1m8-6c0 3 3 3 1 7-2 3-7 1-7-1M5 17l1 5m13-5-1 5',
  waist:'M5 2c0 5 2 6 1 10s-3 5-3 10M19 2c0 5-2 6-1 10s3 5 3 10M5 15q7 8 14 0M12 11v1',
  hips:'M6 2c0 6-3 6-3 12l1 8m14-20c0 6 3 6 3 12l-1 8M3 14c0 5 9 4 9-1 0 5 9 6 9 1m-9 0v8',
  arms:'M8 12l-1-8a1.5 1.5 0 013-.3l1 7V3a1.5 1.5 0 013 0l.2 8 1-6a1.5 1.5 0 013 .4l-1 7 1.4-4a1.4 1.4 0 012.7.8l-2.4 9q-1 4-6 4-4 0-6-3l-4-6q-1-3 2-2l3 3z',
  legs:'M7 2C4 8 7 9 8 11l-1 7-4 3h7l2-10 1-5m0 5 2 8-1 2h6l-2-3-1-8c2-3 1-5 1-8',
  solid:'M3 12a9 9 0 1018 0 9 9 0 10-18 0m4-1a5.6 5.6 0 015-5',
  wire:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M3 17l9-15 9 15H3',
  points:'M4 4h1m6 0h1m6 0h1M4 12h1m6 0h1m6 0h1M4 20h1m6 0h1m6 0h1',
  focus:'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5m5-4a4 4 0 108 0 4 4 0 10-8 0',
  plus:'M4 12h16M12 4v16', minus:'M4 12h16',
  expand:'M4 10V4h6M4 4l6 6m10-6h-6m6 0v6m0-6-6 6M4 14v6h6m-6 0 6-6m4 6h6v-6m0 6-6-6',
  orbit:'M5 8c-7 3-3 9 6 9s14-5 8-9m0 0v4m0-4 4 1M9 6v6l3 2 3-2V6l-3-2z',
  mouse:'M5 9a7 7 0 0114 0v6a7 7 0 01-14 0zm7-3v4'
};
const icon = key => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[key] + '"/></svg>';
document.querySelectorAll('[data-icon]').forEach(i => i.innerHTML = icon(i.dataset.icon));

const canvas = $('viewer');
const stage = $('stage');
const settings = $('settings');
// The labels, numeric fields and 3D guides share one sRGB palette.
const measureColors=['mint','amber','missing'].map(name=>
  parseInt(getComputedStyle(document.documentElement).getPropertyValue('--measure-'+name).trim().slice(1),16));
const initial = {values:{body_000:-1, body_001:1.4}, refs:{}, tissue:{}, coverageModes:{}, markers:{}};
let state = structuredClone(initial);
const chestSteps={before:'术前调整',implant:'选择假体',result:'效果呈现'};
const preopGroups={measure:'测量与组织',shape:'胸型调整',coverage:'覆盖厚度',landmarks:'乳头乳晕'};
let step='before', preop='measure', inspectionSide='left', girths, hasImplants=false;
let guideMode = 'tape', showMeasurementLines = true, tapePaths, previewTapePaths, anatomy;
let shapeControl, showShapeGuides = true;
const beforeOnly = () => !comparing && step==='before';
let part = 'chest', side = 'both', evaluate;
let meta, current, reference, renderer, camera, orbit, scene, ground;
let display = 'solid', comparing = false, focused = false, spinning = false;
let xray=false, implantView;
let shadowCamera, shadowScene, homeDistance, dirty = true, noticeTimer;
let dragUntil=0;
const past = [], future = [];
const pressed = (button, active) => button.setAttribute('aria-pressed', String(active));

function notify(text, persistent = false) {
  clearTimeout(noticeTimer);
  $('message').hidden = false;
  $('message').textContent = text;
  if (!persistent) noticeTimer = setTimeout(() => $('message').hidden = true, 2600);
}
function errorNotice(error) {
  console.error(error);
  notify(error.message || '网格加载失败，请刷新重试', true);
}

function refresh(precomputed) {
  try {
    const result = precomputed??evaluate(state);
    const {buffer,measurements} = result;
    ({guides:tapePaths,anatomy} = result);
    previewTapePaths=result.previewGuides;
    const coords = new Float32Array(buffer);
    const count = meta.vertices * 3;
    hasImplants = coords.length > count;
    // Products with identical control vertices can have different reviewed
    // fold transitions. Invalidate the display mesh on either kind of change.
    const passes={};
    for (const s of ['left','right']) {
      const region=anatomy[s];
      passes[s]=region.mechanics ? region.mechanics.recipe.foldPasses+Number(region.shallow>0) : 0;
      if (current.foldPasses?.[s]!==passes[s]) current.pending=dirty=true;
    }
    const bands=[anatomy.left,anatomy.right].map(a=>a.mechanics?.recipe.foldBand??21).join();
    if (current.foldBands!==bands) current.pending=dirty=true;
    current.foldBands=bands;
    current.foldPasses=passes;
    setVertices(current,coords.subarray(0,count));
    if (hasImplants) setVertices(reference,coords.subarray(count));
    girths=measurements;
    updateLandmarks();
    showMeasurements();
    drawMeasurements();
    if (!$('status').classList.contains('ready')) $('message').hidden=true;
    $('status').className = 'ready';
    $('status').textContent = result.restored?'已载入锁定网格':'本地运行中';
    $('export').disabled = false;
  } catch (error) {
    $('status').className = '';
    $('status').textContent = '更新失败';
    $('export').disabled = true;
    errorNotice(error);
  }
}

// Locate both types of marker on the correct surface before subdivision.
// Each mark then follows its own material face during mesh refinement.
function updateLandmarks() {
  const base=hasImplants?reference:current;
  const p=base.geometry.attributes.position.array;
  const ray=new THREE.Raycaster();
  ray.ray.direction.set(0,0,-1);
  const triangle=new THREE.Triangle(), bary=new THREE.Vector3();
  for (const v of [current,reference]) {
    v.anchors.clear();
    for (const mark of v.solid.material.uniforms.marks.value) mark.w=0;
  }
  for (const s of ['left','right']) {
    const region=anatomy[s], sign=region.sign;
    const mode=state.markers[s]??'both';
    const offset=(k,fallback=0)=>(state.values[s+'_'+k]??fallback)/1000;
    const cx=region.center[0];
    // Offsets are physical millimetres even when the mannequin is scaled
    // down. Limit only the displayed marker to the front of this torso.
    const skinX=(requested,y)=>{
      const [a,b]=meta.torsoEdges;
      let outer=0;
      for (let i=0;i<a.length;i++) {
        const j=3*a[i], k=3*b[i];
        if ((p[j+1]>=y)===(p[k+1]>=y)) continue;
        const t=(y-p[j+1])/(p[k+1]-p[j+1]);
        if (p[j+2]+t*(p[k+2]-p[j+2])>0)
          outer=Math.max(outer,sign*(p[j]+t*(p[k]-p[j])));
      }
      return sign*THREE.MathUtils.clamp(sign*requested,.002,outer-.002);
    };
    const [requested,y]=region.nipple;
    const x=skinX(requested,y);
    region.nipple=[x,y];
    region.markerLimit=x!==requested ? {nipple:(x-cx)*sign*1000} : null;
    const edge=Math.max(...tapePaths[1].points.map(q=>sign*q[0]));
    region.foldX=sign*Math.min(sign*x,edge-.005);
    if (mode==='none') continue;
    // Concentric marks share a surface hit and its material coordinates.
    const centered=mode==='both' && !offset('areolaX') && !offset('areolaY');
    for (const [index,kind] of ['areola','nipple'].entries()) {
      if (index && centered) break;
      if (mode!==kind && mode!=='both') continue;
      let mx=x, my=y;
      if (!index) {
        const dx=sign*offset('areolaX'), dy=offset('areolaY');
        mx+=dx;
        my+=dy;
        // At a narrowing edge, clipping X by itself can reverse an outward
        // adjustment. Shorten the requested vector without rotating it.
        if (skinX(mx,my)!==mx) {
          let lo=0, hi=1;
          for (let i=0;i<10;i++) {
            const t=(lo+hi)/2;
            if (skinX(x+t*dx,y+t*dy)===x+t*dx) lo=t;
            else hi=t;
          }
          mx=x+lo*dx;
          my=y+lo*dy;
          (region.markerLimit??={}).areola=[lo*dx*sign*1000,lo*dy*1000];
        }
      }
      ray.ray.origin.set(mx,my,1);
      let hit=ray.intersectObject(base.surface,false)[0];
      for (const v of hasImplants?[reference,current]:[current]) {
        const loaded=region.manualMarker??region.previewNipple;
        if (v===current && loaded) {
          const [px,py]=loaded;
          ray.ray.origin.set(px+mx-x,py+my-y,1);
          hit=ray.intersectObject(current.surface,false)[0]??hit;
        }
        if (!hit) continue;
        const {a,b,c}=hit.face;
        triangle.setFromAttributeAndIndices(hit.object.geometry.attributes.position,a,b,c);
        triangle.getBarycoord(hit.point,bary);
        const anchor={a,b,c,weights:bary.clone()};
        for (const k of centered?[0,1]:[index]) {
          const mark=v.solid.material.uniforms.marks.value[(s==='left'?0:2)+k];
          mark.w=k ? .0045 : .018;
          v.anchors.set(mark,anchor);
        }
      }
    }
  }
}

function showCoverage() {
  const s=inspectionSide;
  const region=anatomy[s];
  const entries=Object.entries(region.thickness).filter(([,t])=>t!=null).sort((a,b)=>a[1]-b[1]);
  for (const [key,t] of Object.entries(region.thickness)) {
    if ($('sum-'+key)) $('sum-'+key).textContent=t==null?'—':t.toFixed(1);
    $('site-'+key)?.classList.toggle('measured',t!=null);
  }
  if ($('coverageSummary')) {
    const min=entries[0]?.[1];
    const labels=entries.filter(([,v])=>Math.abs(v-min)<.001).map(([k])=>sites[k]);
    const summary=entries.length?
      '皮肤与皮下脂肪已记录 '+entries.length+' / 4 处。'+(entries.length===1?'':('已填部位中最薄为'+labels.join('、')+'，'))+min.toFixed(1)+' mm。':
      '皮肤与皮下脂肪合计未知。缺失值请留空。';
    $('coverageSummary').textContent=summary+'本侧未测部位按 '+region.tissueThickness+' mm 预览。';
  }
  if ($('coverageEstimate')) {
    const fold=state.values[s+'_selfFold'];
    const manual=state.values[s+'_tissueThickness']!=null;
    $('coverageEstimate').textContent=Number((region.tissueThickness/10).toFixed(2))+' cm';
    $('estimateSource').textContent=manual?'手动值':fold==null?'默认值':fold*5<meta.febio.depths[0]?'已用最薄一档':'自测估算';
    $('coverageHint').textContent=Object.values(region.layers).some(layer=>layer.superficial!=null || layer.gland!=null || layer.retroFat!=null)
      ? '已有分区记录，已测部位会单独处理。' : '';
  }
  const active=part==='chest' && step==='result';
  $('xray').hidden=part!=='chest' || step==='before' || !hasImplants;
  if ($('xray').hidden || display!=='solid') xray=false;
  $('xray').setAttribute('aria-checked',String(xray));
  if (xray) updateImplants();
  const profile=$('projectionProfile');
  if (profile) {
    const selected=active ? inspectionSide : side;
    const key=selected==='both' ? ['left','right'].find(k=>
      anatomy[k].implant && !anatomy[k].implant.outOfBounds) : selected;
    const model=anatomy[key]?.implant;
    profile.hidden=(!xray && !active) || !model || model.outOfBounds;
    if (!profile.hidden) drawProfile(profile,key,model);
  }
  current.solid.material.uniforms.reveal.value=xray;
  const note=$('effectNote');
  note.hidden=!xray;
  if (xray) {
    const outside=['left','right'].filter(side=>anatomy[side].implant?.outOfBounds);
    if (outside.length) {
      const help=document.createElement('button');
      const name=outside.length===2?'双侧':outside[0]==='left'?'左侧':'右侧';
      help.textContent=name+'透视已隐藏 · '+($('reviewAlert')?'查看原因':'查看怎么调整');
      help.onclick=()=>($('implantLimit')??$('reviewAlert'))?.scrollIntoView({block:'center'});
      note.replaceChildren(help);
    } else note.textContent='站立位透视 · 估算胸壁';
  }
}

// A nominal width alone cannot predict containment. Probe the same model
// as the preview, one size per frame. A refresh detaches the old result
// slot, cancelling its search without editing the plan or its history.
function showImplantLimit(el) {
  el.replaceChildren();
  const blocked=new Map(), wider=new Map();
  for (const s of ['left','right']) {
    const code=state.refs[s];
    if (!code) continue;
    const {implant,width}=anatomy[s];
    if (implant?.outOfBounds) {
      if (!blocked.has(code)) blocked.set(code,[]);
      blocked.get(code).push(s);
    } else if (implant?.width>width*10) {
      const note='底宽 '+implant.width+' mm，超过模型基底 '+(width*10).toFixed(1)+' mm，当前包覆检查通过。';
      wider.set(note,wider.has(note)?'双侧':sideNames[s]);
    }
  }
  for (const [note,side] of wider) el.append(side+note);
  if (!blocked.size) return;
  el.setAttribute('aria-live','polite');
  for (const [code,affected] of blocked) {
    const name=affected.length===2?'双侧':affected[0]==='left'?'左侧':'右侧';
    const {sizes}=meta.catalog.find(g=>g.sizes.some(row=>row[0]===code));
    const spec=sizes.find(row=>row[0]===code);
    const narrower=sizes.filter(row=>row[2]<spec[2] && row[3]<=spec[3] && row[1]<spec[1])
      .sort((a,b)=>b[1]-a[1]);
    const hint=document.createElement('span');
    hint.className='fit-option';
    const conflict=affected.filter(s=>anatomy[s].implant.coverageConflict);
    let reason='假体超出模型可包覆范围。';
    if (affected.some(s=>anatomy[s].implant.volumeConflict))
      reason='体表体积和包覆间隙未能同时满足，保留体积约束。';
    if (conflict.length) {
      const area=conflict.length===affected.length?'':conflict[0]==='left'?'左侧':'右侧';
      reason='按'+area+'已填的分区厚度，模型无法包住假体。';
    }
    const result=document.createElement('span');
    result.textContent='正在试算同系列更小的规格…';
    hint.append(name+'透视已隐藏。'+reason);
    if (implantAudit[code]?.wide) {
      const link=document.createElement('a');
      link.href='./review/recheck.html#'+encodeURIComponent(code);
      link.target='_blank';link.rel='noopener';
      link.textContent='查看 '+code+' 默认体型分侧复核 ↗';
      hint.append(link);
    }
    hint.append(result);
    el.append(hint);
    // Prefer a single size for a linked pair. If none fits both,
    // keep the first verified option for the side that can be shown.
    let partial;
    function probe() {
      if (!result.isConnected) return;
      if (dragUntil) return requestAnimationFrame(probe);
      let row=narrower.shift(), targets=affected;
      if (row) {
        const refs={...state.refs};
        for (const s of affected) refs[s]=row[0];
        const trial=evaluate({...state,refs}).anatomy;
        const fits=affected.filter(s=>!trial[s].implant.outOfBounds);
        if (fits.length<affected.length) {
          if (fits.length && !partial) partial={row,targets:fits};
          return requestAnimationFrame(probe);
        }
      } else if (partial) {
        ({row,targets}=partial);
      } else {
        result.textContent='同系列没有通过检查的更小规格。可试底宽更小的系列，或回到「术前调整」核对基底宽和覆盖厚度的单位。';
        return;
      }
      const single=targets.length<affected.length;
      const label=single ? (targets[0]==='left'?'左侧':'右侧') : name;
      const changes=['底宽','高度','凸度'].map((dim,i)=>dim+' '+spec[i+2]+' → '+row[i+2]);
      const option=single ? '同系列未找到双侧都能显示的规格。'+row[0]+' 仅'+label+'可显示。'
        : '同系列 '+row[0]+' 可显示。';
      result.textContent=option+changes.join('，')+' mm。';
      const change=document.createElement('button');
      change.className='change-implant';
      change.textContent=label+'换为 '+row[1]+' cc 并透视';
      change.onclick=()=>{
        edit(()=>{
          for (const s of targets) state.refs[s]=row[0];
          if (step==='result' && !targets.includes(inspectionSide)) inspectionSide=targets[0];
          if (step==='implant' && side!=='both' && !targets.includes(side)) side=targets[0];
        });
        if (!xray) $('xray').click();
      };
      hint.append(change);
    }
    setTimeout(probe,180);
  }
  el.append('包覆检查会核对假体前缘到体表的 4 mm 绘图余量，并向外侧多查 2 mm。试算保留原始测量值。');
}

// Mainland FZ/T 73012-2017 lists AA through G. Outside that table the
// preview continues the 2.5 cm spacing and marks those estimates with *.
const cups=['AAA','AA','A','B','C','D','E','F','G','H','I','J','K','L','M'];
const cupNote='<p class="cup-note">按中国大陆尺码每 2.5 cm 估算，* 为表外推算。以试穿为准。</p>';
function cupEstimate(gap) {
  if (!Number.isFinite(gap) || gap<=0) return '—';
  const i=Math.round(gap/2.5)-2;
  if (i<0) return '小于 AAA*';
  if (i>=cups.length) return '大于 M*';
  return cups[i]+(i<1 || i>8?'*':'');
}

function showMeasurements() {
  if (!girths) return;
  showCoverage();
  showMechanics();
  const [base,preview] = girths;
  const outside=[];
  for (const key of ['left','right']) {
    const id = key+'_baseWidth';
    const width = anatomy[key].width;
    if ($(id)) $(id).placeholder=width.toFixed(1)+' 示意';
    if (state.values[id] && Math.abs(state.values[id]-width)>.05)
      outside.push((key==='left'?'左侧':'右侧')+'可显示至 '+width.toFixed(1)+' cm');
  }
  if ($('baseNote')) $('baseNote').textContent=outside.length?'超出模型胸壁范围，'+outside.join('，')+'。':'';
  if ($('landmarkNote')) {
    const limits=[], angled=[];
    const mm=v=>(v>0?'+':'')+v.toFixed(1)+' mm';
    for (const [s,region] of Object.entries(anatomy)) {
      const prefix=s==='left'?'左侧':'右侧';
      const {nipple,areola}=region.markerLimit??{};
      if (nipple!=null) limits.push(prefix+'乳头向外 '+mm(nipple));
      if (areola) limits.push(prefix+'乳晕中心向外 '+mm(areola[0])+'、向上 '+mm(areola[1]));
      if (region.foldX!==region.nipple[0]) angled.push(prefix);
    }
    $('landmarkNote').textContent=(limits.length ? '已到体表边界，模型显示'+limits.join('，')+'。输入值保留。' : '')+
      (angled.length ? angled.join('、')+'乳头靠外，贴肤线向内侧连接估计的下皱襞。' : '');
  }
  if ($('implantLimit')) showImplantLimit($('implantLimit'));
  const {bust,under,chestWidth,chestDepth}=state.values;
  const width=+tapePaths[1].width.toFixed(1), depth=+tapePaths[1].depth.toFixed(1);
  const paired=bust!=null && under!=null;
  const unmatched=[];
  let fitNote='',legacyMismatch=false;
  if (paired && bust>under) {
    if (base[0]!==bust) unmatched.push('上胸围');
    if (base[1]!==under) unmatched.push('下胸围');
    // Older plans may include a measured cross section. Keep the geometry
    // and warn about an actual mismatch without asking for new dimensions.
    legacyMismatch=(chestWidth!=null && width!==chestWidth) || (chestDepth!=null && depth!==chestDepth);
    if (unmatched.length) fitNote+=unmatched.join('、')+'未能匹配，请核对尺寸或调整体型。输入值已保留。';
    if (legacyMismatch) fitNote+='旧方案的胸廓形状与当前围度不匹配。可改用自动拟合，保留其他设置。';
  } else if (paired) {
    fitNote='上胸围应大于下胸围，请核对输入。当前保留原有胸型。';
  } else if (bust!=null || under!=null) {
    fitNote='补填'+(bust==null?'上胸围':'下胸围')+'后才会拟合胸廓和胸型。';
  }
  const {depths}=meta.febio;
  if (Object.values(anatomy).some(a=>Math.max(a.depth,a.tissueThickness)>depths.at(-1))) {
    fitNote+='局部厚度超出模型范围，按最接近的厚度显示。';
  }
  const note=$('measured')??$('fitWarning');
  if (note) {
    note.textContent=fitNote;
    note.classList.toggle('warning',paired && (bust<=under || unmatched.length>0 || legacyMismatch));
    if (legacyMismatch) {
      const restore=document.createElement('button');
      restore.type='button';
      restore.className='restore-torso';
      restore.textContent='按上下胸围自动拟合';
      restore.onclick=()=>{
        edit(()=>{
          delete state.values.chestWidth;
          delete state.values.chestDepth;
        });
        ($('bust')??$('panelName')).focus({preventScroll:true});
        notify('已恢复自动拟合，可撤销');
      };
      note.append(restore);
    }
  }
  if ($('measured')) {
    $('bust').placeholder='模型 '+base[0].toFixed(1);
    $('under').placeholder='模型 '+base[1].toFixed(1);
  }
  if ($('girthChange')) {
    const beforeGap=+(base[0]-base[1]).toFixed(1);
    const afterGap=+(preview[0]-preview[1]).toFixed(1);
    for (const [i,row] of Array.from($('girthChange').rows).entries()) {
      const from=i===2?beforeGap:base[i], to=i===2?afterGap:preview[i];
      const delta=+(to-from).toFixed(1);
      row.cells[1].textContent=from.toFixed(1);
      row.cells[2].textContent=hasImplants?to.toFixed(1):'—';
      row.cells[3].textContent=hasImplants?(delta>0?'+':'')+delta.toFixed(1):'—';
    }
    $('baseCup').textContent=cupEstimate(beforeGap);
    $('previewCup').textContent=hasImplants?cupEstimate(afterGap):'—';
  }
  $('beforeGirth').textContent=' '+base[0].toFixed(1)+' cm';
  $('afterLabel').textContent=hasImplants?'植入示意':'未选假体';
  $('afterGirth').textContent=hasImplants?' '+preview[0].toFixed(1)+' cm':'';
}

// Follow a single connected plane cut. A horizontal plane can also cut
// both arms and the trunk: choose only the loop at the supplied landmark.
// Store each crossing on its edge so it follows the same skin as we edit.
function surfaceSection(p, [x,y,z], [nx,ny,nz], face) {
  const faces=meta.indices, cut=new Map();
  const edge=(a,b)=>Math.min(a,b)*p.length+Math.max(a,b);
  const distance=new Float64Array(meta.vertices);
  for (let i=0,j=0; i<distance.length; i++,j+=3)
    distance[i]=(p[j]-x)*nx+(p[j+1]-y)*ny+(p[j+2]-z)*nz;
  let next, best=Infinity;
  for (let i=0; i<faces.length; i+=3) {
    let a=faces[i], b=faces[i+1], c=faces[i+2];
    const high=distance[a]>=0;
    if (high===(distance[b]>=0)) {
      if (high===(distance[c]>=0)) continue;
      [a,b,c]=[c,a,b];
    } else if (high===(distance[c]>=0)) [a,b,c]=[b,c,a];
    if (distance[a]<0) [b,c]=[c,b];
    const t=distance[a]/(distance[a]-distance[b]);
    const point=[0,1,2].map(k=>p[3*a+k]+t*(p[3*b+k]-p[3*a+k]));
    const from=edge(a,b), to=edge(a,c);
    cut.set(from,{a:3*a,b:3*b,t,point,to});
    if (face==null) {
      const d=(point[0]-x)**2+(point[1]-y)**2+(point[2]-z)**2;
      if (d<best) {best=d; next=from;}
    } else if (i===3*face) next=to;
  }
  const ordered=[];
  while (cut.has(next)) {
    const crossing=cut.get(next);
    cut.delete(next);
    ordered.push(crossing);
    next=crossing.to;
  }
  return ordered;
}

// Cut the two static body meshes through the implant axis. Work in the
// implant's local millimetres so rotating the camera cannot shorten the
// apparent projection. Both axes use the same scale.
function drawProfile(el, side, model) {
  const {x,y,z,yaw,pitch,height,projection,drop}=model;
  const c=Math.cos(yaw), s=Math.sin(yaw), up=Math.cos(pitch), tilt=Math.sin(pitch);
  function outline(view) {
    const cut=surfaceSection(view.geometry.attributes.position.array,[x,y,z],[c,0,-s]);
    return cut.map(({point:[a,b,d]})=>{
      const along=(a-x)*s+(d-z)*c;
      return (1000*(up*along-tilt*(b-y))).toFixed(1)+','+(1000*(up*(y-b)-tilt*along)).toFixed(1);
    }).join(' ');
  }
  const front=[], rear=[], support=[];
  for (let i=0;i<=80;i++) {
    const v=Math.cos(Math.PI*i/80), row=implantSection(model,v);
    const h=-v*height/2;
    const bend=implantBend(model,0,-h);
    front.push([projection*(.09+.91*row.front)-bend,h]);
    rear.push([projection*.09*(1-row.rear)-bend,h]);
    support.push([-bend,h]);
  }
  const shape=(model.shape==='round'?'圆形':'水滴形')+'剖面';
  const label=sideNames[side]+shape;
  // The active result selector identifies the side. The catalog can show
  // one side of a linked pair and the standalone reviewer has its selector
  // below the chart, so keep the side in those captions.
  const caption=el.closest('#effects')?shape:label;
  el.innerHTML='<svg viewBox="-32 -105 220 210" role="img" aria-label="'+label+'，假体凸度 '+projection+' 毫米" fill="none" stroke-width="2">'+
    '<polyline points="'+support.join(' ')+'" stroke="#8498ad" stroke-dasharray="3 5"/>'+
    '<polygon points="'+front.concat(rear.reverse()).join(' ')+'" fill="#145d62" stroke="#58decc"/>'+
    '<polygon points="'+outline(reference)+'" stroke="#ffbe68" stroke-dasharray="6 5"/>'+
    '<polygon points="'+outline(current)+'" stroke="#edf5ff" stroke-width="2.5"/>'+
    '<path transform="translate(0 '+drop*height/2+')" d="M0 -5V5M0 0H'+projection+'m0 -5V5" stroke="#91fff0"/></svg>'+
    '<figcaption><b>'+caption+'</b><span class="profile-projection">假体凸度</span>'+
    '<span>术前体表</span><span>预览体表</span><span>估计支撑面</span></figcaption>';
}

function drawMeasurements() {
  if (shapeControl) {
    setGuides(showShapeGuides ? shapeLines(shapeControl) : []);
    // Preserve a manually chosen view while the active region is on screen.
    if (guideLabels.length && guideLabels.every(({path})=>path.every(pt=>{
      const p=pt.clone().project(camera);
      return Math.abs(p.x)>1 || Math.abs(p.y)>1 || Math.abs(p.z)>1;
    }))) frame(focused);
    return;
  }
  if (!anatomy || part!=='chest' || step!=='before') return setGuides([]);
  if (preop==='coverage') {
    const {sites:locations,thickness,layers}=anatomy[inspectionSide];
    if (!$('coverageDetails')?.open)
      return setGuides([{points:[locations.upper],site:'upper',color:measureColors[0],label:'在这里轻轻捏起一折'}]);
    return setGuides(Object.entries(locations).map(([site,point])=>{
      const value=thickness[site];
      const deep=Object.keys(deepLayers).some(k=>layers[site][k]!=null);
      return {points:[point],site,color:value==null&&!deep?measureColors[2]:measureColors[0],
        label:sites[site]+(value!=null?' · 浅层 '+value.toFixed(1)+' mm':deep?' · 深层已录':' · 未填')};
    }));
  }
  if (!tapePaths || preop!=='measure' || guideMode==='off' || !showMeasurementLines)
    return setGuides([]);
  const colors=measureColors;
  if (guideMode==='tape') {
    setGuides(tapePaths.map((path,i)=>({...path,color:colors[i],
      label:'模型'+(i?'下胸围':'上胸围')+' '+girths[0][i].toFixed(1)+' cm'})));
    return;
  }
  const lines=[];
  if (guideMode==='width') {
    for (const key of ['left','right']) {
      const region=anatomy[key];
      const color=colors[key==='left'?0:1];
      const label=(key==='left'?'左':'右')+'基底宽'+(region.estimated?'示意 ':' ')+region.width.toFixed(1)+' cm';
      lines.push({points:region.projected,label,color});
      for (let i=0;i<2;i++) lines.push({points:[region.ends[i],region.projected[i]],label:'',color});
    }
  } else {
    // The source mesh lacks a labelled nipple. Project the example path onto
    // the anterior skin and do not substitute it for a patient's measurement.
    const view=hasImplants?reference:current;
    const ray=new THREE.Raycaster();
    const right=document.activeElement?.id.startsWith('right_');
    const region=anatomy[right?'right':'left'];
    const [x,y]=region.nipple, bottom=tapePaths[1].points[0][1];
    const neck=view.geometry.boundingBox.max.y;
    const notch=neck-(neck-region.center[1])*.34;
    const label=right?'右侧':'左侧';
    const upper=[];
    let nipple;
    ray.ray.direction.set(0,0,-1);
    for (let j=0; j<=16; j++) {
      const t=j/16;
      ray.ray.origin.set(x*t,notch*(1-t)+y*t,1);
      nipple=ray.intersectObject(view.surface,false)[0];
      if (nipple) upper.push(nipple.point.toArray());
    }
    if (nipple && y>bottom) {
      lines.push({points:upper,color:colors[0],label:label+' SN–N · 上切迹至乳头 · 示意'});
      // Follow the underside all the way to the wall. Tilt the cut only
      // where the marker would otherwise miss the lateral end of the fold.
      const lower=[nipple.point.toArray()];
      const normal=[1,(region.foldX-x)/(y-bottom),0];
      const section=surfaceSection(view.geometry.attributes.position.array,lower[0],normal,nipple.faceIndex);
      let end=0;
      for (const {point} of section) {
        const last=lower.at(-1);
        if (last[1]>=bottom && point[1]<bottom) {
          // Only the last descending crossing belongs to the thorax.
          const t=(bottom-last[1])/(point[1]-last[1]);
          end=lower.push([region.foldX,bottom,last[2]+t*(point[2]-last[2])]);
        }
        if (point[1]<bottom-(region.center[1]-bottom) || point[1]>y || point[2]<0) break;
        lower.push(point);
      }
      if (end) lines.push({points:lower.slice(0,end),color:colors[1],
        label:label+' N–IMF · 乳头至下皱襞 · 示意'});
    }
  }
  setGuides(lines);
}

// Both views share one closed topology. Cache Loop's edge stencils once,
// leaving the control cage untouched for picking, measurements and export.
const refinement = [];
const chestLinks = new Map();
const shadeSamples = [];
const shadeArea=.00028;

function twiceArea(p,a,b,c) {
  const x=p[b]-p[a], y=p[b+1]-p[a+1], z=p[b+2]-p[a+2];
  const u=p[c]-p[a], v=p[c+1]-p[a+1], w=p[c+2]-p[a+2];
  return Math.sqrt((y*w-z*v)**2+(z*u-x*w)**2+(x*v-y*u)**2);
}

// Both lighting passes use a spatial grid. Query cells need not contain
// a sample themselves, e.g. a long edge may enter a neighboring cell.
function surfaceNeighbors(p,samples,radius) {
  const cell=i=>Math.floor(p[i]/radius)+128*Math.floor(p[i+1]/radius)+16384*Math.floor(p[i+2]/radius);
  const grid=new Map(), cache=new Map();
  for (const i of samples) {
    const key=cell(i);
    if (!grid.has(key)) grid.set(key,[]);
    grid.get(key).push(i);
  }
  return i=>{
    const key=cell(i);
    let neighbors=cache.get(key);
    if (!neighbors) {
      neighbors=[];
      for(let x=-1;x<=1;x++) for(let y=-1;y<=1;y++) for(let z=-1;z<=1;z++) {
        const group=grid.get(key+x+128*y+16384*z);
        if (group) neighbors.push(...group);
      }
      cache.set(key,neighbors);
    }
    return neighbors;
  };
}

function prepareSurface(mask) {
  let faces=meta.indices, count=meta.vertices;
  // Keep the same sample IDs during edits. Re-sampling the whole body on
  // every change caused shadows to flicker even far from an edited part.
  let carry=0;
  for (let i=0;i<faces.length;i+=3) {
    const a=3*faces[i], b=3*faces[i+1], c=3*faces[i+2];
    if (c===3*(count-1)) continue;
    carry+=.5*twiceArea(meta.template,a,b,c);
    if (carry>=shadeArea) {
      shadeSamples.push(a);
      carry-=shadeArea;
    }
  }
  let xmap=Float32Array.from(mask,(_,i)=>meta.template[3*i]*1000);
  for (let level=0;level<5;level++) {
    // The third pass refines the chest. The last two passes refine only
    // the 13 and 6.5 mm medial strips in rest coordinates. Reuse the same
    // edges across transition faces and across loaded / unloaded frames.
    const local=level>=2;
    const split=level===2 ? mask : level>2 ?
      Uint8Array.from(mask,(v,i)=>v>0 && Math.abs(xmap[i])<13/(level-2)) : null;
    let splits=faces.length;
    if (local) {
      splits=0;
      for (let i=0;i<faces.length;i+=3) {
        const n=+(split[faces[i]]>0)+(split[faces[i+1]]>0)+(split[faces[i+2]]>0);
        splits+=n*(n-1)/2;
      }
    }
    const edges=new Uint32Array(splits*2), lookup=new Map();
    const triangles=new Uint32Array(faces.length+3*splits);
    const degree=new Uint16Array(count), fixed=new Uint8Array(count);
    function midpoint(a,b,c) {
      if (local && (!split[a] || !split[b])) {
        fixed[a]=fixed[b]=1;
        return 0;
      }
      const key=Math.min(a,b)*count+Math.max(a,b);
      let index=lookup.get(key);
      if (index===undefined) {
        index=lookup.size;
        lookup.set(key,index);
        edges[4*index]=a;
        edges[4*index+1]=b;
        edges[4*index+2]=c;
        degree[a]++;
        degree[b]++;
      } else edges[4*index+3]=c;
      return count+index;
    }
    let j=0;
    for (let i=0;i<faces.length;i+=3) {
      const a=faces[i], b=faces[i+1], c=faces[i+2];
      const d=midpoint(a,b,c), e=midpoint(b,c,a), f=midpoint(c,a,b);
      if (d && e && f) {
        triangles.set([a,d,f, d,b,e, f,e,c, d,e,f],j);
        j+=12;
      } else if (d || e || f) {
        triangles.set(d ? [a,d,c, d,b,c] : e ? [b,e,a, e,c,a] : [c,f,b, f,a,b],j);
        j+=6;
      } else {
        triangles[j++]=a; triangles[j++]=b; triangles[j++]=c;
      }
    }
    if (lookup.size*4!==edges.length || j!==triangles.length) throw Error('模型表面未闭合');
    const beta=Float32Array.from(degree,(n,i)=>!n || fixed[i] ? 0 : (5/8-(3/8+Math.cos(2*Math.PI/n)/4)**2)/n);
    const refinedMask=new Float32Array(count+lookup.size);
    refinedMask.set(mask);
    for (let i=0;i<edges.length;i+=4) refinedMask[count+i/4]=.5*(mask[edges[i]]+mask[edges[i+1]]);
    if (level<4) {
      const next=new Float32Array(refinedMask.length);
      next.set(xmap);
      for (let i=0;i<edges.length;i+=4) next[count+i/4]=.5*(xmap[edges[i]]+xmap[edges[i+1]]);
      xmap=next;
    }
    mask=refinedMask;
    count+=lookup.size;
    refinement.push({edges,beta,degree,triangles,count,
      coords:new Float32Array(3*count), attributes:new Float32Array(count)});
    faces=triangles;
  }
  // Soft areas are evaluated in physical space. A fixed number of graph
  // steps produces bands where the input mesh stretches unevenly.
  // Feather lighting one ring beyond the motion mask. The sternum has
  // almost zero mobility but belongs to both adjacent lighting gradients.
  const light=new Float32Array(refinement[1].count);
  light.set(mask.subarray(0,meta.vertices));
  // Include both sides of the sternal seam, even where the patch has zero
  // mobility. The actual fairing band follows the current tape and crest.
  function link(i,j) {
    const p=3*i;
    if (Math.abs(meta.template[p])>.25 || meta.template[p+2]<0 ||
        Math.abs(meta.template[p+1]-meta.under[0])>.26) return;
    if (!chestLinks.has(p)) chestLinks.set(p,[]);
    chestLinks.get(p).push(3*j);
  }
  for (let j=0;j<meta.edges.length;j+=2) {
    const a=meta.edges[j], b=meta.edges[j+1];
    link(a,b);link(b,a);
    light[a]=Math.max(light[a],.85*mask[b]);
    light[b]=Math.max(light[b],.85*mask[a]);
  }
  let index=meta.vertices;
  for (const {edges} of refinement.slice(0,2)) {
    for (let j=0;j<edges.length;j+=4) light[index++]=.5*(light[edges[j]]+light[edges[j+1]]);
  }
  const ids=[], blend=[], samples=[];
  for (let i=0;i<light.length;i++) {
    if (light[i]<=0) continue;
    ids.push(i*3);
    const t=Math.min(1,light[i]*4);
    blend.push(t*t*(3-2*t));
    if (i<refinement[0].count) samples.push(3*i);
  }
  refinement.at(-1).filter={mask,ids:new Uint32Array(ids),blend:new Float32Array(blend),
    samples:new Uint32Array(samples),areas:new Float32Array(refinement[0].count)};
}

// Estimate a continuous normal field from surface area, instead of giving
// dense and sparse regions unequal influence. Reject opposing surfaces.
function softenNormals(geometry,dragging) {
  const {ids,blend,samples,areas}=refinement.at(-1).filter;
  const triangles=refinement[0].triangles;
  const p=geometry.attributes.position.array, n=geometry.attributes.normal.array;
  const result=refinement.at(-1).coords;
  const radius=.062;
  const nearby=surfaceNeighbors(p,samples,radius);
  areas.fill(0);
  for(let i=0;i<triangles.length;i+=3) {
    const a=3*triangles[i], b=3*triangles[i+1], c=3*triangles[i+2];
    const area=twiceArea(p,a,b,c);
    areas[a/3]+=area; areas[b/3]+=area; areas[c/3]+=area;
  }
  // The first-level samples form the prefix of the sorted filter.
  const visible=dragging?samples:ids;
  for(let j=0;j<visible.length;j++) {
    const a=visible[j], neighbors=nearby(a);
    let nx=0,ny=0,nz=0;
    for(let k=0;k<neighbors.length;k++) {
      const b=neighbors[k];
      const dist=(p[b]-p[a])**2+(p[b+1]-p[a+1])**2+(p[b+2]-p[a+2])**2;
      const t=1-dist/(radius*radius);
      if (t<=0) continue;
      const cos=n[a]*n[b]+n[a+1]*n[b+1]+n[a+2]*n[b+2];
      if (cos<=0) continue;
      const w=areas[b/3]*t*t*t*t*Math.min(1,cos*2);
      nx+=w*n[b]; ny+=w*n[b+1]; nz+=w*n[b+2];
    }
    const influence=blend[j];
    const length=Math.sqrt(nx*nx+ny*ny+nz*nz);
    if (length<1e-10) {
      result[a]=n[a]; result[a+1]=n[a+1]; result[a+2]=n[a+2];
      continue;
    }
    const factor=influence/length;
    result[a]=n[a]*(1-influence)+nx*factor;
    result[a+1]=n[a+1]*(1-influence)+ny*factor;
    result[a+2]=n[a+2]*(1-influence)+nz*factor;
  }
  for(const a of visible) {
    n[a]=result[a]; n[a+1]=result[a+1]; n[a+2]=result[a+2];
  }
  if (dragging) return;
  // Across a tight fold the spatial filter rejects opposing normals.
  // Blend along connected edges to keep highlights continuous there.
  const {edges,degree}=refinement[2];
  for (let pass=0;pass<2;pass++) {
    for (const a of ids) result[a]=result[a+1]=result[a+2]=0;
    for (let i=0;i<edges.length;i+=4) {
      const a=3*edges[i],b=3*edges[i+1];
      for (let j=0;j<3;j++) {
        result[a+j]+=n[b+j];
        result[b+j]+=n[a+j];
      }
    }
    for (const a of ids) {
      if (!degree[a/3]) continue;
      for (let j=0;j<3;j++) n[a+j]=.34*n[a+j]+.66*result[a+j]/degree[a/3];
    }
  }
  // Interpolate normals at new vertices with the same Loop stencil.
  let k=3*refinement[1].count;
  for (const {edges} of refinement.slice(2)) for (let i=0;i<edges.length;i+=4) {
    const a=3*edges[i], b=3*edges[i+1], c=3*edges[i+2], d=3*edges[i+3];
    for (let j=0;j<3;j++) n[k++]=.375*(n[a+j]+n[b+j])+.125*(n[c+j]+n[d+j]);
  }
}

// Estimate short-range ambient occlusion with equal-area surface samples.
// Only re-evaluate when the body changes, never on camera movement.
function contactShade(geometry, target) {
  const {position,normal}=geometry.attributes;
  const p=position.array, n=normal.array;
  const radius=.075, nearby=surfaceNeighbors(p,shadeSamples,radius);
  for (let i=0;i<p.length;i+=3) {
    const group=nearby(i);
    let occlusion=0;
    for(let k=0;k<group.length;k++) {
      const j=group[k];
      const x=p[j]-p[i], y=p[j+1]-p[i+1], z=p[j+2]-p[i+2];
      const d=x*x+y*y+z*z;
      if (d>=radius*radius) continue;
      const receiver=x*n[i]+y*n[i+1]+z*n[i+2];
      const emitter=-x*n[j]-y*n[j+1]-z*n[j+2];
      if (receiver>0 && emitter>0)
        occlusion+=receiver*emitter*(1-d/(radius*radius))**2/((d+.000075)**2);
    }
    target[i/3]=1/(1+.85*occlusion*shadeArea/Math.PI);
  }
  // The sparse area samples miss the floor of narrow concavities. An
  // adjacent edge rising above the tangent gives a local horizon, even
  // when the facing wall is almost parallel to the incident ray.
  for (let i=0;i<meta.edges.length;i+=2) {
    const a=meta.edges[i], b=meta.edges[i+1], j=3*a, k=3*b;
    const x=p[k]-p[j], y=p[k+1]-p[j+1], z=p[k+2]-p[j+2];
    const d=x*x+y*y+z*z;
    if (!d || d>.034**2) continue;
    const u=x*n[j]+y*n[j+1]+z*n[j+2];
    const v=-x*n[k]-y*n[k+1]-z*n[k+2];
    if (u>0) target[a]=Math.min(target[a],1-1.18*Math.max(0,u*u/d-.18));
    if (v>0) target[b]=Math.min(target[b],1-1.18*Math.max(0,v*v/d-.18));
  }
}

// Fair only the fold. Averaging the loaded medial slopes into the sternum
// would erase the seated valley even when the control mesh is correct.
function fairLoaded(p,n,region) {
  const {sign,implant,mechanics}=region;
  const fold=tapePaths[1].points[0][1];
  const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
  const strength=.62*mechanics.medialShift/15;
  for (let pass=0;pass<7;pass++) for (const [a,neighbors] of chestLinks) {
    const x=sign*p[a]*1000;
    const h=(p[a+1]-fold)*1000, z=p[a+2]*1000;
    const bottom=smooth((36-Math.abs(h-7))/16.2)*smooth((x-8)/20)*smooth((140-x)/44);
    const weight=strength*bottom*smooth((x-2)/24)*smooth((z-72)/30);
    if (!weight) continue;
    let dx=0,dy=0,dz=0;
    for (const q of neighbors) {
      dx+=p[q]-p[a];dy+=p[q+1]-p[a+1];dz+=p[q+2]-p[a+2];
    }
    const rate=weight/neighbors.length;
    const limit=.002;
    const k=rate/Math.sqrt(1+rate*rate*(dx*dx+dy*dy+dz*dz)/(limit*limit));
    dx*=k;dy*=k;dz*=k;
    if (!implant.outOfBounds) {
      const dot=dx*n[a]+dy*n[a+1]+dz*n[a+2];
      const lift=Math.max(0,-.0002-dot);
      dx+=n[a]*lift;dy+=n[a+1]*lift;dz+=n[a+2]*lift;
    }
    p[a]+=dx;p[a+1]+=dy;p[a+2]+=dz;
  }
}

function buildSurface(view,dragging=false) {
  // When the comparison pane is hidden its buffers can still be pending.
  // Compute the reference before reusing the shared subdivision workspace.
  const single=view===current && hasImplants && !!anatomy.left.implant!==!!anatomy.right.implant;
  if (single && reference.pending) buildSurface(reference,dragging);
  let p=view.geometry.attributes.position.array, data=view.shading;
  // Keep all subdivision passes for stable positions and anchors. While
  // dragging, draw the coarser index with the last contact shading, then
  // rebuild the full surface on release or when input pauses.
  view.pending=dragging;
  // Round the junction at the locked underbust row without relaxing away
  // the fold. Allow a longer transition where the formerly flat surface
  // turns onto a projecting implant, without moving the measurement cage.
  const passes=view===current ? view.foldPasses : {left:0,right:0};
  for (let pass=0;pass<=Math.max(passes.left,passes.right);pass++) {
    const cage=p;
    p=cage.slice();
    for (const [s,[ids,weights,neighbors]] of Object.entries(meta.patches)) {
      if (pass>passes[s]) continue;
      const flat=view===current && anatomy[s].implant ? anatomy[s].shallow : 0;
      const limit=.0016+.0012*flat;
      // A shallow start acquires a new lower return. Give it a single
      // extra pass, proportional to the shallow blend, irrespective of SKU.
      const strength=!pass ? .67+.21*flat : flat && pass===passes[s] ? .45*flat : .62*(1-flat);
      const band=pass ? anatomy[s].mechanics.recipe.foldBand/1000 : .031;
      for(let i=0;i<ids.length;i++) {
        const a=3*ids[i], dy=meta.template[a+1]-meta.under[0]-.005;
        if (Math.abs(dy)>.09) continue;
        const w=Math.min(1,weights[i]*3);
        const rate=strength*w*w*(3-2*w)*Math.exp(-((dy/band)**2))/neighbors[i].length;
        let x=0,y=0,z=0;
        for(const j of neighbors[i]) {
          const b=3*ids[j];
          x+=cage[b]-cage[a];
          y+=cage[b+1]-cage[a+1];
          z+=cage[b+2]-cage[a+2];
        }
        const k=rate/Math.sqrt(1+rate*rate*(x*x+y*y+z*z)/limit**2);
        p[a]+=k*x; p[a+1]+=k*y; p[a+2]+=k*z;
      }
    }
  }
  if (view===current) {
    const loads=Object.values(anatomy).filter(a=>a.mechanics?.medialShift && !a.implant.coverageConflict);
    for (const region of loads) fairLoaded(p,view.geometry.attributes.normal.array,region);
    // Compensate for the pull from loaded neighbours in the Loop stencil.
    // Preserve the preoperative centre even for unilateral insertions.
    if (loads.length) {
      const base=reference.geometry.attributes.position.array;
      for (const [i,near] of chestLinks) {
        if (Math.abs(meta.template[i])>.0045 || Math.abs(base[i])>.007 ||
            base[i+2]<.06 || Math.abs(base[i+1]-anatomy.left.center[1])>.125) continue;
        let total=0;
        for (const j of near) if (Math.abs(meta.template[j])>.0045) total+=p[j+2]-base[j+2];
        const t=Math.max(0,Math.min(1,total/.04));
        const fade=t*t*(3-2*t);
        p[i]=base[i]*(1-0.7*fade);
        p[i+2]=base[i+2]-1.1*Math.max(0,total)/(near.length+2);
      }
    }
  }
  // Evaluate occlusion on the same rounded fold that Loop will subdivide.
  // Normals of the original measurement cage can retain a sharp, wavy
  // horizon even after its corresponding ridge has been relaxed away.
  if (!dragging) {
    view.shadeCage.setAttribute('position',new THREE.BufferAttribute(p,3));
    view.shadeCage.computeVertexNormals();
    contactShade(view.shadeCage,data);
  }
  for (const {edges,degree,beta,coords,attributes} of refinement) {
    // The same interpolation keeps the shading continuous across new edges.
    for (const [input,output,stride] of [[p,coords,3],[data,attributes,1]]) {
      output.fill(0,0,input.length);
      let k=input.length;
      for (let i=0;i<edges.length;i+=4) {
        const a=edges[i]*stride, b=edges[i+1]*stride, c=edges[i+2]*stride, d=edges[i+3]*stride;
        for (let j=0;j<stride;j++) {
          output[a+j]+=input[b+j];
          output[b+j]+=input[a+j];
          output[k++]=.375*(input[a+j]+input[b+j])+.125*(input[c+j]+input[d+j]);
        }
      }
      for (let i=0,k=0;i<degree.length;i++) {
        const w=beta[i], keep=1-w*degree[i];
        for (let j=0;j<stride;j++,k++) output[k]=input[k]*keep+output[k]*w;
      }
    }
    p=coords;
    data=attributes;
  }

  if (single) {
    // Loop stencils can straddle the midline. Keep the unoperated solid
    // exactly at rest. Let tangential slip turn on over a longer distance
    // than the normal lift to avoid a near-vertical wall or a folded seam.
    const rest=reference.solid.geometry.attributes.position.array;
    const sign=anatomy.left.implant ? 1 : -1;
    const blend=t=>t<=0 ? 0 : t>=1 ? 1 : t*t*(3-2*t);
    for (let i=0;i<rest.length;i+=3) {
      const x=sign*rest[i]*1000;
      if (x>=14) continue;
      const rise=blend(x/6),slip=blend(x/14);
      p[i]=rest[i]+slip*(p[i]-rest[i]);
      p[i+1]=rest[i+1]+rise*(p[i+1]-rest[i+1]);
      p[i+2]=rest[i+2]+rise*(p[i+2]-rest[i+2]);
    }
  }
  const g=view.solid.geometry;
  const {position,shade}=g.attributes;
  position.array.set(p);
  shade.array.set(data);
  position.needsUpdate=shade.needsUpdate=true;
  g.setIndex(dragging ? view.dragIndex : view.fullIndex);
  g.computeVertexNormals();
  softenNormals(g,dragging);
  g.boundingSphere=view.geometry.boundingSphere;
  view.shadowDirty=true;
}

// Render a separate pair of closed shapes with the same camera. Only the
// visible chest surface samples this layer, so it never paints over arms,
// the back, the reference view, or empty space outside the silhouette.
function updateImplants() {
  if (!implantView) {
    const sphere=new THREE.SphereGeometry(1,112,80);
    const material=new THREE.ShaderMaterial({
      vertexShader:`
        varying vec3 n, eye;
        varying float side;
        attribute float transmission;
        void main(){
          vec4 p=modelViewMatrix*vec4(position,1.);
          side=.5+.5*sign(modelMatrix[3].x)*transmission;
          n=normalMatrix*normal;
          eye=-p.xyz;
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader:`
        varying vec3 n, eye;
        varying float side;
        void main(){
          vec3 N=normalize(n), V=normalize(eye);
          vec3 L=normalize(vec3(-.45,.8,.85));
          float rim=pow(1.-clamp(dot(N,V),0.,1.),3.);
          float gloss=pow(max(0.,dot(N,normalize(V+L))),32.);
          vec3 color=vec3(.012,.25,.32)*(.55+.65*max(0.,dot(N,L)));
          color+=vec3(.34,.92,.89)*(rim+.34*gloss);
          gl_FragColor=vec4(color,side);
        }`
    });
    const layer=new THREE.Scene();
    sphere.setAttribute('transmission',new THREE.BufferAttribute(new Float32Array(sphere.attributes.position.count),1));
    for (const side of ['left','right']) {
      const mesh=new THREE.Mesh(sphere.clone(),material);
      mesh.name=side;
      layer.add(mesh);
    }
    const target=new THREE.WebGLRenderTarget(1,1,{generateMipmaps:false});
    implantView={layer,target,unit:sphere.attributes.position};
    current.solid.material.uniforms.implants.value=target.texture;
  }
  const {unit,layer}=implantView;
  for (const mesh of layer.children) {
    const {implant:model,layers,sign}=anatomy[mesh.name];
    mesh.visible=!!model && !model.outOfBounds;
    if (!mesh.visible || mesh.userData.model===model) continue;
    mesh.userData.model=model;
    mesh.position.set(model.x,model.y,model.z);
    mesh.rotation.set(model.pitch,model.yaw,0,'YXZ');
    mesh.scale.set(model.width/2000,model.height/2000,model.projection/1000);
    // Use the same horizontal sections as the shape and clearance solver.
    // Reserve a shallow curved rear within the nominal projection.
    const g=mesh.geometry, p=g.attributes.position;
    // Optical contrast follows the loaded layer, without editing the readings.
    const transmission=({loaded})=>.33+.52/(1+loaded/24);
    const upper=transmission(layers.upper), lower=transmission(layers.lower);
    const medial=transmission(layers.medial), lateral=transmission(layers.lateral);
    let row;
    for(let i=0;i<unit.count;i++) {
      const y=unit.getY(i);
      if (!i || y!==unit.getY(i-1)) row=implantSection(model,y);
      const radius=Math.hypot(unit.getX(i),unit.getZ(i)) || 1;
      const x=row.width*unit.getX(i)/radius;
      const front=unit.getZ(i)/radius;
      const z=front>0 ? .09+.91*row.front*front**(2*model.exponent) : .09*(1+row.rear*front);
      const bend=implantBend(model,x*model.width/2,y*model.height/2);
      p.setXYZ(i,x,y,z-bend/model.projection);
      const ax=sign*x, ay=y;
      const up=1/(.1+x*x+(ay-.6)**2)**2, down=1/(.1+x*x+(ay+.6)**2)**2;
      const inside=1/(.1+y*y+(ax+.6)**2)**2, outside=1/(.1+y*y+(ax-.6)**2)**2;
      g.attributes.transmission.setX(i,(up*upper+down*lower+inside*medial+outside*lateral)/(up+down+inside+outside));
    }
    p.needsUpdate=g.attributes.transmission.needsUpdate=true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
}

function createScene() {
  const softAreas=new Float32Array(meta.vertices);
  for (const [ids,weights] of Object.values(meta.patches)) {
    for(let i=0;i<ids.length;i++) softAreas[ids[i]]=weights[i];
  }
  for (let i=0;i<meta.vertices;i++){
    const a=3*i;
    if(Math.abs(meta.template[a])<=0.036&&Math.abs(meta.template[a+1]-1.24)<.16&&meta.template[a+2]>.05)
      softAreas[i]=Math.max(0.001,softAreas[i]);
  }
  prepareSurface(softAreas);
  renderer = new THREE.WebGLRenderer({canvas, antialias:true, alpha:true, precision:'highp',
    powerPreference:'high-performance'});
  renderer.outputEncoding = THREE.sRGBEncoding;
  scene = new THREE.Scene();
  scene.add(measureOverlay);
  camera = new THREE.PerspectiveCamera(28, 1, .005, 40);
  scene.add(camera);
  orbit = new THREE.OrbitControls(camera, canvas);
  orbit.minDistance = .24;
  orbit.maxDistance = 10;
  orbit.rotateSpeed = .68;
  orbit.screenSpacePanning = true;
  orbit.touches.TWO = null; // Pinching uses the active viewport's surface anchor.
  orbit.autoRotateSpeed = 1.4;
  orbit.addEventListener('change', () => dirty = true);
  // A faint ground plane provides depth and a fixed orientation cue.
  ground = new THREE.Group();
  const grid = new THREE.GridHelper(6, 40, 0x81c4cf, 0x93b3c4);
  grid.material.transparent = true;
  grid.material.opacity = .11;
  ground.add(grid);
  for (const [radius, color, opacity] of [[.56,0x71dbd1,.52],[.585,0x97bfcd,.22]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius-.002,radius,128),
      new THREE.MeshBasicMaterial({color,transparent:true,opacity,side:THREE.DoubleSide}));
    ring.rotation.x = -Math.PI / 2;
    ground.add(ring);
  }
  ground.position.y = -.004;
  scene.add(ground);
  // A fixed overhead source casts onto the actual surface. Each view keeps
  // its own light-space depth map across camera orbits and zooms.
  shadowCamera=new THREE.OrthographicCamera(-1.08,1.08,.82,-.82,.1,4.1);
  shadowCamera.position.set(-.28,3.5,1.87);
  shadowCamera.lookAt(0,.85,0);
  shadowCamera.updateMatrixWorld();
  shadowScene=new THREE.Scene();
  shadowScene.background=new THREE.Color(0xffffff);
  const depthMaterial=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
  const shadowSize=Math.min(2048,renderer.capabilities.maxTextureSize);
  // Use the same profile for vertex displacement and per-pixel slope.
  // The radii and heights only control the appearance of the two markers.
  const landmarkProfile=`
    uniform vec4 marks[4];
    vec4 relief(vec3 point) {
      vec4 result=vec4(0.);
      for(int i=0;i<4;i++) {
        if (marks[i].w<=0.) continue;
        bool broad=marks[i].w>.01;
        float radius=broad ? .026 : .008;
        float height=broad ? .0015 : .0011;
        vec3 d=point-marks[i].xyz;
        float t=max(0.,1.-dot(d,d)/(radius*radius));
        result+=height*t*t*vec4(6.*d/(radius*radius),t);
      }
      return result;
    }`;
  // Broad studio sources in view space. Smooth the terminator over the
  // angular width of each source and keep highlights on the matte surface.
  const material = new THREE.ShaderMaterial({
    dithering:true,
    extensions:{derivatives:true},
    uniforms:{
      lightTransform:{value:new THREE.Matrix4().multiplyMatrices(shadowCamera.projectionMatrix,shadowCamera.matrixWorldInverse)},
      lightDepth:{value:null},
      reveal:{value:false}, implants:{value:null},
      marks:{value:Array.from({length:4},()=>new THREE.Vector4(0,0,0,0))}},
    vertexShader:`
      #include <packing>
      uniform sampler2D lightDepth;
      float softShadow(vec3 coord) {
        vec2 disk=vec2(.0,1.);
        float shadow=0.;
        for(int i=0;i<80;i++) {
          // Equal-area taps with a smooth depth transition at grazing angles.
          float r=sqrt((float(i)+.5)/80.);
          vec2 uv=coord.xy+disk*r*vec2(.0047,.0059);
          float z=unpackRGBAToDepth(texture2D(lightDepth,uv));
          float delta=(coord.z-z)*4.;
          shadow+=smoothstep(.006,.029,delta)*(1.-smoothstep(.039,.15,delta));
          disk=mat2(-.737369,.67549,-.67549,-.737369)*disk;
        }
        return shadow/80.;
      }
      attribute float shade;
      attribute float chest;
      ${landmarkProfile}
      varying vec4 lens;
      uniform mat4 lightTransform;
      varying vec3 vN, vEye, vP;
      varying float vShadow;
      varying float vShade;
      void main() {
        vP=position;
        // Keep the anchor and tint in the undeformed surface coordinates.
        // Two smooth profiles give the areola a shoulder and the centre
        // a smaller rounded tip, including at a grazing viewing angle.
        vec4 raised=vec4(position+normal*relief(position).w,1.);
        vec4 mv=modelViewMatrix*raised;
        vShadow=softShadow((lightTransform*raised).xyz*.5+.5);
        vN=normalMatrix*normal;
        vEye=-mv.xyz;
        vShade=shade;
        gl_Position=projectionMatrix*mv;
        lens=vec4(gl_Position.xy,gl_Position.w,chest);
      }`,
    fragmentShader:`
      #include <common>
      #include <dithering_pars_fragment>
      varying vec3 vN, vEye, vP;
      varying float vShadow;
      varying float vShade;
      ${landmarkProfile}
      uniform bool reveal;
      uniform sampler2D implants;
      varying vec4 lens;
      float soft(float cosine,float spread) {
        return .5*(cosine+sqrt(cosine*cosine+spread));
      }
      void main() {
        vec3 n=normalize(vN), eye=normalize(vEye);
        // Evaluate the slope per pixel so the small tip does not reveal
        // the spacing of the subdivided vertices under a moving light.
        vec3 slope=mat3(viewMatrix)*relief(vP).xyz;
        n=normalize(n+slope-n*dot(slope,n));
        vec3 key=normalize(vec3(-.58,.87,.86));
        vec3 fill=normalize(vec3(.9,.32,.56));
        vec3 rim=normalize(vec3(.61,.84,-.7));
        float gloss=pow(max(0.,dot(n,normalize(eye+key))),18.);
        float edge=pow(1.-max(0.,dot(n,eye)),3.);
        vec3 light=vec3(.066,.086,.116)*(.94+.28*n.y);
        light+=vec3(.435,.464,.497)*soft(dot(n,key),.082);
        light+=vec3(.119,.146,.184)*soft(dot(n,fill),.13);
        light+=vec3(.221,.29,.372)*soft(dot(n,rim),.049);
        light+=vec3(.074,.082,.094)*gloss+vec3(.068,.099,.137)*edge;
        if (reveal && lens.w>0.) {
          vec4 implant=texture2D(implants,.5+.5*lens.xy/lens.z);
          // Alpha stores signed transmission to reject the far implant.
          float transmission=(2.*implant.a-1.)*sign(vP.x);
          float visible=smoothstep(0.,.16,lens.w)*step(.08,implant.a);
          light=mix(light,implant.rgb,visible*max(0.,transmission));
        }
        for(int i=0;i<4;i++) {
          float radius=marks[i].w;
          if (radius>0.) {
            float d=length(vP-marks[i].xyz)-radius;
            float aa=max(radius*.065,fwidth(d)*.7);
            float fillMask=1.-smoothstep(-aa,aa,d);
            // A translucent, muted red tint retains the surface lighting.
            vec3 tint=vec3(1.03,.42,.39);
            light*=mix(vec3(1.),tint,(radius>.01 ? .38 : .54)*fillMask);
          }
        }
        light*=1.-vec3(.63,.60,.56)*vShadow;
        gl_FragColor=vec4(light*vShade,1.);
        #include <encodings_fragment>
        #include <dithering_fragment>
      }`
  });
  const fine=refinement.at(-1);
  const fullIndex=new THREE.BufferAttribute(fine.triangles,1);
  const dragIndex=new THREE.BufferAttribute(refinement[0].triangles,1);
  const chest=new THREE.BufferAttribute(fine.filter.mask,1);
  const lines = new THREE.MeshBasicMaterial({color:0x69e1d2, wireframe:true, transparent:true, opacity:.53});
  const dots = new THREE.PointsMaterial({color:0x94fcf1, size:.0038});
  function makeView() {
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(meta.indices);
    const shadeCage=new THREE.BufferGeometry().setIndex(geometry.index);
    const surface = new THREE.Mesh(geometry, material);
    const smooth = new THREE.BufferGeometry();
    smooth.setIndex(fullIndex);
    smooth.setAttribute('chest',chest);
    smooth.setAttribute('position',new THREE.BufferAttribute(new Float32Array(fine.count*3),3));
    smooth.setAttribute('shade',new THREE.BufferAttribute(new Float32Array(fine.count),1));
    const solid = new THREE.Mesh(smooth,material.clone());
    // ShaderMaterial.clone only copies the array, not its Vector4 elements.
    solid.material.uniforms.marks.value=material.uniforms.marks.value.map(v=>v.clone());
    const caster=new THREE.Mesh(smooth,depthMaterial);
    shadowScene.add(caster);
    const shadowMap=new THREE.WebGLRenderTarget(shadowSize,shadowSize,{
      magFilter:THREE.NearestFilter,minFilter:THREE.NearestFilter,generateMipmaps:false
    });
    solid.material.uniforms.lightDepth.value=shadowMap.texture;
    const wire = new THREE.Mesh(geometry, lines);
    const points = new THREE.Points(geometry, dots);
    const group = new THREE.Group();
    group.add(solid,wire,points);
    scene.add(group);
    return {geometry,shadeCage,group,surface,solid,wire,points,caster,shadowMap,fullIndex,dragIndex,anchors:new Map(),shading:new Float32Array(meta.vertices)};
  }
  current = makeView();
  reference = makeView();
  new ResizeObserver(resize).observe(stage);
  resize();
}

function setVertices(view, positions) {
  if (positions.length !== 3*meta.vertices) throw Error('模型顶点数不匹配');
  const g = view.geometry;
  dirty = true;
  if (g.attributes.position) {
    const previous=g.attributes.position.array;
    let i=0;
    while(i<positions.length && previous[i]===positions[i]) i++;
    if (i===positions.length) return;
    previous.set(positions);
    g.attributes.position.needsUpdate = true;
  } else {
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  view.pending=true;
}

function resize() {
  const previous = homeDistance;
  const {clientWidth:w, clientHeight:h} = stage;
  if (!w || !h) return;
  // Supersample even on 1x displays, bounded by the device's buffer limits.
  const gl=renderer.getContext();
  const maxSide=Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),renderer.capabilities.maxTextureSize);
  const ratio=Math.min(Math.max(2,window.devicePixelRatio||1),maxSide/Math.max(w,h),Math.sqrt(12582912/(w*h)));
  if (ratio!==renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h / (comparing ? 2 : 1);
  camera.updateProjectionMatrix();
  homeDistance = Math.max(.912, .733 / camera.aspect) / Math.tan(14*Math.PI/180);
  if (previous && !focused) zoomBy(homeDistance / previous);
  dirty = true;
}

function zoomBy(factor, from, to=from) {
  const distance=camera.position.distanceTo(orbit.target);
  const ratio=THREE.MathUtils.clamp(factor*distance,orbit.minDistance,orbit.maxDistance)/distance;
  let anchor=orbit.target;
  if (from) {
    const box=canvas.getBoundingClientRect();
    const width=box.width/(comparing?2:1);
    const right=comparing && from.clientX>=box.left+width;
    const x=box.left+(right?width:0);
    const ndc={x:2*(from.clientX-x)/width-1,y:1-2*(from.clientY-box.top)/box.height};
    const view=hasImplants && (comparing ? !right : beforeOnly()) ? reference : current;
    const ray=new THREE.Raycaster();
    camera.updateMatrixWorld();
    ray.setFromCamera(ndc,camera);
    const hit=ray.intersectObject(view.surface,false)[0];
    const front=camera.getWorldDirection(new THREE.Vector3());
    // Use the actual depth at the cursor. Empty background uses the orbit plane.
    const depth=hit?hit.distance*ray.ray.direction.dot(front):distance;
    anchor=ray.ray.at(depth/ray.ray.direction.dot(front),new THREE.Vector3());
    const pixel=2*depth*ratio/(box.height*camera.projectionMatrix.elements[5]);
    const pan=new THREE.Vector3(from.clientX-to.clientX,to.clientY-from.clientY,0)
      .applyQuaternion(camera.quaternion).multiplyScalar(pixel);
    camera.position.lerp(anchor,1-ratio).add(pan);
    orbit.target.lerp(anchor,1-ratio).add(pan);
  } else camera.position.sub(anchor).multiplyScalar(ratio).add(anchor);
  orbit.update();
  dirty=true;
}

function viewAngle(degrees, distance = camera.position.distanceTo(orbit.target), height = 0) {
  const a = degrees * Math.PI / 180;
  camera.position.set(Math.sin(a),height,Math.cos(a)).setLength(distance).add(orbit.target);
  orbit.update();
}
function frame(local) {
  if (!current.geometry.boundingBox) return;
  const box = current.geometry.boundingBox;
  const size = box.getSize(new THREE.Vector3());
  const scale = size.y / 1.462;
  const target = sections[part].view;
  if (local && shapeControl && showShapeGuides) {
    const key=shapeControl[0];
    const paths=shapeLines(shapeControl);
    const bounds=new THREE.Box3();
    for (const {points} of paths) for (const point of points)
      bounds.expandByPoint(new THREE.Vector3(...point));
    if (!bounds.isEmpty() && key!=='scale') {
      const span=bounds.getSize(new THREE.Vector3());
      const rear=key==='back' || key==='*_glute' || key.startsWith('skel_spine_');
      const oblique=key==='skel_*_toe_base' || key==='*_foot' || key==='abdomen' || key==='*_projection'
        || sections.chest.groups['乳房形态'].includes(shapeControl);
      const angle=rear ? 180 : oblique ? (side==='right' ? -55 : 55) : 0;
      const width=oblique ? Math.hypot(span.x,span.z) : span.x;
      const distance=Math.max(.56,span.y*3.3,width*2.95/camera.aspect)+span.z/2;
      bounds.getCenter(orbit.target);
      focused=true;
      return viewAngle(angle,distance,oblique ? .16 : .035);
    }
    local=false;
  }
  focused = Boolean(local && target);
  if (!focused) {
    box.getCenter(orbit.target);
    orbit.target.z = 0;
    orbit.target.y -= .042 * scale;
    const fitHeight = homeDistance * scale;
    viewAngle(-14, Math.max(fitHeight, 2.2 * size.x / camera.aspect), .075);
  } else {
    const [y, span, x=0, z=0, angle=0] = target;
    const sign = side === 'right' ? -1 : 1;
    orbit.target.set(x*sign,y,z).multiplyScalar(scale);
    viewAngle(angle, span * scale / .49 * Math.max(1,.92/camera.aspect));
  }
}

const measureOverlay = new THREE.Group();
const guideLabels = [];

function setGuides(lines) {
  const resources = new Set();
  for (const item of measureOverlay.children) {
    resources.add(item.geometry);
    resources.add(item.material);
  }
  measureOverlay.clear();
  for (const resource of resources) resource.dispose();
  for (const {tag} of guideLabels) tag.remove();
  guideLabels.length = 0;
  dirty = true;

  let sphere;
  for (const {points, closed, label, color,site} of lines) {
    if (!points.length) continue;
    const path = points.map(p => new THREE.Vector3(...p));
    if (closed) path.push(path[0]);
    const tint = new THREE.Color(color).convertSRGBToLinear();
    if (path.length>1) {
      // WebGL lines can be just one device pixel wide. Use a camera-facing
      // ribbon with a dark edge, keeping the original 3D path and depth test.
      const geometry = new THREE.BufferGeometry().setFromPoints(path.flatMap(p=>[p,p]));
      const slopes=[], uv=[], indices=[];
      let length=0;
      for (const [i,point] of path.entries()) {
        const prev=path[i-1] ?? (closed ? path.at(-2) : point);
        const next=path[i+1] ?? (closed ? path[1] : point);
        const tangent=next.clone().sub(prev).normalize();
        slopes.push(...tangent.toArray(),...tangent.toArray());
        if (i) length+=point.distanceTo(prev);
        uv.push(length,-1,length,1);
        const j=i*2;
        if (i) indices.push(j-2,j-1,j, j,j-1,j+1);
      }
      geometry.setAttribute('slope',new THREE.Float32BufferAttribute(slopes,3));
      geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
      geometry.setIndex(indices);
      const material = new THREE.ShaderMaterial({
        side:THREE.DoubleSide,transparent:true,depthWrite:false,
        uniforms:{tint:{value:tint},alpha:{value:label ? 1 : .76},pixel:{value:new THREE.Vector2()}},
        vertexShader:`
          attribute vec3 slope;
          uniform vec2 pixel;
          varying vec2 dash;
          void main() {
            vec4 p=modelViewMatrix*vec4(position,1.);
            vec3 t=mat3(modelViewMatrix)*slope;
            vec2 d=t.xy*(-p.z)+p.xy*t.z;
            vec2 normal=vec2(-d.y,d.x)/max(length(d),.000001);
            p.xy+=normal*uv.y*1.5*pixel.y*(-p.z);
            gl_Position=projectionMatrix*p;
            dash=vec2(uv.x/pixel.x,uv.y);
          }`,
        fragmentShader:`
          uniform vec3 tint;
          uniform float alpha;
          varying vec2 dash;
          void main() {
            if (mod(dash.x,11.)>7.) discard;
            float edge=abs(dash.y);
            gl_FragColor=vec4(mix(tint,tint*.035,smoothstep(.42,.61,edge)),
                              alpha*(1.-smoothstep(.72,1.,edge)));
            #include <encodings_fragment>
          }`
      });
      const front = new THREE.Mesh(geometry,material);
      const back = new THREE.Mesh(geometry,material.clone());
      back.material.depthTest=false;
      back.material.uniforms.alpha.value=closed ? .37 : .75;
      back.renderOrder=2;
      front.renderOrder=3;
      measureOverlay.add(back,front);
    }
    if (!label) continue;
    if (!closed) {
      sphere ??= new THREE.SphereGeometry(1,12,8);
      const dot = new THREE.MeshBasicMaterial({color:tint,transparent:true,depthTest:false,depthWrite:false});
      for (const point of new Set([path[0], path.at(-1)])) {
        const end = new THREE.Mesh(sphere,dot);
        end.position.copy(point);
        end.renderOrder = 4;
        measureOverlay.add(end);
      }
    }
    const tag = document.createElement('span');
    tag.className = 'dimension-tag';
    tag.textContent = label;
    tag.style.color = '#' + color.toString(16).padStart(6, '0');
    canvas.after(tag);
    guideLabels.push({tag,path,site});
  }
}

function positionGuides(w,h) {
  camera.updateMatrixWorld();
  const angularPixel = 2 / (camera.projectionMatrix.elements[5] * h);
  const pixel = angularPixel * camera.position.distanceTo(orbit.target);
  // Lift the stroke slightly towards the camera to avoid flicker at skin contact.
  camera.getWorldDirection(measureOverlay.position).multiplyScalar(-Math.min(.0015,pixel));
  for (const item of measureOverlay.children) {
    if (item.material.isShaderMaterial) item.material.uniforms.pixel.value.set(pixel,angularPixel);
    else item.scale.setScalar(3.4 * pixel);
  }
  const placed = [], tools=$('viewTools');
  const limit = w - (comparing || tools.offsetWidth>tools.offsetHeight ? 8 : tools.offsetWidth+32);
  const top = (h < 400 ? 45 : 72) + (comparing ? 36 : 0);
  const bottom = h - (h < 400 ? 44 : 74);
  const clamp = (x,min,max) => Math.max(min,Math.min(x,max));
  for (const {tag,path,site} of guideLabels) {
    const bounds = new THREE.Box2();
    let left, right;
    for (const point of path) {
      const p = point.clone().project(camera);
      if (p.z < -1 || p.z > 1) continue;
      p.x = (1+p.x)*w/2;
      p.y = (1-p.y)*h/2;
      if (!left || p.x < left.x) left = p;
      if (!right || p.x > right.x) right = p;
      bounds.expandByPoint(p);
    }
    tag.hidden = !left || left.x > w || right.x < 0 || bounds.min.y > h || bounds.max.y < 0;
    if (tag.hidden) continue;
    tag.style.maxWidth=Math.max(1,limit-8)+'px';
    const width = tag.offsetWidth, height = tag.offsetHeight;
    const spaceLeft = left.x - width - 8, spaceRight = limit - width - right.x;
    const radial=site==='medial' || site==='lateral';
    const pointsLeft=(inspectionSide==='right') !== (site==='medial');
    const bilateral=shapeControl ? guideLabels.length>1 : guideMode==='width';
    const onLeft = radial ? (camera.position.z>orbit.target.z ? pointsLeft : !pointsLeft) :
      site ? spaceLeft>spaceRight : bilateral ? left.x+right.x < w :
      (Math.abs(spaceLeft-spaceRight) < 30 || Math.min(spaceLeft,spaceRight) > 32
      ? placed.length % 2 === 0 : spaceLeft > spaceRight);
    const anchor = onLeft ? left : right;
    const x = clamp(anchor.x + (onLeft ? -width-30 : 30),8,limit-width);
    const crowded = (onLeft ? spaceLeft : spaceRight) < 30;
    let y = anchor.y - height/2 + (crowded ? (placed.length%2 ? 34 : -34) : 0);
    if (site==='upper'||site==='lower') y=anchor.y-height/2+(site==='upper'?-38:38);
    y = clamp(y,top,bottom-height);
    for (const box of placed) {
      if (x < box.right+6 && x+width > box.left-6 && Math.abs(y-box.y) < height+6) {
        y = box.y+height*2+6 <= bottom ? box.y+height+6 : box.y-height-6;
      }
    }
    placed.push({left:x,right:x+width,y});
    const ax = clamp(anchor.x,0,w)-x, ay = clamp(anchor.y,0,h)-y;
    // Narrow viewports may place the text directly above or below the point.
    const startX = clamp(ax,0,width);
    const startY = ax > 0 && ax < width ? clamp(ay,0,height) : height/2;
    const dx = ax-startX, dy = ay-startY;
    tag.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    tag.style.setProperty('--start',startX+'px');
    tag.style.setProperty('--level',startY+'px');
    tag.style.setProperty('--length', Math.hypot(dx,dy)+'px');
    tag.style.setProperty('--angle', Math.atan2(dy,dx)+'rad');
  }
}

function render() {
  requestAnimationFrame(render);
  if (spinning && !$('pngDialog').open) orbit.update();
  if (dragUntil && performance.now()>=dragUntil) {
    dragUntil=0;
    dirty=true;
  }
  if (!dirty) return;
  dirty = false;
  drawFrame();
}

// Synchronous so PNG capture can copy this exact WebGL frame before
// the browser discards its drawing buffer, without another animation loop.
function drawFrame(fullQuality=false) {
  const w = canvas.clientWidth / (comparing ? 2 : 1), h = canvas.clientHeight;
  if (measureOverlay.children.length && w && h) positionGuides(w,h);
  renderer.setScissorTest(true);
  const views = comparing ? [hasImplants?reference:current,current] :
    [beforeOnly() && hasImplants ? reference : current];
  for (const [index,view] of views.entries()) {
    const x = index*w;
    measureOverlay.visible = index === 0;
    reference.group.visible = view === reference;
    current.group.visible = view === current;
    view.solid.visible = display === 'solid';
    if (xray && view===current && view.solid.visible) {
      const {target,layer}=implantView;
      // The camera belongs to the body scene, which renders after this pass.
      camera.updateMatrixWorld();
      const ratio=Math.min(renderer.getPixelRatio(),2048/Math.max(w,h));
      target.setSize(Math.max(1,Math.round(w*ratio)),Math.max(1,Math.round(h*ratio)));
      renderer.setRenderTarget(target);
      renderer.render(layer,camera);
      renderer.setRenderTarget(null);
    }
    if (view.solid.visible && view.pending) {
      buildSurface(view,!fullQuality && !!dragUntil && view.solid.geometry.hasAttribute('normal'));
    }
    if (view.solid.visible && view.shadowDirty) {
      current.caster.visible=view===current;
      reference.caster.visible=view===reference;
      renderer.setRenderTarget(view.shadowMap);
      renderer.render(shadowScene,shadowCamera);
      renderer.setRenderTarget(null);
      view.shadowDirty=false;
    }
    const p=view.solid.geometry.attributes.position.array;
    for(const [mark,{a,b,c,weights}] of view.anchors) {
      for(let k=0;k<3;k++) mark.setComponent(k,p[3*a+k]*weights.x+p[3*b+k]*weights.y+p[3*c+k]*weights.z);
    }
    view.wire.visible = display === 'wire';
    view.points.visible = display === 'points';
    renderer.setScissor(x, 0, w, h);
    renderer.setViewport(x, 0, w, h);
    renderer.render(scene,camera);
  }
  const inv = camera.quaternion.clone().invert();
  $('axes').innerHTML = ['#ff808c','#7de4b1','#86b9ff'].map((color,i) => {
    const v = new THREE.Vector3().setComponent(i,1).applyQuaternion(inv);
    const x = v.x*24, y = -v.y*24;
    return '<g fill="'+color+'"><line stroke="'+color+'" stroke-width="1.7" x1="0" y1="0" x2="'+x+'" y2="'+y+'"/>'+
      '<circle cx="'+x+'" cy="'+y+'" r="2.5"/><text text-anchor="middle" x="'+x*1.4+'" y="'+(y*1.35+4)+'">'+'XYZ'[i]+'</text></g>';
  }).join('');
  $('zoom').value = Math.round(homeDistance / camera.position.distanceTo(orbit.target)*100) + '%';
  const angle = orbit.getAzimuthalAngle()*180/Math.PI;
  document.querySelectorAll('[data-angle]').forEach(b => pressed(b, Math.cos((angle-Number(b.dataset.angle))*Math.PI/180) > .999));
}

// An asterisk in the key is replaced with the anatomical side at edit time.
const pc = (key, label) => [key, label, -3, 3, 'σ', .05];
const sections = {
  whole:{name:'全身体型',groups:{
    '整体比例':[['scale','整体缩放',-15,15,'%',.5], pc('body_000','整体丰满度'), pc('body_001','胸臀丰满度'), pc('body_002','腿部轮廓')],
    '脊柱长度':[pc('skel_spine_1','下段'),pc('skel_spine_2','中段'),pc('skel_spine_3','上段')]
  }},
  neck:{name:'颈部与肩部',view:[1.4,.73],groups:{
    '肩颈轮廓':[['neck','颈部厚度',-10,10],pc('skel_head','颈部长度'),pc('skel_*_arm','肩部宽度'),['*_shoulder','肩部厚度',-12,15]]
  }},
  chest:{name:'胸部',view:[1.242,.55,0,.075],groups:{
    '乳房形态':[['*_poleBalance','上下分布',-100,100,'%'],['*_roundness','轮廓圆润度',-100,100,'%'],
      ['*_lateralBias','内外分布',-100,100,'%'],['*_lowerLength','下缘延伸',-100,100,'%']],
    '轮廓微调':[['*_projection','前向突出',-15,45],['*_width','横向扩展',-10,12],['*_height','纵向扩展',-10,12],['*_upper','上部饱满度',-12,18],['*_lower','下部饱满度',-12,18]],
    '位置调整':[['*_outward','向外移动',-12,24],['*_lift','向上移动',-15,15]]
  }},
  waist:{name:'腰腹与背部',view:[1.095,.73],groups:{
    '躯干轮廓':[['waist','腰部宽度',-25,25],['abdomen','腹部突出',-25,35],['back','背部厚度',-14,18],pc('skel_spine_2','腰段长度')]
  }},
  hips:{name:'臀部与骨盆',view:[.86,.65,0,0,180],groups:{
    '臀胯轮廓':[['pelvis','骨盆外宽',-20,25],['*_glute','臀部突出',-20,35],pc('skel_*_leg','髋部间距')]
  }},
  arms:{name:'手臂与手',view:[1.14,.83,.396],groups:{
    '手臂轮廓':[['*_arm','上臂厚度',-10,15],['*_elbow','前臂厚度',-8,12],pc('skel_*_elbow','上臂长度'),pc('skel_*_hand','前臂长度')],
    '手部':[['*_hand','手掌与手指缩放',-12,12,'%'],pc('hand_000','掌指轮廓 1'),pc('hand_001','掌指轮廓 2')]
  }},
  legs:{name:'腿部与足部',view:[.435,1.13],groups:{
    '腿部轮廓':[['*_leg','大腿厚度',-15,19],['*_knee','小腿厚度',-10,14],pc('skel_*_knee','大腿长度'),pc('skel_*_foot','小腿长度')],
    '足部':[['*_foot','足部厚度',-5,6],pc('skel_*_toe_base','足部长度')]
  }}
};
function remember() {
  past.push(structuredClone(state));
  if (past.length>100) past.shift();
  future.length = 0;
  $('undo').disabled = false;
  $('redo').disabled = true;
}
function historyStep(from, to) {
  if (!from.length) return;
  to.push(state);
  state = from.pop();
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  const previous=hasImplants;
  refresh();
  if (step==='result' && previous!==hasImplants) goToStep(step);
  else panel();
}
function edit(action) {
  remember();
  action();
  refresh();
  panel();
}

function buttonRow(parent, items, active, action, style='row', label) {
  const row = document.createElement('div');
  row.className = style;
  if (label) {
    row.setAttribute('role','group');
    row.setAttribute('aria-label',label);
  }
  for (const [id,label] of Object.entries(items)) {
    const button = document.createElement('button');
    button.type='button';
    button.textContent = label;
    button.dataset.key=id;
    pressed(button,id===active);
    button.onclick = () => action(id);
    row.append(button);
  }
  parent.append(row);
  return row;
}
function select(parent, id, label, items, active, action) {
  const field = document.createElement('div');
  field.className='spec-field';
  const title = document.createElement('label');
  title.htmlFor=id;
  title.textContent=label;
  const input = document.createElement('select');
  input.id=id;
  for (const [key,text] of items) input.add(new Option(text,key));
  input.value = active;
  input.onchange = () => action(input.value);
  field.append(title,input);
  parent.append(field);
  return input;
}
function section(title) {
  const el = document.createElement('section');
  el.innerHTML = '<h3>'+title+'</h3>';
  settings.append(el);
  return el;
}
const sides = () => side==='both' ? ['left','right'] : [side];
const sideNames={both:'双侧联动',left:'左侧',right:'右侧'};
const keys = key => key.includes('*') ? sides().map(s => key.replace('*',s)) : [key];

// Guide landmarks in millimetres on the fixed Body v4 template. A pair of
// endpoints shows a direction or span. A plane through a landmark follows
// the skin; an optional clip keeps just the relevant part of that loop.
// These are control illustrations, not anatomical measurements.
const waistBand={at:[0,1015,165]};
const thighBand={at:[122,634,100],normal:[-.16,1,.06]};
const calfBand={at:[152,310,39],normal:[-.16,1,-.1]};
const palmBand={at:[557,980,91],normal:[.73,-.67,.15]};
const breastArc={at:[81,1235,166],normal:[1,0,0],
  clip:([,y,z])=>y>1.154 && y<1.327 && z>.09};
const shapePaths = {
  body_000:[waistBand,{...thighBand,both:true}],
  body_001:[{at:[81,1235,166]},{at:[90,873,-120]}],
  body_002:[{...thighBand,both:true},{...calfBand,both:true}],
  skel_spine_1:[{ends:[[0,864,-92],[0,1030,-76]]}],
  skel_spine_2:[{ends:[[0,1030,-76],[0,1180,-68]]}],
  skel_spine_3:[{ends:[[0,1180,-68],[0,1380,-79]]}],
  neck:[{at:[0,1455,82]}],
  skel_head:[{ends:[[0,1396,88],[0,1462,82]]}],
  'skel_*_arm':[{ends:[[0,1396,88],[193,1372,34]]}],
  '*_shoulder':[{at:[160,1375,53],normal:[1,.25,0]}],
  '*_poleBalance':[breastArc],
  '*_roundness':[breastArc],
  '*_lateralBias':[{at:[82,1236,166],clip:([x,,z])=>Math.abs(x)>.012 && z>.092}],
  '*_lowerLength':[{...breastArc,at:[81,1198,155],clip:([,y,z])=>y>1.158 && y<1.235 && z>.09}],
  '*_projection':[{at:[82,1236,166],clip:([x,,z])=>Math.abs(x)>.04 && Math.abs(x)<.125 && z>.11}],
  '*_width':[{at:[82,1236,166],clip:([x,,z])=>Math.abs(x)>.012 && z>.092}],
  '*_height':[breastArc],
  '*_upper':[{...breastArc,at:[81,1289,150],clip:([,y,z])=>y>1.235 && y<1.336 && z>.09}],
  '*_lower':[{...breastArc,at:[81,1198,155],clip:([,y,z])=>y>1.158 && y<1.235 && z>.09}],
  '*_outward':[{ends:[[12,1236,138],[125,1236,147]]}],
  '*_lift':[breastArc],
  waist:[{ends:[[-165,1012,18],[165,1012,18]]}],
  abdomen:[{at:[0,1017,166],clip:([,,z])=>z>.111}],
  back:[{at:[0,1205,-80],clip:([,,z])=>z<-.035}],
  pelvis:[{ends:[[-197,832,22],[197,832,22]]}],
  '*_glute':[{at:[94,872,-120],normal:[1,0,0],clip:([,y,z])=>y>.764 && y<.97 && z<-.05}],
  'skel_*_leg':[{ends:[[0,869,140],[127,871,99]]}],
  '*_arm':[{at:[265,1244,36],normal:[.73,-.68,-.06]}],
  '*_elbow':[{at:[447,1078,54],normal:[.72,-.68,.15]}],
  'skel_*_elbow':[{ends:[[178,1372,39],[364,1163,15]]}],
  'skel_*_hand':[{ends:[[364,1163,15],[515,1019,60]]}],
  '*_hand':[{ends:[[515,1019,60],[655,892,91]]}],
  hand_000:[{...palmBand,both:true}],
  hand_001:[{...palmBand,at:[574,962,94],both:true}],
  '*_leg':[thighBand],
  '*_knee':[calfBand],
  'skel_*_knee':[{ends:[[96,873,124],[138,462,58]]}],
  'skel_*_foot':[{ends:[[138,462,58],[178,85,-4]]}],
  '*_foot':[{at:[182,61,33],normal:[.15,0,1]}],
  'skel_*_toe_base':[{ends:[[180,76,-24],[196,47,100]]}]
};

const shapeBindings=new Map();
function shapeLines([key,name,,,unit='mm',,fallback=0]) {
  const mesh=hasImplants && (comparing || beforeOnly()) ? reference : current;
  const p=mesh.geometry.attributes.position.array;
  const color=measureColors[0], lines=[];
  const paired=key.includes('*');
  const labelFor=s=>{
    const value=state.values[key.replace('*',s)]??fallback;
    const prefix=paired ? (s==='left' ? '左' : '右') : '';
    const label=key.startsWith('skel_spine_') && part==='whole' ? '躯干'+name : name;
    return prefix+label+' · '+(value>0?'+':'')+value+' '+unit;
  };
  if (key==='scale') {
    const {min,max}=mesh.geometry.boundingBox;
    const x=max.x+.018*(max.y-min.y);
    return [{points:[[x,min.y,0],[x,max.y,0]],color,label:labelFor('')}];
  }
  for (const [i,path] of shapePaths[key].entries()) {
    const targets=paired ? sides() : path.both ? ['left','right'] : [''];
    for (const s of targets) {
      const id=key+i+s;
      let binding=shapeBindings.get(id);
      if (!binding) {
        const sign=s==='right' ? -1 : 1;
        const local=([x,y,z])=>[sign*x/1000,y/1000,z/1000];
        if (path.ends) {
          binding=path.ends.map(point=>{
            const [x,y,z]=local(point);
            let best=Infinity,a=0;
            for (let j=0; j<meta.template.length; j+=3) {
              const d=(meta.template[j]-x)**2+(meta.template[j+1]-y)**2+(meta.template[j+2]-z)**2;
              if (d<best) {best=d; a=j;}
            }
            return {a,b:a,t:0};
          });
        } else {
          const [nx,ny,nz]=path.normal??[0,1,0];
          binding=surfaceSection(meta.template,local(path.at),[sign*nx,ny,nz]);
          if (path.clip) {
            const outside=({point})=>!path.clip(point);
            const end=binding.findIndex(outside);
            if (end>=0) binding=binding.slice(binding.findLastIndex(outside)+1).concat(binding.slice(0,end));
          }
        }
        shapeBindings.set(id,binding);
      }
      const points=binding.map(({a,b,t})=>[0,1,2].map(k=>p[a+k]+t*(p[b+k]-p[a+k])));
      lines.push({points,color,closed:!path.ends && !path.clip,
        label:!i && (paired || s!=='right') ? labelFor(s) : ''});
    }
  }
  return lines;
}

// Explain what the field actually changes. None of the offsets are diagnoses.
const meanings = {
  '*_nippleX':'相对该侧中心，正值朝腋窝，负值朝胸骨。',
  '*_nippleY':'相对该侧中心，正值朝锁骨，负值朝下缘。',
  '*_skinTension':'仅调整模型的初始张力。数值越高，皮肤越绷紧。百分比表示滑块位置，不能由体表反推。',
  '*_support':'调低时组织更易下移，调高时更有支撑。百分比表示调节位置。',
  '*_tissueThickness':'默认 20 mm（2 cm）。覆盖越厚，上缘越柔和。可在“覆盖厚度”里用自测值估算。',
  '*_areolaX':'相对乳头向外或向内微调。',
  '*_areolaY':'相对乳头向上或向下微调。',
  scale:'整体等比缩放，包括四肢和躯干。百分比相对于基础网格，无法换算成身高或体重。',
  body_000:'调高后腰腹和四肢整体增厚。用于对齐外形，不能用于推断体脂率。',
  body_001:'调高后胸前与臀胯更丰满，胸部轮廓略向下移。多个区域同时变化。',
  body_002:'调高后小腿内外侧轮廓向内微调，大腿前侧趋平。没有单一的临床对应量。',
  skel_spine_1:'拉长骨盆上方的下躯干，改变腰线高度。分段取自模板骨架。',
  skel_spine_2:'拉长腰背中段，改变胸廓与骨盆间的距离。',
  skel_spine_3:'拉长胸廓上段，改变肩线与胸前轮廓的相对高度。',
  neck:'使颈根周围表面向外扩展。实际颈围需另行测量。',
  skel_head:'调节颈根到颈部切面的长度，不代表颈椎长度。',
  'skel_*_arm':'使肩部和同侧上肢远离躯干中线。肩宽与胸廓横径是不同尺寸。',
  '*_shoulder':'改变肩峰周围的外形厚度，不能区分肌肉与皮下脂肪。',
  '*_poleBalance':'负值让下部更饱满，正值让上部更饱满。可从侧面观察。',
  '*_roundness':'向左收窄弧顶，向右让弧顶周围更圆润。',
  '*_lateralBias':'负值偏向胸骨，正值偏向腋下。左右按模型自身方向区分。',
  '*_lowerLength':'向左收短下缘，向右延长下缘到胸壁的回转弧。',
  '*_projection':'使乳房中央轮廓向前突出。用于对齐术前侧面，不能当作假体凸度。',
  '*_width':'使内外侧轮廓向两侧展开。要记录患者基底直线宽度，请使用“基底宽”。',
  '*_height':'沿上下方向扩展轮廓，增加显示高度，不改变实测乳头位置。',
  '*_outward':'使该侧轮廓向腋侧移动，改变两乳之间的视觉间距。负值表示靠近中线。',
  '*_lift':'使轮廓整体上移。无法据此诊断乳房下垂程度或估算手术提升量。',
  '*_upper':'增加乳房上极向前的弧度，观察锁骨下方到乳峰之间的过渡。',
  '*_lower':'增加乳房下极向前的弧度，观察乳峰到下皱襞之间的形态。数值不表示皮肤长度。',
  '*_spread':'调高时，假体示意的局部位移更分散。百分比仅是图形控制值，不能代表实测弹性或脂肪占比。',
  waist:'使左右腰侧向外移动，改变正面腰线。腰围需用软尺另测。',
  abdomen:'使腹前壁轮廓向前移动，不区分腹壁、皮下或腹腔内成分。',
  back:'使胸背部轮廓向后扩展，也可能影响胸围。不能解释为脊柱曲度。',
  pelvis:'使臀胯两侧外轮廓变宽，不能据此测定骨盆骨性宽度。',
  '*_glute':'增加臀部向后的突出程度，观察腰臀和臀腿交界的弧度。',
  'skel_*_leg':'使髋部和同侧下肢向外移动。仅用于匹配双腿站距和比例。',
  '*_arm':'使肩肘之间的上臂外形增厚，不能直接换算成臂围。',
  '*_elbow':'使肘腕之间的前臂外形增厚，不代表肌肉量。',
  'skel_*_elbow':'增加肩到肘的模型骨段长度，前臂和手会随之移动。',
  'skel_*_hand':'增加肘到腕的模型骨段长度，手会随之移动。',
  '*_hand':'以腕关节为中心等比调整掌指大小。百分比相对于模板。',
  hand_000:'双手指根轮廓略鼓，掌部略收。属于组合形态参数。',
  hand_001:'双手指根轮廓略收，掌部略鼓。属于组合形态参数。',
  '*_leg':'增加髋膝之间大腿的体表厚度，不能直接换算成大腿围。',
  '*_knee':'增加膝踝之间小腿的体表厚度，不区分肌肉和脂肪。',
  'skel_*_knee':'增加髋至膝的模型骨段长度。单侧调整可能使双脚不在同一高度。',
  'skel_*_foot':'增加膝至踝的模型骨段长度。单侧调整可能使双脚不在同一高度。',
  '*_foot':'使踝足周围表面向外扩展，不代表足弓高度或水肿程度。',
  'skel_*_toe_base':'增加踝至趾根的模型骨段长度，不能换算成鞋码。'
};

function slider(parent, control, fields=keys(control[0])) {
  const [key,label,min,max,unit='mm',step=1,fallback=0]=control;
  const values = fields.map(k => state.values[k] ?? (typeof fallback==='function'?fallback(k):fallback));
  const row = document.createElement('div');
  row.innerHTML = '<div class="label"><span></span><div class="value"><input type="number" inputmode="decimal">'+unit+'</div></div><input type="range">';
  row.querySelector('span').textContent = label;
  const [number,range] = row.querySelectorAll('input');
  const guided=key==='scale' || Object.hasOwn(shapePaths,key);
  function activate(zoom=false) {
    if (!guided || (shapeControl===control && !zoom)) return;
    shapeControl=control;
    if (zoom && !showShapeGuides) {
      showShapeGuides=true;
      panel();
    } else if (showShapeGuides) {
      for (const el of settings.querySelectorAll('[data-shape]'))
        el.classList.toggle('guided',el===row);
      drawMeasurements();
    }
    if (zoom) frame(true);
  }
  if (guided) {
    row.dataset.shape=key;
    row.classList.toggle('guided',showShapeGuides && shapeControl===control);
    const locate=document.createElement('button');
    locate.type='button';
    locate.className='locate';
    locate.setAttribute('aria-label','定位'+label);
    locate.title='在模型上定位'+label;
    locate.innerHTML=label+'<i>'+icon('focus')+'</i>';
    row.querySelector('.label span').replaceWith(locate);
    locate.onclick=()=>activate(true);
    for (const input of [number,range]) {
      input.onfocus=input.onpointerdown=()=>activate();
    }
  }
  const meaning = document.createElement('p');
  meaning.className='meaning';
  meaning.id='meaning-'+key.replace('*','side');
  meaning.textContent=meanings[key];
  row.append(meaning);
  for (const input of [number,range]) {
    Object.assign(input,{min,max,step});
    input.setAttribute('aria-describedby',meaning.id);
    input.setAttribute('aria-label',label+(input===number?'数值':''));
  }
  function show(value) {
    const start = Math.max(0,-min/(max-min)*100);
    const end = (value-min)/(max-min)*100;
    range.style.setProperty('--start',Math.min(start,end)+'%');
    range.style.setProperty('--end',Math.max(start,end)+'%');
    number.value = value;
    range.value = value;
  }
  show(values[0]);
  if (values[0]!==values.at(-1)) {
    number.value = '';
    number.placeholder = '不同';
  }
  let editing = false;
  function assign(value) {
    if (!editing) remember();
    editing = true;
    show(value);
    for (const k of fields) state.values[k] = value;
    activate();
    refresh();
  }
  range.oninput = () => {
    assign(Number(range.value));
    dragUntil=performance.now()+140;
  };
  range.onchange = () => {
    editing=false;
    dragUntil=0;
    dirty=true;
  };
  number.onchange = () => {
    if (number.value!=='') {
      range.value = number.value;
      assign(Number(range.value));
    }
    editing = false;
  };
  number.onkeydown = e => { if (e.key==='Enter') number.blur(); };
  parent.append(row);
}

function implantControls() {
  const el = section('假体规格');
  el.id='implantSpec';
  const sizes=meta.catalog.flatMap(g=>g.sizes);
  el.querySelector('h3').insertAdjacentHTML('beforeend', '<span class="region">大陆登记 · '+sizes.length+' 款</span>');
  const idx = sides().map(s => state.refs[s] || '');
  const different = idx[0]!==idx.at(-1);
  const group = different ? null : meta.catalog.find(g => g.sizes.some(r => r[0]===idx[0]));
  const brands = [...new Set(meta.catalog.map(g => g.brand))];
  const choose = code => {
    if (idx.some(value=>value!==code)) edit(() => sides().forEach(s => state.refs[s]=code));
  };

  // The two routes share the same selection. Looking up a code never needs a
  // prior brand choice, and browsing the separate catalog remains read-only.
  el.insertAdjacentHTML('beforeend',
    '<search><form class="spec-field" id="modelFinder">'+
    '<label for="modelSearch">查找</label>'+
    '<input type="search" name="code" list="catalog" id="modelSearch" aria-label="查找大陆型号" placeholder="型号或容量，如 300 cc" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search">'+
    '</form><p id="modelError" role="status" class="warning"></p></search>');
  const search=$('modelSearch');
  function findCode(report) {
    const code=search.value.trim().toUpperCase();
    const found=sizes.find(r=>r[0].toUpperCase()===code);
    if (found) {
      choose(found[0]);
      $('implantModel')?.focus();
    } else if (code && report) {
      search.setAttribute('aria-invalid','true');
      search.setAttribute('aria-describedby','modelError');
      $('modelError').textContent='请选择列表中的完整型号。';
    }
  }
  search.oninput=()=>{
    search.removeAttribute('aria-invalid');
    search.removeAttribute('aria-describedby');
    $('modelError').textContent='';
  };
  search.onchange=()=>findCode(false);
  $('modelFinder').onsubmit=e=>{e.preventDefault();findCode(true);};

  const brandRow=document.createElement('div');
  brandRow.className='spec-field';
  brandRow.innerHTML='<span>品牌</span>';
  el.append(brandRow);
  buttonRow(brandRow,Object.fromEntries(brands.map(b=>[b,b+' · '+meta.catalog.find(g=>g.brand===b).name.split(' · ')[0]])),different ? '' : group?.brand, brand => {
    if (!different && brand===group?.brand) return;
    const rows = meta.catalog.find(g => g.brand===brand).sizes;
    choose(rows[Math.floor(rows.length/2)][0]);
  },'row','假体品牌');

  if (group) {
    const options = meta.catalog.filter(g => g.brand===group.brand);
    const row = group.sizes.find(r => r[0]===idx[0]);
    select(el,'implantSeries','系列',options.map(g=>[g.name,g.name.slice(g.name.indexOf(' · ')+3)]),group.name,name=>{
      const rows = options.find(g=>g.name===name).sizes;
      const closest = rows.reduce((a,b) => Math.abs(a[1]-row[1])<=Math.abs(b[1]-row[1])?a:b);
      choose(closest[0]);
    });
    const model=select(el,'implantModel','型号',group.sizes.map(([code,cc])=>[code, cc+' cc · '+code]),row[0],choose);
    model.setAttribute('aria-label','规格型号');
    const index=group.sizes.indexOf(row);
    for (const offset of [-1,1]) {
      const target=group.sizes[index+offset], button=document.createElement('button');
      button.type='button';
      button.id=offset<0?'smallerModel':'largerModel';
      const label=(offset<0?'上一规格':'下一规格')+(target?' · '+target[1]+' cc':'');
      button.setAttribute('aria-label',label);
      button.title=label;
      button.innerHTML='<i>'+icon('down')+'</i>';
      button.disabled=!target;
      button.onclick=()=>choose(target[0]);
      model.parentElement.append(button);
    }
    const [,,w,h,p] = row;
    el.insertAdjacentHTML('beforeend','<div class="dims">'+
      '<span>底宽<b>'+w+' mm</b></span><span>高度<b>'+h+' mm</b></span><span>凸度<b>'+p+' mm</b></span></div>');
  } else if (different) {
    el.insertAdjacentHTML('beforeend','<p class="availability">双侧联动会同时更换两侧型号。单独修改请先选左侧或右侧。</p>');
    selectionCards(el);
  }
  el.insertAdjacentHTML('beforeend','<figure id="projectionProfile" hidden></figure><p class="warning" id="implantLimit"></p>'+
    '<p class="availability">选择品牌会载入示例型号。逐款在售情况未核实。</p>');
  const library=section('假体图册');
  library.querySelector('h3').insertAdjacentHTML('beforeend','<span class="region">点图放大 · 只读查阅</span>');
  implantSizeChart(library, sides().map(s => [s, state.refs[s]]));
  if (!group) return;

  const [,,,,,key,di] = group.sizes.find(r=>r[0]===idx[0]);
  const upright=group.shape==='anatomic' ? '水滴形假体的上极逐渐收窄，最厚处更靠下。' :
    '圆形假体保留圆形底盘，最厚处略向下移，上极比水滴形更饱满。';
  library.insertAdjacentHTML('beforeend','<details><summary>规格的医学含义</summary><p>底宽与高度是产品左右和上下方向的尺寸。凸度是产品底面至最前点的距离。容量以 cc 标示，1 cc 等于 1 mL。它们不能直接换算成患者胸围、乳房突度变化或罩杯。</p><p>站立位下，'+upright+'实际形态受凝胶特性和组织支撑影响。</p><p>圆形与水滴形使用不同的曲面分布。模型按重力、组织与腔隙约束重新分配上下极容量。未测得逐款凝胶参数，未模拟表面工艺。</p></details>');
  const evidence = document.createElement('details');
  evidence.innerHTML='<summary>规格来源与适用范围</summary>';
  const pEl = document.createElement('p');
  pEl.textContent = group.registration+'。UDI-DI '+di+'。'+group.evidence+'。';
  const source = document.createElement('a');
  Object.assign(source,{href:'https://udi.nmpa.gov.cn/showDetailCX.html?deviceRecordKey='+encodeURIComponent(key),textContent:'查看药监局记录 ↗',target:'_blank',rel:'noreferrer'});
  pEl.append(source);
  evidence.append(pEl);
  library.append(evidence);
}

const sites={upper:'上极',medial:'内侧',lateral:'外侧',lower:'下极'};
const deepLayers={gland:'腺体',retroFat:'腺后脂肪',fascia:'筋膜',muscle:'胸大肌'};
const markerModes={none:'全部隐藏',nipple:'仅乳头',areola:'仅乳晕',both:'同时显示'};
const tensionControl=['*_skinTension','皮肤预张力',0,100,'%',1,50];
const supportControl=['*_support','组织支撑',0,100,'%',1,50];
const thicknessControl=['*_tissueThickness','预览覆盖厚度',8,100,'mm',.5,k=>anatomy[k.split('_')[0]].tissueThickness];
const markerControls=[
  ['*_nippleX','乳头向外',-30,50,'mm',1,k=>Math.round(anatomy[k.split('_')[0]].auto[0])],
  ['*_nippleY','乳头向上',-30,30,'mm',1,k=>Math.round(anatomy[k.split('_')[0]].auto[1])],
  ['*_areolaX','乳晕中心向外',-10,10],['*_areolaY','乳晕中心向上',-10,10]
];

function landmarkControls() {
  const el=section('乳头与乳晕标记');
  const modes=sides().map(s=>state.markers[s]??'both');
  buttonRow(el,markerModes,modes[0]===modes.at(-1)?modes[0]:'',value=>edit(()=>{
    for(const s of sides()) state.markers[s]=value;
    if (value!=='none' && display!=='solid') document.querySelector('[data-display=solid]').click();
  }));
  el.insertAdjacentHTML('beforeend','<p>左右以模特自身为准。隐藏标记会保留调整后的轮廓。</p>');
  const pos=section('术前位置微调');
  const reset=document.createElement('button');
  reset.textContent='恢复自动定位';
  reset.onclick=()=>edit(()=>{
    for (const s of sides()) for (const [k] of markerControls) delete state.values[k.replace('*',s)];
  });
  pos.querySelector('h3').append(reset);
  pos.insertAdjacentHTML('beforeend','<p class="warning" id="landmarkNote"></p>');
  pos.insertAdjacentHTML('beforeend','<p class="legend">乳头默认跟随弧顶。移动乳头会带动弧顶和乳晕，单独微调乳晕时周围曲面会轻微跟随。</p>');
  markerControls.forEach(row=>slider(pos,row));
}

// Dedicated, read-only phantom in a separate tab. The main plan, its
// individual measurements and its undo history are never replaced.
function reviewMode(startCode,openWide,{book,save}) {
  document.body.classList.add('reviewing');
  $('panelName').textContent='逐款核对';
  $('clear').hidden=$('workflow').hidden=$('shapeHints').hidden=true;
  $('stepActions').hidden=false;
  step='result';
  guideMode='off';
  const {first,order,plan,widePlan,protocol,snapshot,restore,grade,reasons}=implantReview;
  const codes=order(meta.catalog);
  const groups=new Map(meta.catalog.flatMap(g=>g.sizes.map(row=>[row[0],{group:g,row}])));
  const status=c=>confirmedImplants[c]?'approved':book.get(c)?.decision;
  const labels={approved:'已锁定',changes:'待调整',pending:'待核对',passed:'自动通过',restricted:'默认受限',flagged:'需复核'};
  const category=c=>status(c)??grade(implantAudit[c]);
  const drafts=new Map();
  let code,draft,stored,canReview,wide=false;
  const controls=section('标准条件');
  controls.className='review-controls';
  controls.innerHTML='<label for="reviewSku">选择型号</label><select id="reviewSku"></select>'+
    '<div class="row review-first"></div><p id="reviewCount"></p>'+
    '<div class="row"><button type="button" id="backSku">上一款</button><button type="button" id="nextSku">下一款</button>'+
    '<button type="button" id="unseen">下一待复核</button></div>'+
    '<a href="./review/index.html" id="auditIndex">全目录自动审核与对照图 ↗</a>'+
    '<a id="recheckLink" href="./review/recheck.html" hidden>查看本款原受限原因与新旧对比 ↗</a>'+
    '<p id="reviewCondition"></p>'+
    '<div id="reviewSpec"></div><p class="warning" id="reviewAlert" role="status"></p>'+
    '<button type="button" class="change-implant" id="wideCase" hidden></button>'+
    '<figure id="projectionProfile" hidden></figure>'+
    '<div class="row review-angles"></div><div id="reviewFeedback"><label for="reviewNote">本款修改意见（选填）</label>'+
    '<textarea id="reviewNote" rows="2" maxlength="400" placeholder="例如，上极再缓一点"></textarea>'+
    '<p>按下方按钮保存本款意见。</p></div>'+
    '<button type="button" id="exportReview" class="change-implant">导出核对记录</button>'+
    '<p id="saveLocation"></p><a href="./index.html">返回编辑器</a>';
  $('saveLocation').textContent=save?'决定和网格快照只存于本浏览器，清理数据前请导出记录。':
    '浏览器禁用了本地存储。记录仅在本页有效，关闭前请导出。';
  const picker=$('reviewSku');
  for (const c of codes) picker.add(new Option(c,c));
  for (const c of first) {
    const b=document.createElement('button');
    b.type='button'; b.textContent=c;
    b.onclick=()=>show(c);
    controls.querySelector('.review-first').append(b);
  }
  for (const [label,angle] of [['正面',0],['斜面',45],['侧面',90]]) {
    const b=document.createElement('button');
    b.type='button'; b.textContent=label;
    b.onclick=()=>{
      if (spinning) $('spin').click();
      viewAngle(angle);
    };
    controls.querySelector('.review-angles').append(b);
  }
  const detail=section('分侧复算');
  buttonRow(detail,{left:'左侧',right:'右侧'},inspectionSide,key=>{
    inspectionSide=key;
    for (const b of detail.querySelectorAll('button')) pressed(b,b.dataset.key===key);
    showCoverage();showMechanics();
  },'segments');
  detail.insertAdjacentHTML('beforeend','<div id="mechanicsReport"></div>');
  const previous=$('previousStep'),approve=$('nextStep');
  const needsReview=c=>['restricted','flagged','pending','changes'].includes(category(c));
  $('reviewNote').oninput=()=>drafts.set(code,$('reviewNote').value);
  $('wideCase').onclick=()=>show(code,!wide);

  function show(next,useWide=false) {
    const firstView=!code || useWide!==wide;
    code=next;
    wide=Boolean(useWide && implantAudit[code]?.wide);
    const {group,row:[,cc,w,h,p]}=groups.get(code);
    const at=codes.indexOf(code);
    $('reviewCount').textContent=(at+1)+' / '+codes.length+' 款　'+
      ['approved','passed','restricted','flagged','changes'].map(key=>{
        const count=codes.filter(c=>category(c)===key).length;
        return count ? count+' '+labels[key] : '';
      }).filter(Boolean).join('　');
    $('reviewCondition').textContent=(wide?'宽体型测试 · 整体缩放 +15% · 整体丰满度 +2σ':'默认曲线体型')+
      ' · 双侧同款 · 覆盖 20 mm · 支撑与预张力各 50% · 腔隙跟随底盘';
    $('reviewSpec').textContent=group.brand+' · '+group.name+' · '+cc+' cc · '+(group.shape==='round'?'圆形':'水滴形')+
      '　'+w+' × '+h+' × '+p+' mm';
    picker.value=code;
    for (const option of picker.options) {
      const c=option.value;
      option.textContent=labels[category(c)]+' · '+c+' · '+groups.get(c).row[1]+' cc';
    }
    for (const b of controls.querySelectorAll('.review-first button')) pressed(b,b.textContent===code);
    $('backSku').disabled=!at;
    $('nextSku').disabled=at===codes.length-1;
    $('unseen').disabled=!codes.some(c=>c!==code && needsReview(c));
    state=wide ? widePlan(code) : plan(code);
    let active=evaluate(state);
    draft=snapshot(meta,code,active);
    stored=confirmedImplants[code]??book.get(code);
    const locked=!wide && status(code)==='approved';
    const expected=locked?stored?.stamp:null;
    const drift=!!expected && expected!==draft.stamp;
    const audit=wide ? implantAudit[code]?.wide : implantAudit[code];
    let warning='';
    if (drift) {
      if (stored.baseline===draft.baseline && (!stored.restStamp || stored.restStamp===draft.restStamp)) {
        active=restore(meta,active,stored);
        warning='算法输出已变化。当前显示本地锁定的网格。';
      } else warning='当前输出与已确认记录不同，无法还原原网格。请复核版本。';
    } else {
      if (locked) warning='本款已锁定。';
      if (wide) warning='宽体型只用于复测，不更改默认条件和锁定记录。';
      if (audit?.stamp!==draft.stamp || audit.restStamp!==draft.restStamp) warning+='当前版本需要重新自动审核。';
      else if (audit.issues.length) warning+=implantReview.visibility(audit)+'。'+audit.issues.map(x=>reasons[x]).join('、')+'。';
      else warning+='已通过体积、包覆及 648 个视角的图形检查。';
      if (!draft.eligible) warning+='当前条件下仅供查看，不能锁定。';
    }
    canReview=draft.eligible && !locked && !wide;
    $('reviewAlert').textContent=warning;
    $('reviewAlert').classList.toggle('passed',!drift && audit?.stamp===draft.stamp && audit.restStamp===draft.restStamp && !audit.issues.length);
    $('recheckLink').hidden=!implantAudit[code]?.wide;
    $('recheckLink').href='./review/recheck.html#'+code;
    $('wideCase').hidden=!implantAudit[code]?.wide;
    $('wideCase').textContent=wide?'返回默认曲线体型':'对照宽体型测试';
    $('reviewFeedback').hidden=wide || !!confirmedImplants[code];
    $('reviewNote').value=drafts.get(code)??stored?.note??'';
    $('reviewNote').readOnly=locked;
    previous.hidden=wide || !!confirmedImplants[code];
    previous.textContent=locked?'解除本地锁定':'标为待调整';
    approve.textContent=wide?'宽体型测试 · 仅查看':locked?'已锁定':'确认并锁定本款';
    approve.disabled=!canReview;
    refresh(active);
    if (firstView) {
      resize();
      focused=true;
      if (wide) orbit.target.set(0,1.419,.139);
      else orbit.target.set(0,1.23,.1);
      viewAngle(36,(wide?1.04:.82)*Math.max(1,1.04/camera.aspect));
    }
    document.title=code+' · 逐款核对';
    const query='review='+encodeURIComponent(code)+(wide?'&wide=1':'');
    try { history.replaceState(null,'','?'+query); }
    catch { location.replace('#'+query); }
    settings.scrollTop=0;
  }

  async function decide(decision) {
    if (wide || confirmedImplants[code]) return;
    if (decision==='approved' && !canReview) return;
    const id=code;
    const record=decision?{...draft,decision,time:new Date().toISOString(),note:$('reviewNote').value.trim()}:null;
    previous.disabled=approve.disabled=true;
    try {
      if (save) await save(id,record,stored);
      else if (record) book.set(id,record);
      else book.delete(id);
      drafts.delete(id);
      if (id===code) show(code);
      notify(id+' · '+(record?labels[decision]:'已解除本地锁定'));
    } catch (error) { notify(error.message,true); }
    finally { previous.disabled=false; approve.disabled=!canReview; }
  }
  previous.onclick=()=>{
    if (status(code)!=='approved') decide('changes');
    else if (!confirmedImplants[code] && confirm('解除 '+code+' 的本地锁定并移除其快照？')) decide(null);
  };
  approve.onclick=()=>decide('approved');
  $('exportReview').onclick=()=>{
    const records=codes.filter(status).map(c=>({
      code:c, decision:status(c),stamp:confirmedImplants[c]?.stamp??book.get(c)?.stamp,
      restStamp:confirmedImplants[c]?.restStamp??book.get(c)?.restStamp,
      note:book.get(c)?.note??'',time:book.get(c)?.time
    }));
    download(new Blob([JSON.stringify({protocol,records},null,2)],{type:'application/json'}),'假体核对记录.json');
  };
  const adjacent=step=>codes[(codes.indexOf(code)+step+codes.length)%codes.length];
  picker.onchange=()=>show(picker.value);
  $('backSku').onclick=()=>show(adjacent(-1));
  $('nextSku').onclick=()=>show(adjacent(1));
  $('unseen').onclick=()=>{
    for (let j=1;j<codes.length;j++) if (needsReview(adjacent(j))) return show(adjacent(j));
  };
  show(groups.has(startCode)?startCode:first[0],openWide);
}

// In results, selecting one side controls both the profile and the optional
// tissue settings. In the catalog the side selector is already above the form.
function selectionCards(parent,interactive=false) {
  const info=document.createElement('div');
  const same=state.refs.left && state.refs.left===state.refs.right;
  info.className=same?'selection shared-spec':'selection';
  function inspect(s) {
    if (inspectionSide===s) return;
    inspectionSide=s;
    panel();
  }
  for (const s of same?['left']:['left','right']) {
    const code=state.refs[s];
    const group=code && meta.catalog.find(g=>g.sizes.some(r=>r[0]===code));
    const row=group && group.sizes.find(r=>r[0]===code);
    const switchSide=interactive && !same;
    const line=document.createElement(switchSide?'button':'div');
    const name=document.createElement('b'), spec=document.createElement('span');
    name.textContent=same?'双侧同款':sideNames[s];
    spec.textContent=row?group.brand+' · '+(same?'单侧 ':'')+row[1]+' cc':'未选假体';
    if (row) {
      const model=document.createElement('small');
      model.textContent=code;
      const dims=document.createElement('small');
      dims.textContent='宽\u00a0'+row[2]+' · 高\u00a0'+row[3]+' · 凸\u00a0'+row[4]+'\u00a0mm';
      spec.append(model,dims);
    }
    line.append(name,spec);
    if (switchSide) {
      line.type='button';
      line.id='selection-'+s;
      line.dataset.key=s;
      pressed(line,s===inspectionSide);
      line.onclick=()=>inspect(s);
    }
    info.append(line);
  }
  parent.append(info);
  if (interactive && same) {
    buttonRow(parent,{left:'左侧',right:'右侧'},inspectionSide,inspect,'segments','查看和调整的侧别');
  }
}

function planSummary() {
  const el=section('左右方案');
  el.id='effects';
  selectionCards(el,true);
  el.insertAdjacentHTML('beforeend','<figure id="projectionProfile" hidden></figure><p id="implantLimit" class="warning"></p>');
  return el;
}

function tissueDisclosure(id,label,summary,open,parent=settings) {
  const menu=document.createElement('details');
  menu.className='tissue-section';
  menu.id=id;
  menu.innerHTML='<summary><i>'+icon('down')+'</i>'+label+'<span></span></summary>';
  const trigger=menu.querySelector('summary');
  trigger.querySelector('span').textContent=summary;
  trigger.onclick=()=>{
    if (!menu.open) requestAnimationFrame(()=>{
      if (menu.isConnected && menu.open) trigger.scrollIntoView({block:'start'});
    });
  };
  menu.open=open;
  parent.append(menu);
  return menu;
}

function resultControls(expanded) {
  const el=section('围度对比');
  el.id='resultSummary';
  el.querySelector('h3').insertAdjacentHTML('beforeend','<span class="region">模型截面 · cm</span>');
  el.insertAdjacentHTML('beforeend','<table class="girth-table" aria-label="围度对比，单位厘米"><thead><tr><th scope="col">项目</th><th scope="col">术前</th><th scope="col">植入示意</th><th scope="col">变化</th></tr></thead>'+
    '<tbody id="girthChange"><tr><th scope="row">上胸围</th><td></td><td></td><td></td></tr><tr><th scope="row">下胸围</th><td></td><td></td><td></td></tr>'+
    '<tr><th scope="row">围差</th><td></td><td></td><td></td></tr></tbody></table>'+
    '<div class="estimate" aria-live="polite">预估罩杯<span>术前 <strong id="baseCup"></strong></span><span>植入后 <strong id="previewCup"></strong></span></div>'+cupNote+
    '<p id="fitWarning" class="warning"></p>');
  if (!hasImplants) {
    el.insertAdjacentHTML('beforeend','<p class="warning">未选假体，当前显示术前体型。</p>');
    return;
  }
  const plan=planSummary();
  const menu=tissueDisclosure('tissuePanel','组织与腔隙',sideNames[inspectionSide],expanded,plan);
  menu.querySelector('summary').setAttribute('aria-label','组织与腔隙 · '+sideNames[inspectionSide]);
  const effects=document.createElement('div');
  effects.id='tissueFields';
  menu.append(effects);
  slider(effects,thicknessControl,[inspectionSide+'_tissueThickness']);
  slider(effects,supportControl,[inspectionSide+'_support']);
  if (state.refs[inspectionSide]) mechanicsControls(effects,inspectionSide);
  else effects.insertAdjacentHTML('beforeend','<p class="warning">该侧未选假体，仅调整术前模型。</p>');
}

// Numeric inputs are optional scenario dimensions, never surgical advice.
// Keep invalid edits out of state, history and exported plans.
function mechanicsControls(parent,s) {
  const reset=document.createElement('button');
  reset.type='button';
  reset.textContent='重置腔隙与张力';
  reset.onclick=()=>edit(()=>{
    for (const k of ['pocketWidth','pocketHeight','skinTension']) delete state.values[s+'_'+k];
  });
  const heading=document.createElement('h3');
  heading.append('腔隙与张力',reset);
  parent.append(heading);
  slider(parent,tensionControl,[s+'_skinTension']);
  const fields=document.createElement('fieldset');
  fields.className='pocket';
  fields.innerHTML='<legend>腔隙范围 · mm</legend><p id="pocketHint">留空时跟随假体底宽和高度。数值只用于模拟边界受力，不代表剥离建议。</p>';
  const row=document.createElement('div');
  row.className='tape';
  for (const [key,label,dimension] of [['pocketWidth','宽度','width'],['pocketHeight','高度','height']]) {
    const id=s+'_'+key;
    const group=document.createElement('div');
    const name=document.createElement('label');
    name.htmlFor=id;
    name.textContent=label;
    const input=document.createElement('input');
    const [min,max]=measurementLimits.get(id);
    const nominal=anatomy[s].mechanics?.shell[dimension];
    Object.assign(input,{id,name:id,type:'number',inputMode:'decimal',min,max,step:.1,
      placeholder:nominal?'自动 '+nominal:'自动',value:state.values[id]??''});
    const error=document.createElement('span');
    error.className='field-error';
    error.id=id+'-error';
    error.textContent='请输入 '+min+' 至 '+max+' mm，最多一位小数。';
    function invalid(show) {
      error.hidden=!show;
      input.setAttribute('aria-invalid',String(show));
      input.setAttribute('aria-describedby','pocketHint'+(show?' '+error.id:''));
    }
    invalid(false);
    input.oninput=()=>{ if(input.validity.valid) invalid(false); };
    input.onblur=()=>{
      invalid(!input.validity.valid);
      if (!input.validity.valid) return;
      const value=input.value==='' ? undefined : input.valueAsNumber;
      if (state.values[id]===value) return;
      remember();
      if (value===undefined) delete state.values[id];
      else state.values[id]=value;
      refresh();
    };
    input.onkeydown=e=>{if (e.key==='Enter' && !e.isComposing) input.blur();};
    group.append(name,input,error);
    row.append(group);
  }
  fields.append(row);
  parent.append(fields);
  parent.insertAdjacentHTML('beforeend','<div id="mechanicsReport"></div>');
}

// Signed distance between two parallel supporting planes on the same
// lateral patch. A pure X maximum could select the arm or the thorax.
function lateralProjection(side) {
  const {sign,implant:g,mechanics:m}=anatomy[side];
  if (!hasImplants || !g || g.outOfBounds || m?.infeasible) return null;
  const a=70*Math.PI/180, dx=sign*Math.sin(a), dz=Math.cos(a);
  function support(view) {
    const p=view.geometry.attributes.position.array;
    let d=-Infinity;
    for (const id of meta.patches[side][0]) {
      const i=3*id;
      if (Math.abs(p[i+1]-g.y)>.00055*g.height || p[i+2]<g.z-.035) continue;
      d=Math.max(d,dx*p[i]+dz*p[i+2]);
    }
    return d;
  }
  const change=1000*(support(current)-support(reference));
  return Number.isFinite(change)?change:null;
}

function showMechanics() {
  const el=$('mechanicsReport');
  if (!el) return;
  const region=anatomy[inspectionSide], m=region.mechanics;
  if (!m) { el.replaceChildren(); return; }
  const mm=x=>Number(x.toFixed(1))+' mm';
  const cc=x=>Number.isFinite(x)?x.toFixed(1)+' cc':'未求解';
  const {shell}=m;
  const difference=shell.width-m.base;
  const warnings=[];
  if (difference>.05 && (!$('implantLimit') || region.implant.outOfBounds))
    warnings.push('假体底盘比模型基底宽 '+mm(difference)+'。');
  if (m.pinchX || m.pinchY) warnings.push('腔隙小于假体，按弹性边界受力计算，未裁小假体。');
  if (Math.abs(m.error)>.1) warnings.push('受网格约束，体表增量与目标相差 '+cc(Math.abs(m.error))+'。');
  if (region.implant.volumeConflict) warnings.push('本侧体积和包覆间隙冲突，假体透视已隐藏。');
  else if (region.implant.outOfBounds) warnings.push('本侧假体超出模型包覆范围，已隐藏透视。');
  if (m.infeasible) warnings.push('输入超出等效模型范围，体积平衡无解。');
  const lines=[
    [region.estimated?'估计基底宽':'模型基底宽',mm(m.base)],
    ['腔隙宽 × 高度',m.width+' × '+m.height+' mm'],
    ['最凸点低于底盘中心',mm(shell.drop*shell.height/2)],
    ['模拟压缩量 · 腺体 / 脂肪',m.glandLoss.toFixed(1)+' / '+cc(m.fatLoss)],
    ['体表增量目标',cc(m.target)],
    ['网格实算增量',cc(m.actual)]
  ];
  const list=rows=>'<dl class="mechanics-stats">'+rows.map(([name,value])=>
    '<div><dt>'+name+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
  const open=el.querySelector('details')?.open;
  const field=m.diffusion,fit=m.contactFit;
  const flank=lateralProjection(inspectionSide);
  const distribution=field ? [
    ['横向 / 纵向扩散半径',Math.sqrt(field.rx2).toFixed(1)+' / '+mm(Math.sqrt(field.ry2))],
    ['受压后腺体 / 脂肪',field.parts[0].cc.toFixed(1)+' / '+cc(field.parts[1].cc)],
    ...(fit ? [['前方承载比例',(100*field.fraction).toFixed(1)+'%'],
      ['邻近组织扩展范围',mm(fit.reach)],['扩展区最大位移',mm(fit.movement)]] : [])
  ] : [];
  if (flank!=null) distribution.push(['外缘斜向变化 · 70°',(flank>=.05?'+':'')+mm(flank)]);
  const layers=Object.entries(region.layers).map(([key,layer])=>{
    const source=layer.complete?'合计':layer.known!=null?'部分估计':'估计';
    return [sites[key]+' · '+source,mm(layer.effective)+' → '+mm(layer.loaded)];
  });
  el.innerHTML=list(lines)+'<p class="warning">'+warnings.join('')+'</p>'+
    '<p>受压组织会向周围移位，局部变薄和体积减少分开计算。</p>'+
    '<details'+(open?' open':'')+'><summary>模型受力与分区厚度</summary>'+
    '<p>压力、张力和受载厚度为模型计算值。扩散半径描述组织分布的宽度，不代表剥离范围。</p>'+
    list([['附加压力',m.p.toFixed(2)+' kPa'],['膜张力',m.T.toFixed(1)+' N/m'],
      ['等效面积比',m.Js.toFixed(3)],['边缘过渡长度',mm(m.transfer)],
      ...distribution,
      ['体积残差',Number.isFinite(m.error)?Math.abs(m.error).toFixed(4)+' cc':'未求解']])+
    (flank!=null?'<p>从正前方向本侧外转 70°，比较模型外缘与术前的位置。正值表示沿这个方向外移，包含侧向和前方分量。</p>':'')+
    (fit?'<p>前方承载比例是估算组织中直接覆盖假体正面的部分。其余组织仍参与周围形变，分区实测下限单独校验。</p>':'')+
    '<p>术前覆盖 → 模拟受载厚度</p>'+list(layers)+'</details>';
}

function coverageControls() {
  const s=inspectionSide, label=s==='left'?'左侧':'右侧';
  const simple=section(label+'覆盖厚度');
  simple.insertAdjacentHTML('beforeend',
    '<div class="estimate"><span>用于预览</span><strong id="coverageEstimate"></strong><span id="estimateSource"></span></div>'+
    '<p class="method">在图中标记处轻轻捏起一小折皮肤，用皮褶尺量两层合在一起的厚度，直接填读数。请勿用力挤压，不方便测量就留空。</p>'+
    '<label class="label">捏起的双层厚度<span class="value"><input id="selfFold" type="number" inputmode="decimal" placeholder="如 4" aria-label="捏起的双层厚度">cm</span></label>'+
    '<p>预览按双层读数的一半粗估。例如 4 cm 对应 2 cm。按压和位置会影响结果，无法据此测出深层组织厚度。</p>'+
    '<p class="warning" id="coverageHint"></p>');
  const key=s+'_selfFold', input=$('selfFold');
  const [min,max]=measurementLimits.get(key);
  Object.assign(input,{min,max,step:.1,value:state.values[key]??''});
  input.onchange=()=>{
    if (!input.checkValidity()) {
      input.value=state.values[key]??'';
      notify('请输入 '+min+' 至 '+max+' cm，保留一位小数');
      return;
    }
    remember();
    if (input.value==='') delete state.values[key];
    else state.values[key]=Number(input.value);
    delete state.values[s+'_tissueThickness'];
    refresh();
  };
  input.onkeydown=e=>{if(e.key==='Enter') input.blur();};
  const reset=document.createElement('button');
  reset.textContent='恢复默认 2 cm';
  reset.onclick=()=>edit(()=>{
    delete state.values[key];
    delete state.values[s+'_tissueThickness'];
  });
  simple.querySelector('h3').append(reset);
  const details=document.createElement('details');
  details.id='coverageDetails';
  details.innerHTML='<summary>已有超声报告？可选填分区数据</summary>';
  settings.append(details);
  const record=section('术前超声 · '+label);
  record.querySelector('h3').insertAdjacentHTML('beforeend','<span class="region">单位 mm</span>');
  const mode=state.coverageModes[s]||'split';
  buttonRow(record,{split:'皮肤和脂肪分填',total:'直接填两层合计'},mode,key=>{
    edit(()=>state.coverageModes[s]=key);
    $('coverageDetails').open=true;
  });
  const columns=mode==='split'?{skin:'皮肤',fat:'皮下脂肪',sum:'浅层合计'}:{total:'皮肤＋皮下脂肪'};
  const deep=section('深层覆盖 · '+label);
  deep.querySelector('h3').insertAdjacentHTML('beforeend','<span class="region">单位 mm</span>');
  const tables=[columns,deepLayers].map((fields,i)=>{
    const table=document.createElement('table');
    table.className='thickness';
    table.innerHTML='<thead><tr><th>测点</th>'+Object.values(fields).map(v=>'<th>'+v+'</th>').join('')+'</tr></thead>';
    (i?deep:record).append(table);
    return table.createTBody();
  });
  const pinch=document.createElement('details');
  pinch.innerHTML='<summary>另记双层捏夹厚度 · mm</summary><p>由医生使用卡尺记录折叠软组织的实测值。单独保存，不折半，不参与形变。</p><div class="tape"></div>';
  for (const [site,name] of Object.entries(sites)) {
    const [row,deepRow]=tables.map(body=>body.insertRow());
    row.id='site-'+site;
    row.insertCell().textContent=deepRow.insertCell().textContent=name;
    for (const [field,title] of Object.entries({...columns,...deepLayers,pinch:'双层捏夹'})) {
      if (field==='sum') {row.insertCell().id='sum-'+site;continue;}
      const input=document.createElement('input');
      const id=s+'_'+site+'_'+field;
      const [min,max]=measurementLimits.get(id);
      Object.assign(input,{type:'number',id,min,max,step:.1,placeholder:'—',value:state.values[id]??''});
      input.setAttribute('aria-label',label+name+title+'厚度');
      input.onchange=()=>{
        if (!input.checkValidity()) {
          input.value=state.values[id]??'';
          notify('请输入 '+min+' 至 '+max+' mm，保留一位小数');
          return;
        }
        remember();
        if (input.value==='') delete state.values[id];
        else state.values[id]=Number(input.value);
        if (field!=='pinch') refresh();
      };
      input.onkeydown=e=>{if(e.key==='Enter') input.blur();};
      if (field==='pinch') {
        const item=document.createElement('label');
        item.append(name,input);
        pinch.querySelector('.tape').append(item);
      } else if (Object.hasOwn(deepLayers,field)) deepRow.insertCell().append(input);
      else row.insertCell().append(input);
    }
  }
  record.insertAdjacentHTML('beforeend','<p class="legend" id="coverageSummary"></p><p>同侧、同点录入超声报告中的单层厚度。浅层合计只含皮肤和皮下脂肪，分填时需两项齐全。切换方式会保留另一组记录。</p>');
  deep.insertAdjacentHTML('beforeend','<p>腺体指乳腺实质层。腺后脂肪位于乳腺与胸肌之间，筋膜指胸大肌表面的筋膜。只填报告中能独立区分且互不重叠的层。未测留空，明确缺如才填 0。</p><p>筋膜和胸大肌厚度仅随方案记录。</p>');
  deep.append(pinch);
  details.append(record,deep);
  details.ontoggle=drawMeasurements;
}


// Older plans can supply a cross section and a refinement weight. New
// plans use the fitted torso and the default shape correction in geometry.js.
const measurementLimits = new Map([['bust',[35,180]], ['under',[35,180]],
  ['chestWidth',[1,90]], ['chestDepth',[1,90]]]);
for (const s of ['left','right']) {
  measurementLimits.set(s+'_shapeDetail',[0,100]);
  measurementLimits.set(s+'_spread',[0,100]);
  measurementLimits.set(s+'_selfFold',[.1,20]);
  for (const key of ['pocketWidth','pocketHeight']) measurementLimits.set(s+'_'+key,[40,220]);
  for (const [key,,min,max] of [supportControl,tensionControl,thicknessControl,...markerControls])
    measurementLimits.set(key.replace('*',s),[min,max]);
  measurementLimits.set(s+'_baseWidth',[1,35]);
  measurementLimits.set(s+'_snN',[.1,100]);
  measurementLimits.set(s+'_nImf',[.1,100]);
  for(const site of Object.keys(sites)) {
    for(const field of ['skin','fat','total','pinch']) measurementLimits.set(s+'_'+site+'_'+field,[.1,200]);
    for(const field of Object.keys(deepLayers)) measurementLimits.set(s+'_'+site+'_'+field,[0,200]);
  }
}
function bodyPresets() {
  const el=section('体型预设');
  el.className='body-presets';
  const shapes = {'平均':[0,0],'纤细':[-1.1,-.4],'曲线':[-1,1.4],'厚实':[1.1,-.5]};
  const active=Object.keys(shapes).find(k=>shapes[k].every((v,i)=>v===(state.values['body_00'+i]??0)));
  buttonRow(el,Object.fromEntries(Object.keys(shapes).map(k=>[k,k])),active,key=>{
    if (key!==active) edit(()=>{[state.values.body_000,state.values.body_001] = shapes[key];});
  },'row','体型预设');
}
function patientControls(expanded) {
  bodyPresets();
  const el = section('术前测量');
  el.id='patientMeasures';
  const hints=document.createElement('button');
  hints.type='button';
  hints.id='measureHints';
  hints.textContent='测量线';
  hints.setAttribute('role','switch');
  hints.setAttribute('aria-checked',String(showMeasurementLines));
  hints.onclick=()=>{
    showMeasurementLines=!showMeasurementLines;
    hints.setAttribute('aria-checked',String(showMeasurementLines));
    drawMeasurements();
  };
  el.querySelector('h3').append(hints);
  buttonRow(el,{tape:'围度',width:'基底宽',surface:'贴肤路径'},guideMode,key=>{
    guideMode=key;
    panel();
    if (key==='width'||key==='surface') frame(true);
  },'row','术前测量项目');
  const sub=document.createElement('div');
  el.append(sub);
  hints.insertAdjacentHTML('beforebegin','<span class="region">cm</span>');
  const widths=guideMode==='width';
  const surface=guideMode==='surface';
  if (surface) {
    sub.innerHTML='<p class="method">自然站立，双臂放松。沿同侧体表用软尺分段测量。<br><b class="mint">SN–N</b> · 两锁骨间正中凹陷至乳头中心。<br><b class="amber">N–IMF</b> · 从乳头中心沿下极贴肤量至乳房与胸壁交界的下皱襞。下缘遮住皱襞时，终点仍在皱襞处。</p>';
    for (const s of ['left','right']) {
      const prefix=s==='left'?'左':'右';
      sub.insertAdjacentHTML('beforeend','<div class="tape"><label class="mint">'+prefix+'侧 SN–N<input id="'+s+'_snN" type="number" placeholder="自然位"></label>'+
        '<label class="amber">'+prefix+'侧 N–IMF<input id="'+s+'_nImf" type="number" placeholder="自然位"></label></div>');
    }
    sub.insertAdjacentHTML('beforeend','<p class="warning" id="landmarkNote"></p><p>仅随方案记录，不驱动形变。乳头端点可在“乳头乳晕”中校准，皱襞点为估计位置。虚线只演示路线。自然位与牵拉位分开记录，牵拉测量交给医生。</p>');
  } else if (widths) {
    sub.innerHTML='<div class="tape"><label class="mint">左乳基底宽<input id="left_baseWidth" type="number"></label>'+
      '<label class="amber">右乳基底宽<input id="right_baseWidth" type="number"></label></div><p class="warning" id="baseNote"></p>'+
      '<p class="method">医生测量 · 站立位。用卡尺量单侧乳房从胸壁开始隆起的内缘到可触及外缘的水平直线距离。请勿用软尺绕过乳峰。</p>'+
      '<p>左右分别填写。虚线端点由网格估计，输入只校准预览的横向边界。边界不清时留空。</p>';
  } else {
    sub.innerHTML='<div class="tape"><label class="mint">上胸围<input id="bust" type="number" aria-describedby="bustHint"></label>'+
      '<label class="amber">下胸围<input id="under" type="number" aria-describedby="underHint"></label>'+
      '<span id="bustHint">经过乳房最丰满处绕一周</span><span id="underHint">在乳房下缘紧下方绕一周</span></div>'+
      '<div id="preopCup" aria-live="polite" hidden><div class="estimate">术前预估罩杯<strong></strong><span></span></div>'+cupNote+'</div>'+
      '<p id="measured" aria-live="polite"></p>'+
      '<p class="method">自然站立，双臂放松，正常呼吸。软尺贴合不勒紧，背后保持水平。两项填好后自动拟合。</p>';
  }
  for (const input of sub.querySelectorAll('input')) {
    const id=input.id;
    const [min,max]=measurementLimits.get(id);
    input.closest('label').htmlFor=id;
    Object.assign(input,{min,max,step:.1,inputMode:'decimal',enterKeyHint:id==='bust'?'next':'done',value:state.values[id]??''});
    if (surface) input.onfocus=drawMeasurements;
    input.onchange=()=>{
      if (!input.checkValidity()) {
        input.value=state.values[id]??'';
        input.oninput?.();
        notify('输入范围 '+input.min+' 至 '+input.max+' cm，保留一位小数');
        return;
      }
      remember();
      if (input.value) state.values[id]=Number(input.value);
      else delete state.values[id];
      if (!surface) refresh();
    };
    input.onkeydown=e=>{
      if (e.key!=='Enter' || e.isComposing) return;
      if (id==='bust' && input.validity.valid) $('under').focus();
      else input.blur();
    };
  }
  if ($('preopCup')) {
    const output=$('preopCup'), upper=$('bust'), lower=$('under');
    upper.oninput=lower.oninput=()=>{
      const gap=upper.valueAsNumber-lower.valueAsNumber;
      output.hidden=!(gap>0 && upper.validity.valid && lower.validity.valid);
      output.querySelector('strong').textContent=cupEstimate(gap);
      output.querySelector('span').textContent=output.hidden?'':'围差 '+gap.toFixed(1)+' cm';
    };
    upper.oninput();
  }
  const options = {'unknown':'未确定','glandular':'腺体为主','mixed':'混合型','fatty':'脂肪为主'};
  const selected=sides().map(s=>state.tissue[s]||'unknown');
  const name=selected[0]===selected.at(-1)?options[selected[0]]:'左右不同';
  const tissue=tissueDisclosure('preopTissue','组织与支撑',sideNames[side]+' · '+name,expanded);
  buttonRow(tissue,sideNames,side,value=>{side=value;panel();},'segments','调整组织的侧别');
  tissue.insertAdjacentHTML('beforeend','<h3>组织类型</h3>');
  buttonRow(tissue,options,selected[0]===selected.at(-1)?selected[0]:'',key=>edit(()=>{
    // Scenario presets only. Ultrasound layers override inferred composition.
    for (const s of sides()) {
      state.tissue[s]=key;
      state.values[s+'_spread']=standingMechanics.preset(key).spread;
    }
  }),'row','组织类型');
  tissue.insertAdjacentHTML('beforeend','<p>请按医生评估选择，未评估时保留“未确定”。分层实测值优先于类型估算。</p>');
  slider(tissue,['*_spread','形变分散程度',0,100,'%',1,50]);
  slider(tissue,supportControl);
}

function goToStep(key) {
  step=key;
  settings.scrollTop=0;
  const result=key==='result';
  if (result && !state.refs[inspectionSide]) inspectionSide=state.refs.right?'right':'left';
  if (comparing!==(result && hasImplants)) $('compare').click();
  panel({resetEffects:true});
  if (part==='chest') {
    frame(key!=='before'||!['measure','shape'].includes(preop));
    $('panelName').focus();
  }
}

function panel({resetEffects=false}={}) {
  const page=sections[part], lastScroll=settings.scrollTop;
  const active=document.activeElement;
  const restore=!resetEffects && settings.contains(active);
  const effectsOpen=!resetEffects && !!$('tissuePanel')?.open;
  const tissueOpen=!resetEffects && !!$('preopTissue')?.open;
  const coverageOpen=!resetEffects && !!$('coverageDetails')?.open;
  const chest=part==='chest', before=chest && step==='before';
  $('panelName').textContent=chest?'胸部方案':page.name;
  if (chest) $('panelName').setAttribute('aria-describedby','step-'+step);
  else $('panelName').removeAttribute('aria-describedby');
  $('workflow').hidden=$('stepActions').hidden=!chest;
  $('savePngBtn').hidden=!chest || step!=='result';
  $('clear').hidden=chest && step==='result';
  $('clear').querySelector('span').textContent=chest && step==='implant'?'清除'+(side==='both'?'双侧':sideNames[side])+'假体':
    before && preop==='measure'?'重置测量与组织':'重置本组';
  $('clear').disabled=chest && step==='implant' && !sides().some(s=>state.refs[s]);
  dirty=true;
  settings.replaceChildren();
  if (chest) {
    const order=Object.keys(chestSteps), index=order.indexOf(step);
    for(const [i,button] of Array.from($('workflow').querySelectorAll('button')).entries()) {
      pressed(button,i===index);
      if (i===index) button.setAttribute('aria-current','step');
      else button.removeAttribute('aria-current');
      button.classList.toggle('past',i<index);
    }
    $('previousStep').hidden=index===0;
    $('previousStep').textContent=step==='result'?(hasImplants?'修改假体':'选择假体'):'上一步';
    $('previousStep').onclick=()=>goToStep(order[index-1]);
    $('nextStep').hidden=step==='result';
    if (step!=='result') {
      $('nextStep').innerHTML='下一步 · '+(step==='implant' && !hasImplants?'查看术前围度':chestSteps[order[index+1]])+'<i>'+icon('down')+'</i>';
      $('nextStep').onclick=()=>goToStep(order[index+1]);
    }
    if (before) {
      buttonRow(settings,preopGroups,preop,id=>{
        preop=id;
        settings.scrollTop=0;
        panel();
        if (id!=='measure') frame(true);
      },'preop-groups','术前调整类别');
    }
  }
  const shape=before && preop==='shape';
  const groups=chest && !shape ? {} : page.groups;
  const controls=Object.values(groups).flat();
  if (!controls.includes(shapeControl)) shapeControl=controls[0];
  $('shapeHints').hidden=!shapeControl;
  pressed($('shapeHints'),showShapeGuides);
  $('focus').disabled=!page.view && !(shapeControl && showShapeGuides);
  if (before && preop==='coverage') {
    buttonRow(settings,{left:'左侧',right:'右侧'},inspectionSide,key=>{
      inspectionSide=key;
      panel();
    },'segments','调整覆盖厚度的侧别');
  } else if (chest ? step!=='result' && !(before && preop==='measure') : controls.some(r=>r[0].includes('*'))) {
    buttonRow(settings,sideNames,side,value=>{
      side=value;
      panel();
      if (focused && (part==='arms' || shapeControl)) frame(true);
    },'segments','调整侧别');
  }
  if (before) {
    if (preop==='measure') patientControls(tissueOpen);
    if (preop==='landmarks') landmarkControls();
    if (preop==='coverage') {
      coverageControls();
      $('coverageDetails').open=coverageOpen;
    }
  } else if (chest) {
    if (step==='implant') implantControls();
    else resultControls(effectsOpen);
  }
  showMeasurements();
  if (shapeControl && showShapeGuides) {
    settings.insertAdjacentHTML('beforeend','<p class="guide-help">点击参数名定位到对应部位。虚线旁的数值表示模型调节量。</p>');
  }
  if (part==='whole') bodyPresets();
  const firstSigma=controls.find(control=>control[4]==='σ');
  for (const [title,rows] of Object.entries(groups)) {
    const el = section(title);
    if (rows.includes(firstSigma)) {
      el.insertAdjacentHTML('beforeend','<p class="legend">σ 表示模型中的变化幅度，不能作为人体测量单位。</p>');
    } else if (title==='乳房形态') {
      const presets={'原形':[0,0,0,0],'水滴':[-65,25,10,55],'圆润':[30,75,0,10],'锥形':[-10,-75,0,-25]};
      buttonRow(el,Object.fromEntries(Object.keys(presets).map(k=>[k,k])),null,key=>edit(()=>{
        presets[key].forEach((value,i)=>{
          for (const k of keys(rows[i][0])) state.values[k]=value;
        });
      }));
      const buttons=el.querySelectorAll('.row button');
      el.oninput=el.onchange=()=>{
        for (const b of buttons) pressed(b,presets[b.dataset.key].every((value,i)=>
          keys(rows[i][0]).every(k=>(state.values[k]??0)===value)));
      };
      el.onchange();
      el.insertAdjacentHTML('beforeend','<p class="legend">百分比表示调节幅度。选择「原形」仅还原以下四项。</p>');
    }
    rows.forEach(row => slider(el,row));
  }
  $('clear').onclick = () => edit(()=>{
    if (chest) {
      if (step==='implant') {
        for (const s of sides()) delete state.refs[s];
        return;
      }
      if (preop==='coverage') {
        delete state.coverageModes[inspectionSide];
        delete state.values[inspectionSide+'_selfFold'];
        delete state.values[inspectionSide+'_tissueThickness'];
        for(const site of Object.keys(sites)) for (const f of ['skin','fat','total','pinch',...Object.keys(deepLayers)])
          delete state.values[inspectionSide+'_'+site+'_'+f];
        return;
      }
      if (preop==='landmarks') {
        for(const s of sides()) {
          delete state.markers[s];
          for(const [k] of markerControls) delete state.values[k.replace('*',s)];
        }
        return;
      }
      if (preop==='measure') {
        delete state.values.bust;
        delete state.values.under;
        delete state.values.chestWidth;
        delete state.values.chestDepth;
        for (const s of ['left','right']) {
          delete state.tissue[s];
          for (const k of ['baseWidth','snN','nImf','spread','support']) delete state.values[s+'_'+k];
        }
        return;
      }
      if (preop==='shape') for (const s of sides()) delete state.values[s+'_shapeDetail'];
    }
    for (const [key] of controls) for (const k of keys(key)) delete state.values[k];
  });
  settings.scrollTop=lastScroll;
  // Keep the initiating control in focus across edits, including when the
  // selected model just reached the first or last size in a series.
  if (restore) {
    const target=active.id ? $(active.id) : active.dataset.key ?
      settings.querySelector('[data-key="'+CSS.escape(active.dataset.key)+'"]') : null;
    if (target?.disabled && $('implantModel')) $('implantModel').focus();
    // On a sticky side switch, native focus scrolls to the button's original
    // position and hides the fields the user is comparing.
    else target?.focus({preventScroll:effectsOpen && !!target.closest('#effects > .selection, #effects > .segments')});
  }
  drawMeasurements();
}

function download(blob, filename) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),10000);
}
function connectControls() {
  $('shapeHints').onclick=()=>{
    showShapeGuides=!showShapeGuides;
    panel();
  };
  $('xray').onclick=()=>{
    if (display!=='solid') document.querySelector('[data-display=solid]').click();
    xray=!xray;
    showCoverage();
    dirty=true;
  };
  buttonRow($('workflow'),chestSteps,step,goToStep,'stepper');
  for (const [i,b] of Array.from($('workflow').querySelectorAll('button')).entries()) {
    b.id='step-'+b.dataset.key;
    b.setAttribute('aria-controls','settings');
    b.insertAdjacentHTML('afterbegin','<span aria-hidden="true">'+(i+1)+'</span>');
  }
  for (const [key,page] of Object.entries(sections)) {
    const button = document.createElement('button');
    button.innerHTML='<i>'+icon(key)+'</i>'+page.name;
    button.dataset.part=key;
    pressed(button,part===key);
    button.onclick=()=>{
      part=key;
      document.querySelectorAll('.nav-scroll button').forEach(b=>pressed(b,b===button));
      button.scrollIntoView({block:'nearest',inline:'nearest'});
      settings.scrollTop=0;
      panel();
      if (focused) frame(true);
    };
    $('parts').append(button);
  }
  document.querySelector('.nav-scroll button[aria-pressed=true]').scrollIntoView({block:'nearest',inline:'center'});
  $('undo').onclick = ()=>historyStep(past,future);
  $('redo').onclick = ()=>historyStep(future,past);
  $('reset').onclick=()=>{
    side='both'; inspectionSide='left'; preop='measure'; guideMode='tape'; showMeasurementLines=true;
    remember();
    state=structuredClone(initial);
    refresh();
    goToStep('before');
  };
  document.addEventListener('keydown',e=>{
    if ($('pngDialog').open) return;
    if ((e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='z' && !['INPUT','TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault();
      $(e.shiftKey?'redo':'undo').click();
    }
  });
  document.addEventListener('click', e=>{
    $('menu').hidden = !e.target.closest('#plans') || !$('menu').hidden;
    $('plans').setAttribute('aria-expanded',String(!$('menu').hidden));
  });
  $('save').onclick = ()=>download(new Blob([JSON.stringify({version:'body-v4',state}, null, 2)],{type:'application/json'}),'BreastEnhanceStudio-方案.json');
  $('load').onclick = ()=>$('file').click();
  $('file').onchange = async e=>{
    try {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size>512000) throw Error('方案文件过大');
      const data = JSON.parse(await file.text());
      if (data.version!=='body-v4') throw Error('请选择本编辑器的方案文件');
      const next = data.state;
      if (!next?.values || typeof next.values!=='object' || Array.isArray(next.values) ||
          (next.strokes!==undefined && !Array.isArray(next.strokes)) ||
          !next.refs || typeof next.refs!=='object' || Array.isArray(next.refs) ||
          !next.tissue || typeof next.tissue!=='object' || Array.isArray(next.tissue)) throw Error();
      const limits = new Map(measurementLimits);
      for (const page of Object.values(sections)) {
        for (const [key,,min,max] of Object.values(page.groups).flat()) {
          for (const s of ['left','right']) limits.set(key.replace('*',s),[min,max]);
        }
      }
      let skipped = !!next.emotion;
      for (const [key,value] of Object.entries(next.values)) {
        if (!limits.has(key)) {
          skipped=true;
          delete next.values[key];
          continue;
        }
        const [min,max]=limits.get(key);
        if (!Number.isFinite(value)||value<min||value>max) throw Error();
        if (/_pocket(Width|Height)$/.test(key) && !Number.isInteger(value*10)) throw Error();
      }
      for (const [key,code] of Object.entries(next.refs)) {
        if (!['left','right'].includes(key) || (code!=='' &&
            !meta.catalog.some(g=>g.sizes.some(r=>r[0]===code)))) throw Error();
      }
      for (const [field,allowed] of [['coverageModes',['split','total']],
          ['markers',Object.keys(markerModes)],['tissue',['unknown','mixed','glandular','fatty']]]) {
        const obj=next[field]??{};
        if (typeof obj!=='object'||Array.isArray(obj)||Object.entries(obj).some(([k,v])=>
          !['left','right'].includes(k)||!allowed.includes(v))) throw Error();
      }
      const plan={values:next.values,refs:next.refs,tissue:next.tissue,
        coverageModes:next.coverageModes??{},markers:next.markers??{}};
      // Old plans can specify the type without saving the spread slider.
      // Match the preset button, preserving every explicit value, even 0.
      for (const [s,kind] of Object.entries(plan.tissue))
        plan.values[s+'_spread']??=standingMechanics.preset(kind).spread;
      // Validate before modifying history and render that same solve.
      const loaded=evaluate(plan);
      remember();
      state=plan;
      xray=false;
      refresh(loaded);
      side='both'; inspectionSide='left'; preop='measure'; guideMode='tape'; showMeasurementLines=true;
      if (part!=='chest') document.querySelector('#parts [data-part=chest]').click();
      goToStep(hasImplants?'result':'before');
      const omitted=[];
      if (Object.keys(next.planes??{}).length) omitted.push('旧版术式设置');
      if (next.strokes?.length) omitted.push('旧版笔刷记录');
      if (skipped) omitted.push('完整版专用参数');
      notify(omitted.length?'已载入方案，已跳过'+omitted.join('和'):'已载入术前基础和预览方案');
    } catch (err) {notify('无法打开方案，请检查文件和型号');}
    finally {e.target.value='';}
  };
  $('export').onclick = ()=>{
    const view = beforeOnly() && hasImplants ? reference : current;
    const positions = view.geometry.attributes.position.array;
    const rows = ['# BreastEnhanceStudio · metres'];
    for (let i=0;i<positions.length;i+=3)
      rows.push('v '+positions[i]+' '+positions[i+1]+' '+positions[i+2]);
    for (let i=0;i<meta.indices.length;i+=3)
      rows.push('f '+(meta.indices[i]+1)+' '+(meta.indices[i+1]+1)+' '+(meta.indices[i+2]+1));
    download(new Blob([rows.join('\n')+'\n'],{type:'model/obj'}),'BreastEnhanceStudio-'+(beforeOnly()?'base':'preview')+'.obj');
  };
  $('compare').onclick = ()=>{
    comparing=!comparing;
    pressed($('compare'),comparing);
    $('divider').hidden=!comparing;
    resize();
    if (shapeControl) drawMeasurements();
    if (focused && (sections[part].view || shapeControl)) {
      const angle=orbit.getAzimuthalAngle()*180/Math.PI;
      frame(true);
      viewAngle(angle);
    }
    if (comparing && !hasImplants) notify('还没有选择假体，两侧显示同一个术前模型');
  };
  document.querySelectorAll('[data-display]').forEach(b=>b.onclick=()=>{
    display=b.dataset.display;
    showCoverage();
    document.querySelectorAll('[data-display]').forEach(t=>pressed(t,t===b));
    dirty=true;
  });
  document.querySelectorAll('[data-angle]').forEach(b=>b.onclick=()=>{
    if (spinning) $('spin').click();
    viewAngle(Number(b.dataset.angle));
  });
  $('spin').onclick = ()=>{
    spinning=!spinning;
    orbit.autoRotate=spinning;
    pressed($('spin'),spinning);
  };
  $('in').onclick = ()=>zoomBy(.8);
  $('out').onclick = ()=>zoomBy(1.25);
  $('home').onclick = ()=>frame(false);
  $('focus').onclick = ()=>frame(true);
  $('fullscreen').onclick = async ()=>{
    if (document.fullscreenElement) await document.exitFullscreen();
    else await stage.requestFullscreen();
  };
  let gestureScale;
  const touches=new Map();
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();
    e.stopImmediatePropagation();
    if (gestureScale || !e.deltaY) return;
    const unit=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1;
    const delta=e.deltaY*unit*(e.ctrlKey ? .01 : .0017);
    zoomBy(Math.exp(THREE.MathUtils.clamp(delta,-.55,.55)),e);
  },{passive:false,capture:true});
  // Safari on macOS dispatches trackpad pinch as gesture events.
  canvas.addEventListener('gesturestart',e=>{e.preventDefault(); gestureScale=e.scale||1;});
  canvas.addEventListener('gesturechange',e=>{
    e.preventDefault();
    if (gestureScale && e.scale>0 && touches.size<2) zoomBy(gestureScale/e.scale,e);
    gestureScale=e.scale;
  });
  canvas.addEventListener('gestureend',e=>{e.preventDefault(); gestureScale=undefined;});
  canvas.addEventListener('pointerdown',e=>{
    if (e.pointerType==='touch') touches.set(e.pointerId,e);
  });
  canvas.addEventListener('pointermove',e=>{
    if (!touches.has(e.pointerId)) return;
    const prev=touches.get(e.pointerId);
    touches.set(e.pointerId,e);
    if (touches.size!==2) return;
    const other=[...touches.values()].find(t=>t.pointerId!==e.pointerId);
    const span=t=>Math.hypot(t.clientX-other.clientX,t.clientY-other.clientY);
    const mid=t=>({clientX:(t.clientX+other.clientX)/2,clientY:(t.clientY+other.clientY)/2});
    if (span(prev)>1 && span(e)>1) zoomBy(span(prev)/span(e),mid(prev),mid(e));
  });
  canvas.addEventListener('pointercancel',e=>touches.delete(e.pointerId));
  canvas.addEventListener('pointerup',e=>touches.delete(e.pointerId));
}
async function start() {
  if (typeof DecompressionStream==='undefined')
    throw Error('请用支持 gzip 解压的新版 Chrome、Edge 或 Safari 打开');
  const [body,fields]=await Promise.all([bodyArchive,febioArchive].map(archive=>{
    const bytes = Uint8Array.from(atob(archive),c=>c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
  }));
  meta=body;
  meta.shape=shapeModel;
  meta.febio=fields;
  meta.catalog = implantCatalog;
  meta.implantTuning = implantTuning;
  const params=new URLSearchParams(location.hash.startsWith('#review=')?location.hash.slice(1):location.search);
  const review=params.get('review');
  let journal={book:new Map()};
  try { journal=await implantReview.openBook(); }
  catch { /* Export remains available if the browser has blocked IndexedDB. */ }
  const editor=createGeometryEditor(meta);
  evaluate=review===null?implantReview.protect(meta,editor,confirmedImplants,journal.book):editor;
  if (review===null && journal.reload) window.addEventListener('focus',async()=>{
    // Re-reading the review book must not repeat a material solve on
    // every tab switch or on returning from the file picker.
    const code=state.refs.left;
    const stamp=()=>{
      const row=journal.book.get(code);
      return row?.decision==='approved' ? row.stamp : null;
    };
    const previous=stamp();
    try { await journal.reload(); }
    catch { return; }
    if (code && state.refs.left===code && state.refs.right===code && previous!==stamp()) refresh();
  });
  const list=document.createElement('datalist');
  list.id='catalog';
  for (const group of meta.catalog) {
    for (const [code,cc] of group.sizes) list.append(new Option(cc+' cc · '+group.name,code));
  }
  document.body.append(list);
  createScene();
  $('stats').innerHTML = [meta.vertices.toLocaleString('en-US')+' 控制点',(refinement.at(-1).triangles.length/3).toLocaleString('en-US')+' 实体三角面',(Object.keys(meta.fields).length+2*sections.chest.groups['乳房形态'].length)+' 项形体调节'].map(s=>'<span>'+s+'</span>').join('');
  refresh();
  if (!current.geometry.attributes.position) return;

  connectControls();
  if (review!==null) reviewMode(review,params.get('wide')==='1',journal);
  else {panel(); frame(false);}
  $('message').hidden = true;
  render();
}
siteConsent.then(start).catch(errorNotice);
