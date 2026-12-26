// Offline, read-only comparison of the original 68 restricted plans.
siteConsent.then(()=>{
  const $=id=>document.getElementById(id);
  const {controls,data}=implantRecheck;
  const catalog=new Map(implantCatalog.flatMap(group=>group.sizes.map(size=>[size[0],{...group,size}])));
  const models=Object.entries(data).map(([code,record])=>{
    const {brand,name,shape,size:[,volume,width,height,projection]}=catalog.get(code);
    return {code,brand,name,shape,volume,width,height,projection,check:implantAudit[code],...record};
  });
  const cause={recovered:'旧迭代限制',footprint:'原固定区冲突',rim:'仅外缘检查带'};
  const label={all:'全部复核',...cause};
  const old={ok:'通过',envelope:'包覆',balance:'体积'};
  const sideName=['左','右'];
  const mm=v=>v.toFixed(2);
  const angle=v=>v.toFixed(2)+'°';
  const sides=models[0].sides;
  const inGroup=(x,key)=>key==='all' || x.cause===key;
  const details=new Map();
  let filter='all',visible=[];
  const passed=models.filter(x=>x.check.visible.length===2 && !x.check.issues.length).length;
  $('context').textContent='默认体型双侧复核通过 '+passed+' / '+models.length+' 款。模型基底左 '+mm(sides[0].base)+
    ' mm、右 '+mm(sides[1].base)+' mm。本组底宽均超过双侧基底，另有 '+controls+' 款同样超宽，原算法已通过包覆检查。';
  for (const [key,name] of Object.entries(label)) {
    const btn=document.createElement('button');
    btn.type='button';
    btn.dataset.filter=key;
    btn.innerHTML=name+' <strong>'+models.filter(x=>inGroup(x,key)).length+'</strong>';
    btn.onclick=()=>{filter=key;draw();};
    $('counts').append(btn);
  }

  function reason(x) {
    if (x.oldReason==='ok') return '原检查通过';
    if (x.oldReason==='balance') return '原包覆与体积约束冲突，体积偏差 '+x.previousError.toFixed(3)+' cc';
    if (x.stop==='step') return '原校正步长超过凸度，停止迭代';
    if (x.stop==='budget') return '原算法迭代 '+x.pass+' 次后仍有 '+x.pending+' 处未满足包覆';
    return '原包覆检查未通过';
  }
  function evidence(row) {
    if (row.cause==='recovered') return (row.sides.every(x=>x.restOnly)?
      '单独修正术前中线后，原包覆算法也能通过。':'单独修正术前中线仍受限。')+
      '旧采样未发现固定三角面冲突。更新组织扩散与接触求解后，两侧都通过体积、包覆和曲面检查。';
    if (row.cause==='rim') {
      const [lo,hi]=row.sides[1].obstacle.bracket;
      return '原固定区仅在右侧外下缘额外 2 mm 的检查带出现冲突。旧版加密复测时，向外 '+mm(lo)+
        ' mm 未发现冲突，'+mm(hi)+' mm 已出现冲突。新版保留 2 mm 检查带，双侧均通过。';
    }
    return '旧版两侧假体本体的'+(row.sides[0].obstacle.y>60?'上缘':'外上缘')+
      '采样都与固定面冲突。新版根据胸壁弧度弯曲底面，让同侧相邻组织分担位移，未缩小假体或移动植入轴。';
  }
  function sideText(x,i) {
    const w=x.obstacle;
    const history=w?'旧冲突射线 '+w.ray.join(' / ')+'，原固定面顶点 '+w.face.join('、')+
      '，间隙缺口 '+mm(w.deficit)+' mm。':'';
    return '<p><b>'+sideName[i]+'侧 · 通过</b>　'+reason(x)+'。'+history+
      '<br>沿体表扩展 '+mm(x.reach)+' mm，共 '+x.extra+' 个顶点，最大位移 '+mm(x.movement)+' mm。'+
      '<br>控制网格最小采样间隙 '+mm(x.gap)+' mm，外缘检查带 '+mm(x.strip)+' mm。'+
      '<br>体表增量 '+x.actual.toFixed(3)+' cc，目标 '+x.target.toFixed(3)+' cc。两轮迭代各 '+
      x.iterations.join('、')+' 次。</p>';
  }
  function image(title,code,tile,path,turn) {
    return '<figure><figcaption><span>'+title+'</span><span>最大外缘转角 '+angle(turn)+'</span></figcaption>'+
      '<div class="scene"><img width="1020" height="2928" alt="'+code+' '+title+'正面、斜面和侧面" src="../docs/'+
      path+'/'+Math.floor(tile/12)+'.webp?v=review4" style="top:'+(-100*(tile%12))+'%"></div></figure>';
  }
  function describe(row) {
    const {code,brand,name,shape,check:q,sides}=row;
    const link='../index.html?review='+encodeURIComponent(code);
    const note=q.visible.length===0?'双侧均保留体表并隐藏假体透视。':
      (q.visible.length===1?'左侧':'')+'细分显示网格最小采样间隙 '+mm(q.displayGap)+' mm。';
    return '<div class="evidence"><div><h2>'+brand+' · '+(shape==='round'?'圆形':'水滴形')+'</h2>'+
      '<div class="series">'+name+'</div><p>'+evidence(row)+'</p>'+
      '<div class="result">'+sides.map(sideText).join('')+'</div>'+
      '<p>'+note+
      '宽体型复测通过。</p><div class="actions">'+
      '<a href="'+link+'" target="_blank" rel="noopener">默认体型三维核对 ↗</a>'+
      '<a href="'+link+'&amp;wide=1" target="_blank" rel="noopener">宽体型复测 ↗</a></div></div>'+
      '<div class="comparison">'+image('原审核',code,row.beforeTile,'before',row.oldTurns[0])+
      image('本次复核',code,q.tile,'previews',q.turns[0])+'</div></div>';
  }
  function entry(row) {
    if (details.has(row.code)) return details.get(row.code);
    const {code,volume,width,height,projection,sides}=row;
    const d=document.createElement('details');
    d.id=code;d.className='entry';
    d.innerHTML='<summary><span><strong>'+code+'</strong><small>'+row.brand+' · '+volume+' cc</small></span>'+
      '<span><em>宽 × 高 × 凸度</em>'+[width,height,projection].join(' × ')+'<em> mm</em></span>'+
      '<span><em>左 / 右超宽</em>'+sides.map(x=>'+'+mm(x.excess)).join(' / ')+'<em> mm</em></span>'+
      '<span>'+sides.map(x=>old[x.oldReason]).join(' / ')+'</span>'+
      '<span class="grade passed">双侧通过<small>'+cause[row.cause]+'</small></span></summary>';
    d.ontoggle=()=>{
      if (d.open && d.childElementCount===1) d.insertAdjacentHTML('beforeend',describe(row));
    };
    details.set(code,d);
    return d;
  }
  function draw() {
    const needle=$('search').value.trim().toLowerCase();
    const order=$('sort').value;
    visible=models.filter(x=>inGroup(x,filter) &&
      [x.code,x.brand,x.name].some(v=>v.toLowerCase().includes(needle)));
    if (order==='priority') visible.sort((a,b)=>Number(a.cause==='recovered')-Number(b.cause==='recovered'));
    else if (order!=='original') visible.sort((a,b)=>a[order]-b[order]);
    for (const btn of $('counts').children) btn.setAttribute('aria-pressed',String(btn.dataset.filter===filter));
    $('total').textContent='共 '+visible.length+' 款 · 展开查看对比';
    $('download').disabled=!visible.length;
    $('records').replaceChildren(...visible.map(entry));
    if (!visible.length) $('records').innerHTML='<p class="empty">未找到匹配型号，请调整筛选条件。</p>';
  }
  function reset() {
    $('search').value='';
    $('sort').value='priority';
    filter='all';
    draw();
  }
  function locate() {
    const code=location.hash.slice(1);
    if (!Object.hasOwn(data,code)) return;
    reset();
    const item=details.get(code);
    item.open=true;
    requestAnimationFrame(()=>item.scrollIntoView({block:'start'}));
  }
  $('search').oninput=draw;
  $('sort').onchange=draw;
  $('clear').onclick=()=>{
    for (const item of details.values()) item.open=false;
    reset();
  };
  $('download').onclick=()=>{
    const headings=['型号','品牌','容量 cc','底宽 mm','高度 mm','凸度 mm','历史原因','复核依据',
      '原最大外缘转角 °','现最大外缘转角 °','显示最小间隙 mm','宽体型复测',
      ...sideName.flatMap(s=>['基底 mm','超宽 mm','原限制','原未满足点数','原校正步长 mm','固定面顶点','检查带 mm',
        '仅修正中线','仅更新扩散与接触','当前包覆','控制面间隙 mm','外缘间隙 mm','切向系数','体表目标 cc','体表增量 cc','体积残差 cc',
        '扩展区点数','扩展距离 mm','扩展区最大位移 mm','底面内侧弯曲 mm','底面外侧弯曲 mm','底面上缘弯曲 mm',
        '横向扩散半径 mm','纵向扩散半径 mm','原固定面余量缺口 mm'].map(t=>s+t))];
    const status=ok=>ok?'通过':'受限';
    const rows=visible.map(x=>[x.code,x.brand,x.volume,x.width,x.height,x.projection,cause[x.cause],evidence(x),
      x.oldTurns[0],x.check.turns[0],x.check.displayGap,'通过',...x.sides.flatMap(s=>[s.base,s.excess,reason(s),s.pending,s.step,
        s.obstacle?.face.join(' '),s.obstacle?Math.abs(s.obstacle.offset):null,status(s.restOnly),status(s.contactOnly),
        status(s.gap!=null),s.gap,s.strip,s.factor,s.target,s.actual,s.error,
        s.extra,s.reach,s.movement,...s.curve,...s.radii,s.obstacle?.deficit])]);
    const csv=[headings,...rows].map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
    a.download='原受限型号复核-'+visible.length+'款.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  };
  window.addEventListener('hashchange',locate);
  reset();
  locate();
});
