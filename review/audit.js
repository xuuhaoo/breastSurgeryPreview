// Static report mode. No WebGL context, patient plans or network connection
// are needed to compare all of the captured catalogue views.
siteConsent.then(()=>{
  const $=id=>document.getElementById(id);
  const {order,grade,reasons}=implantReview;
  const groups=new Map(implantCatalog.flatMap(g=>g.sizes.map(row=>[row[0],{...g,row}])));
  const models=order(implantCatalog).map(code=>{
    const {brand,name,shape,row:[,volume,width,height,projection]}=groups.get(code);
    return {code,brand,name,shape,volume,width,height,projection,check:implantAudit[code]};
  });
  const label={all:'全部型号',approved:'已锁定',passed:'自动通过',restricted:'默认受限',
    flagged:'需复核',changes:'待调整',pending:'待审核'};
  const selected=new Set(),wider=new Set();
  let book=new Map(),bucket='all',page=0,compare=false,filtered=[];
  const perPage=8;
  const status=({code,check})=>confirmedImplants[code]?'approved':book.get(code)?.decision??grade(check);
  const metrics=['外缘','凹面','下皱襞','相邻面'];
  const fmt=x=>x==null?'—':x.toFixed(1);
  function card(m) {
    const {code,brand,name,shape,width,height,projection,volume,check}=m;
    const group=status(m);
    const wide=wider.has(code), q=wide?check.wide:check;
    const url='../index.html?review='+encodeURIComponent(code)+(wide?'&wide=1':'');
    const article=document.createElement('article');
    article.dataset.code=code;
    const note=[];
    if (wide) note.push('宽体型测试 · 整体缩放 +15% · 整体丰满度 +2σ · '+(q.issues.length?'需复核':'自动通过'));
    if (q.issues.length) note.push(q.issues.map(k=>reasons[k]).join('、'));
    if (!wide && check.wide) note.push(grade(check)==='restricted'?implantReview.visibility(q):'原受限项 · 默认体型复核通过');
    if (group==='approved' && q.issues.length) note.push('人工确认的轮廓保留原样');
    if (!wide && book.get(code)?.decision==='approved' && book.get(code).stamp!==q.stamp)
      note.push('当前报告与本地锁定版本不同，请打开三维视图核对');
    const checked=selected.has(code);
    const info=metrics.map((v,i)=>v+' '+q.turns[i].toFixed(2)+'°').join('　');
    article.innerHTML='<div class="product"><div class="info">'+
      '<span class="grade '+group+'">'+label[group]+'</span>'+
      '<h2><a href="'+url+'" target="_blank" rel="noopener">'+code+' ↗</a></h2>'+
      '<div class="series">'+brand+' · '+name+'</div>'+
      '<div class="dim">'+(shape==='round'?'圆形':'水滴形')+' · '+volume+' cc · 凸度 '+projection+' mm<br>'+
      '底宽 '+width+' mm　高度 '+height+' mm</div>'+
      '<div class="actions"><button type="button" class="pick" aria-pressed="'+checked+'">'+(checked?'移出对比':'加入对比')+'</button>'+
      '<a href="'+url+'" target="_blank" rel="noopener">三维核对 ↗</a></div></div>'+
      '<div class="image"><a class="scene" href="'+url+'" target="_blank" rel="noopener">'+
      '<img width="1020" height="2928" alt="'+code+(wide?' 宽体型测试':' 默认曲线体型')+'的正面、45 度和侧面轮廓" src="../docs/previews/'+
      Math.floor(q.tile/12)+'.webp?v=review4" style="top:'+(-100*(q.tile%12))+'%">'+
      '<b>正面</b><b>斜面 45°</b><b>侧面 90°</b></a></div></div>'+
      (note.length?'<div class="note"><span class="'+(q.issues.length?'attention':'')+'">'+note.join(' · ')+'</span>'+
        (check.wide?'<button type="button" class="wide">'+(wide?'返回默认体型':'查看宽体型复测')+'</button>':'')+'</div>':'')+
      '<div class="report"><div class="metrics"><span>最凸点下移<strong>'+fmt(q.drop)+' mm</strong></span>'+
      '<span>模拟组织压缩量<strong>'+fmt(q.gland+q.fat)+' cc</strong></span>'+
      '<span>左侧体表增量<strong>'+fmt(q.cc)+' cc</strong></span>'+
      '<span>最大残差<strong>'+q.meshError.toFixed(4)+' cc</strong></span></div>'+
      (check.wide?'<a href="./recheck.html#'+code+'">查看原受限原因 ↗</a>':'')+
      '<details><summary>复算明细</summary>'+
      '<p>站立位假体容量积分的最大误差为 '+q.shellError.toFixed(5)+' cc。左侧腺体、脂肪体积在模型中分别减少 '+q.gland.toFixed(3)+'、'+q.fat.toFixed(3)+' cc，体表增量目标为 '+q.target.toFixed(3)+' cc。</p>'+
      '<p>648 个视角共检查 '+q.samples.toLocaleString('zh-CN')+' 个轮廓采样点。'+info+'。</p>'+
      '<p>胸骨中线相对术前最大偏移 '+fmt(q.shape.lift)+' mm。双侧前突差 '+fmt(q.shape.projection)+
      ' mm，镜像轮廓最大偏差 '+fmt(q.shape.worst)+' mm。仰视弧顶半径与单侧宽度之比为 '+
      q.shape.roundness.toFixed(3)+' 至 '+q.shape.roundnessMax.toFixed(3)+'。</p>'+
      '<p>'+(q.gap==null?'包覆受限，未给出有效间隙。':(q.visible.length===1?'仅统计可透视侧。':'')+'控制网格最小采样间隙 '+q.gap.toFixed(2)+' mm。'+
        (q.displayGap==null?'':'细分显示网格最小采样间隙 '+q.displayGap.toFixed(2)+' mm。'))+
        (q.limited?'已局部限制形变以避免网格折叠。':'')+'间隙只用于几何检查。</p></details></div>';
    const pick=article.querySelector('.pick');
    pick.disabled=!checked && selected.size>=4;
    pick.setAttribute('aria-label',pick.textContent+' '+code);
    pick.onclick=()=>{
      if (checked) selected.delete(code);
      else selected.add(code);
      if (!selected.size) compare=false;
      draw();
      document.querySelector('[data-code="'+code+'"] .pick')?.focus({preventScroll:true});
    };
    const toggle=article.querySelector('.wide');
    if (toggle) toggle.onclick=()=>{
      if (wide) wider.delete(code);
      else wider.add(code);
      const next=card(m);
      article.replaceWith(next);
      next.querySelector('.wide').focus({preventScroll:true});
    };
    return article;
  }

  function draw() {
    const counts={all:models.length};
    for (const m of models) counts[status(m)]=(counts[status(m)]??0)+1;
    if (!counts[bucket]) bucket='all';
    $('counts').replaceChildren();
    for (const [k,text] of Object.entries(label)) {
      if (!counts[k]) continue;
      const b=document.createElement('button');
      b.type='button'; b.dataset.key=k;
      b.setAttribute('aria-pressed',String(k===bucket && !compare));
      b.innerHTML=text+' <strong>'+counts[k]+'</strong>';
      b.onclick=()=>{bucket=k;refilter();document.querySelector('#counts [data-key="'+k+'"]').focus({preventScroll:true});};
      $('counts').append(b);
    }
    const both=models.filter(m=>!m.check.visible.length).length;
    const one=models.filter(m=>m.check.visible.length===1).length;
    $('summary').textContent='什么是包覆限制？默认体型下 '+both+' 款双侧受限，'+one+' 款单侧受限';
    const query=$('search').value.trim().toLowerCase(), w=$('base').value,shape=$('shape').value;
    const filters=[w,shape,$('sort').value!=='original'].filter(Boolean).length;
    $('moreFilters').textContent=($('moreFilters').getAttribute('aria-expanded')==='true'?'收起':'筛选')+
      (filters?' · '+filters:'');
    filtered=models.filter(m=>compare ? selected.has(m.code) :
      (bucket==='all' || status(m)===bucket) && (!shape || shape===m.shape) && (!w || m.width===Number(w)) &&
      [m.code,m.name,m.brand].some(s=>s.toLowerCase().includes(query)));
    const sort=$('sort').value;
    if (sort!=='original') filtered.sort((a,b)=>a[sort]-b[sort]||a.projection-b.projection||a.volume-b.volume);
    const n=filtered.length,pages=Math.ceil(n/perPage);
    page=Math.max(0,Math.min(page,pages-1));
    const first=page*perPage,last=Math.min(n,first+perPage);
    $('total').textContent=compare?'同机位对比 · '+n+' 款':n?'第 '+(first+1)+'–'+last+' 款，共 '+n+' 款':'没有匹配的型号';
    $('list').replaceChildren(...filtered.slice(first,last).map(card));
    if (!n) $('list').innerHTML='<p class="empty">可更换底宽、外形或清除筛选，再搜索型号。</p>';
    $('compare').disabled=!selected.size;
    $('compare').textContent=compare?'返回筛选结果':'对比所选 '+selected.size+' / 4';
    $('compare').setAttribute('aria-pressed',String(compare));
    $('clearPicked').hidden=!selected.size;
    $('download').disabled=!n;
    $('pages').hidden=pages<2;
    $('pageNo').textContent=(page+1)+' / '+pages;
    $('prev').disabled=!page;
    $('next').disabled=page+1>=pages;
  }
  function refilter() {page=0;compare=false;draw();}
  function home() {$('list').scrollIntoView({block:'start'});}
  for (const width of [...new Set(models.map(x=>x.width))].sort((a,b)=>a-b))
    $('base').add(new Option(width+' mm',width));
  $('search').oninput=refilter;
  $('moreFilters').onclick=()=>{
    const button=$('moreFilters');
    button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true'));
    draw();
  };
  for (const b of $('mobileAngles').children) b.onclick=()=>{
    $('list').dataset.view=b.dataset.view;
    for (const button of $('mobileAngles').children) button.setAttribute('aria-pressed',String(button===b));
  };
  $('shape').onchange=$('base').onchange=refilter;
  $('sort').onchange=()=>{page=0;draw();};
  $('prev').onclick=()=>{page--;draw();home();};
  $('next').onclick=()=>{page++;draw();home();};
  $('clearFilters').onclick=()=>{
    $('base').value=$('shape').value=$('search').value='';
    $('sort').value='original';bucket='all';refilter();
  };
  $('compare').onclick=()=>{compare=!compare;page=0;draw();$('total').scrollIntoView({block:'center'});};
  $('clearPicked').onclick=()=>{selected.clear();compare=false;draw();};
  $('download').onclick=()=>{
    const records=filtered.map(({code,brand,name,shape,volume,width,height,projection,check})=>
      ({code,brand,name,shape,volume,width,height,projection,status:status({code,check}),check}));
    const url=URL.createObjectURL(new Blob([JSON.stringify({format:'audit-results-v1',scenario:implantReview.protocol,records},null,2)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;link.download='站立位自动审核-'+records.length+'款.json';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  draw();
  // Browser-local approvals are separate from the model's numerical checks.
  implantReview.openBook().then(journal=>{
    book=journal.book;
    if (book.size) draw();
    window.addEventListener('focus',async()=>{
      const before=[...book.values()].map(x=>x.time).join();
      try {await journal.reload();} catch {return;}
      if (before!==[...book.values()].map(x=>x.time).join()) draw();
    });
  }).catch(()=>{});
});
