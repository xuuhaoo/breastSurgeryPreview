'use strict';

// A read-only view of the same rows as the plan editor. Browsing a different
// series or looking up a UDI must never select an implant or create an edit.
const implantSizeChart = (() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('implantChart'), view = byId('chartView'), picker = byId('chartFamily');
  const matrix = byId('chartMatrix'), photo = byId('chartPhoto');
  const images = './assets/catalog/images/';
  const productSites = {
    Motiva: 'https://motiva.health/fr/surgeons-ergonomix/',
    Mentor: 'https://mentor.jjmc.com.cn/zh-CN/products'
  };
  const motivaMatrix = 'https://motiva.health/app/implant-matrix/motiva/ergonomix/';
  const cpgMatrix = 'https://www.jnjmedtech.com/es-419/product/implantes-anatomicos-serie-cpgtm-300';
  const round2018 = 'https://www.jnjmedtech.com/system/files/pdf/2018_Cat%C3%A1logo%20para%20HCP_Xtra.pdf#page=8';
  const udi = 'https://udi.nmpa.gov.cn/showDetailCX.html?deviceRecordKey=';
  const families = [], byModel = new Map();
  let selected, active, showingPhoto, zoom;

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  // Each CPG height band gets its own matrix. Keep the C-suffixed product
  // groups separate from Xtra even where their prefixes and profiles overlap.
  function describe(group) {
    const [,series,profile] = group.name.split(' · ');
    if (group.shape === 'anatomic') {
      const code = series.slice(-3), band = code.slice(0,2);
      return ['水滴形 CPG '+band+'1–'+band+'3', 'CPG '+code, 'serial_one_product_2.png', '水滴形'];
    }
    if (group.brand === 'Motiva') return [series,profile,'ergonomix.png','Ergonomix'];
    const [file,shape] = series.includes('微绒面')
      ? ['serial_two_product_1.png','微绒面圆形'] : ['serial_three_product.png','光面圆形'];
    const line = series.match(/^(.+) ([ST][A-Z]{3})(…C)?$/);
    if (!line) return [series,profile,file,shape];
    return [line[1]+(line[3]?'（…C）':''),line[2]+(line[3]||'')+' · '+profile,file,shape];
  }

  for (const group of implantCatalog) {
    const {brand,shape,registration,sizes} = group;
    const [name,profile,file,illustration] = describe(group);
    let family = families.find(f => f.brand===brand && f.registration===registration && f.shape===shape && f.name===name);
    if (!family) {
      family = {brand,shape,registration,name,illustration,image:images+file,columns:[],count:0};
      families.push(family);
    }
    family.columns.push({profile,sizes});
    family.count += sizes.length;
    for (const [code] of sizes) byModel.set(code,family);
  }

  for (const brand of Object.keys(productSites)) {
    const group = node('optgroup');
    group.label = brand;
    for (const f of families.filter(f => f.brand===brand)) {
      group.append(new Option(brand+' · '+f.name+' · '+f.count+' 款',families.indexOf(f)));
    }
    picker.append(group);
  }

  function rowEntry([code,capacity,width,height,projection,key,di], anatomic) {
    const entry = node('div','chart-entry');
    const link = node('a','',code);
    const label = code+'，底宽 '+width+(anatomic?'，高度 '+height:'')+'，凸度 '+projection+' mm，容量 '+capacity+' cc';
    link.setAttribute('aria-label',label+'，查看药监局登记（新窗口）');
    Object.assign(link,{href:udi+encodeURIComponent(key),target:'_blank',rel:'noopener noreferrer',title:'药监局 UDI-DI '+di});
    entry.append(link);
    if (anatomic) entry.append(node('span','',height));
    entry.append(node('span','',projection),node('span','',capacity));
    if (selected.has(code)) {
      entry.classList.add('chart-selected');
      link.setAttribute('aria-current','true');
    }
    return entry;
  }

  function buildTable(family) {
    const {brand,name,columns,shape} = family;
    const anatomic = shape==='anatomic';
    const table = node('table',anatomic?'chart-anatomic':'');
    table.setAttribute('aria-label',brand+' '+name+' 尺寸表，尺寸单位毫米，容量单位 cc');
    table.style.minWidth = (5 + columns.length*(anatomic?18:15))+'em';
    const top = table.createTHead().insertRow(), body = table.createTBody();
    top.append(Object.assign(node('th','','底宽'),{scope:'col'}));
    for (const {profile} of columns) {
      const th = node('th'), title = node('div','chart-profile'), keys = node('div','chart-keys');
      th.scope = 'col';
      if (brand==='Motiva') {
        const slug = profile.toLowerCase().replace('é','e');
        title.append(Object.assign(node('img'),{src:images+'size-'+slug+'.svg',alt:''}));
      }
      title.append(profile);
      keys.append(node('span','','型号'));
      if (anatomic) keys.append(node('span','','高度'));
      keys.append(node('span','','凸度'),node('span','','容量'));
      th.append(title,keys);
      top.append(th);
    }
    const widths = new Set(columns.flatMap(c => c.sizes.map(row => row[2])));
    for (const width of [...widths].sort((a,b)=>a-b)) {
      const tr = body.insertRow();
      tr.append(Object.assign(node('th','',width),{scope:'row'}));
      for (const {sizes} of columns) {
        const cell = tr.insertCell();
        // Some Mentor profiles list two volumes at the same width.
        for (const row of sizes) if (row[2]===width) cell.append(rowEntry(row,anatomic));
        if (!cell.childElementCount) cell.textContent = '—';
      }
    }
    return table;
  }

  function locate() {
    if (showingPhoto) {
      view.scrollTo((view.scrollWidth-view.clientWidth)/2,(view.scrollHeight-view.clientHeight)/2);
      return;
    }
    const target = [...view.querySelectorAll('.chart-selected')].find(e=>e.firstChild.textContent===active);
    if (!target) return;
    // Center in the visible portion, excluding the sticky headers.
    const box = view.getBoundingClientRect(), entry = target.getBoundingClientRect();
    const {width,height} = view.querySelector('thead th').getBoundingClientRect();
    view.scrollLeft += entry.x-box.x-width-Math.max(0,(view.clientWidth-width-entry.width)/2);
    view.scrollTop += entry.y-box.y-height-Math.max(0,(view.clientHeight-height-entry.height)/2);
  }

  function scale(value) {
    zoom = value;
    byId('chartMinus').disabled = zoom<=80;
    byId('chartPlus').disabled = zoom>=200;
    byId('chartReset').textContent = zoom+'%';
    view.style.fontSize = 13*zoom/100+'px';
    view.style.setProperty('--photo-size',zoom+'%');
    view.style.setProperty('--photo-cap',5.4*zoom+'px');
    locate();
  }

  function setSource(family,asPhoto) {
    const {brand,registration,illustration} = family;
    const source = byId('chartSource'), official = byId('chartOfficial');
    official.href = productSites[brand];
    official.textContent = '官网产品页 ↗';
    if (asPhoto) {
      source.textContent = brand+' 官网 · '+illustration+' 系列图，仅供外形参考。';
      return;
    }
    source.textContent = registration+' · 按大陆登记规格整理，点击型号查看药监局记录。';
    const rows = family.columns.flatMap(c=>c.sizes);
    const legacy = rows.find(row=>row[0]==='354-2759');
    if (brand==='Motiva') {
      source.append('Q 后缀代表 Q Inside® 芯片。');
      official.href = motivaMatrix;
      official.textContent = '官网原表 ↗';
    } else if (family.shape==='anatomic') {
      official.href = cpgMatrix;
      official.textContent = '强生拉美尺寸表 ↗';
      const revised = rows.find(row=>row[0]==='334-1357');
      if (revised) {
        const [code,,,height,,key] = revised;
        const history = node('a','','国内第 3 版');
        history.href = 'https://udi.nmpa.gov.cn/toHisDevice.html?deviceRecordKey='+encodeURIComponent(key);
        history.target = '_blank';
        history.rel = 'noopener noreferrer';
        source.append(node('br'),code+' 高度按国内 UDI 第 4 版取 '+height+' mm，',history,'和强生拉美表为 120 mm。');
      }
    } else if (legacy) {
      official.href = round2018;
      official.textContent = '强生 2018 年西语表 ↗';
      source.append(node('br'),legacy[0]+' 直径按国内 UDI 取 '+legacy[2]+' mm，强生 2018 年西语表为 125 mm。');
    }
  }

  function show(family, asPhoto, code) {
    active = code || [...selected.keys()].find(c=>byModel.get(c)===family);
    const {brand,image,illustration} = family;
    showingPhoto = asPhoto;
    picker.value = families.indexOf(family);
    byId('chartTitle').textContent = brand+' 图册';
    photo.setAttribute('aria-pressed',String(asPhoto));
    matrix.setAttribute('aria-pressed',String(!asPhoto));
    byId('chartUnits').hidden = asPhoto;
    view.classList.toggle('chart-photo',asPhoto);
    view.replaceChildren(asPhoto ? Object.assign(node('img'),{src:image,alt:brand+' '+illustration+' 系列图'}) : buildTable(family));
    setSource(family,asPhoto);
    if (!dialog.open) dialog.showModal();
    view.scrollTo(0,0);
    scale(100);
  }

  function open(family,selection,asPhoto) {
    selected = selection;
    const choices = byId('chartSelection');
    choices.replaceChildren();
    for (const [code,side] of selection) {
      const jump = node('button','',side+' '+code);
      jump.type = 'button';
      jump.title = '定位到尺寸表中的 '+code;
      jump.onclick = () => show(byModel.get(code),false,code);
      choices.append(jump);
    }
    show(family,asPhoto);
  }

  picker.onchange = () => show(families[picker.value],showingPhoto);
  matrix.onclick = () => show(families[picker.value],false,active);
  photo.onclick = () => show(families[picker.value],true,active);
  byId('chartMinus').onclick = () => scale(zoom-20);
  byId('chartPlus').onclick = () => scale(zoom+20);
  byId('chartReset').onclick = () => scale(100);
  byId('chartClose').onclick = () => dialog.close();
  window.addEventListener('resize',()=>{ if (dialog.open) locate(); });
  // Keep plan undo/redo shortcuts outside the read-only dialog.
  dialog.onkeydown = e => { if ((e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='z') e.stopPropagation(); };
  if (!('closedBy' in dialog)) dialog.onclick = e => {
    if (e.target!==dialog) return;
    const {left,right,top,bottom} = dialog.getBoundingClientRect();
    if (e.clientX<left || e.clientX>right || e.clientY<top || e.clientY>bottom) dialog.close();
  };

  return function implantSizeChart(parent, refs) {
    const selection = new Map();
    for (const [side,code] of refs) if (byModel.has(code)) {
      selection.set(code,selection.has(code)?'双侧':(side==='left'?'左侧':'右侧'));
    }
    const cards = node('div','catalog-cards');
    for (const brand of Object.keys(productSites)) {
      const chosen = [...selection.keys()].map(code=>byModel.get(code)).find(f=>f.brand===brand);
      const family = chosen || families.find(f=>f.brand===brand);
      const card = node('div','catalog-card');
      const preview = node('button','catalog-thumb'), sizes = node('button','catalog-sizes');
      for (const b of [preview,sizes]) {
        b.type = 'button';
        b.setAttribute('aria-haspopup','dialog');
      }
      preview.title = '放大查看 '+brand+' '+family.illustration+' 系列图';
      preview.setAttribute('aria-label',preview.title);
      preview.append(Object.assign(node('img'),{src:family.image,alt:''}));
      preview.onclick = () => open(family,selection,true);
      sizes.append(node('b','',brand),node('span','','尺寸表 ↗'));
      sizes.onclick = () => open(family,selection,false);
      card.append(preview,sizes);
      cards.append(card);
    }
    parent.append(cards);
  };
})();
