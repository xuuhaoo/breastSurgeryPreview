// Visual sign-off belongs to one SKU under one reproducible set of inputs.
// Neither patient data nor arbitrary current editor settings enter this book.
const implantReview=(()=>{
  const first=Object.freeze(['ERSD-300Q','ERSC-300Q','334-1203','ERSM-245Q','ERSF-355Q','ERSC-440Q']);
  // New rest geometry requires a new review. Keep the old local book
  // separate, so an earlier decision cannot replace the new surface.
  const protocol='curve-20-v3';
  const reasons=Object.freeze({
    envelope:'底盘或外壳超出包覆范围',balance:'包覆与体积约束冲突',gap:'加密采样间隙未通过',
    capacity:'外壳容量偏差',compression:'组织体积未平衡',mesh:'体表增量偏差',
    posture:'站立位轮廓异常',tape:'术前基准变化',sampling:'采样不足',
    dihedral:'相邻面夹角偏大',outer:'外缘转角偏大',hollow:'凹面转角偏大',fold:'下皱襞转角偏大',
    medial:'胸骨中线过渡异常',asymmetry:'同款双侧轮廓偏差过大',flat:'弧顶过平',pointed:'弧顶过尖'
  });
  function grade(row) {
    if (!row) return 'pending';
    if (row.issues.some(x=>['envelope','balance','gap'].includes(x))) return 'restricted';
    return row.issues.length ? 'flagged' : 'passed';
  }
  function visibility(row) {
    const sides=row.visible;
    if (sides.length===2) return '双侧可透视';
    if (!sides.length) return '双侧透视已隐藏';
    return sides[0]==='left'?'左侧可透视，右侧受限':'右侧可透视，左侧受限';
  }
  const plan=code=>({
    values:{body_000:-1,body_001:1.4,left_tissueThickness:20,right_tissueThickness:20,
      left_support:50,right_support:50,left_skinTension:50,right_skinTension:50},
    refs:{left:code,right:code},tissue:{},coverageModes:{},markers:{left:'none',right:'none'}
  });
  // A distinct synthetic sensitivity check, never a substitute for the
  // standard review or the editor's current measurements.
  function widePlan(code) {
    const example=plan(code);
    Object.assign(example.values,{body_000:2,scale:15});
    return example;
  }
  function order(catalog) {
    return [...new Set([...first,...catalog.flatMap(g=>g.sizes.map(row=>row[0]))])];
  }

  // Stable numerical regression checks, independent of the GPU and camera.
  // Include topology, preoperative surface, shell, pose, contact and skin.
  function checksum(numbers,scale=1) {
    let a=2166136261,b=5381;
    for (const x of numbers) {
      if (!Number.isFinite(x)) throw Error('核对数据包含无效数值');
      const n=Math.round(x*scale);
      a=Math.imul(a^n,16777619);
      b=Math.imul(b,33)^n;
    }
    return [a,b].map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');
  }

  // Include every additional vertex reached by the contact solver. Check
  // the saved list before writing any of it into a fresh review mesh.
  function patch(meta,side,region) {
    const ids=meta.patches[side][0];
    const extra=region.mechanics.contactFit?.extra;
    if (!extra?.length) return ids;
    const unique=new Set(ids),sign=side==='left'?1:-1;
    for (const id of extra) {
      if (!Number.isInteger(id) || id<0 || id>=meta.vertices || unique.has(id) ||
          sign*meta.template[3*id]<=0) throw Error('核对网格扩展区无效');
      unique.add(id);
    }
    return Array.from(unique);
  }

  function snapshot(meta,code,result) {
    const coords=new Float32Array(result.buffer);
    // Both the loaded and unloaded frames use the seated rest geometry.
    const preoperative=coords.subarray(3*meta.vertices);
    const topology=checksum(meta.indices);
    const baseline=topology+checksum(preoperative,1e6);
    const restStamp=baseline;
    const vertices=[],features=[...result.measurements.flat()];
    let eligible=true;
    for (const s of ['left','right']) {
      const region=result.anatomy[s],g=region.implant,m=region.mechanics;
      for (const id of patch(meta,s,region)) vertices.push(coords[3*id],coords[3*id+1],coords[3*id+2]);
      if (g.outOfBounds || !Number.isFinite(m.actual) || Math.abs(m.error)>.1 || m.infeasible) eligible=false;
      if (g.projection) {
        features.push(g.width,g.height,g.projection,g.x,g.y,g.z,g.pitch,g.yaw,g.drop,g.exponent,
          m.target,m.actual,m.recipe.settling,m.recipe.spread,m.recipe.roll,...(region.previewNipple??[]));
        if (m.contactFit) features.push(m.contactFit.factor,...m.contactFit.iterations);
        if (m.contactFit?.extra) features.push(m.contactFit.extra.length,...m.contactFit.extra);
        if (g.curve) features.push(g.curve.inner,g.curve.outer,g.curve.top);
        if (m.diffusion) {
          const {heat,cx,cy,core,skin,parts}=m.diffusion;
          features.push(heat,cx,cy,core,skin);
          for (const {cc,x2,y2,peak} of parts) features.push(cc,x2,y2,peak);
        }
        if (m.surfaceFit) features.push(-m.surfaceFit.factor,...m.surfaceFit.iterations);
        if (m.recipe.foldPasses) {
          features.push(m.recipe.foldPasses);
          if (m.recipe.foldBand!==21) features.push(m.recipe.foldBand);
        }
        for (let j=-19;j<=19;j++) {
          const row=implantSection(g,j/20);
          features.push(row.width,row.front,row.rear);
        }
      }
    }
    const stamp=baseline+'-'+checksum(vertices,1e6)+'-'+checksum(features,1e6);
    return {code,protocol,stamp,baseline,restStamp,eligible,vertices:Float32Array.from(vertices),
      anatomy:structuredClone(result.anatomy),measurements:result.measurements,limited:result.limited};
  }

  function restore(meta,result,record) {
    const current=snapshot(meta,record.code,result);
    if (record.protocol!==protocol || record.baseline!==current.baseline
        || record.restStamp && record.restStamp!==current.restStamp)
      throw Error('术前基准或拓扑已变化，不能复用旧版核对网格');
    const vertices=typeof record.vertices==='string'
      ? new Float32Array(Uint8Array.from(atob(record.vertices),c=>c.charCodeAt(0)).buffer)
      : record.vertices;
    const coords=new Float32Array(result.buffer.slice(0));
    // A later solve can have a larger or different contact band. Reset it
    // to rest first so no displacement leaks into the approved surface.
    coords.set(coords.subarray(3*meta.vertices),0);
    let k=0;
    for (const s of ['left','right']) for (const id of patch(meta,s,record.anatomy[s]))
      for (let j=0;j<3;j++) coords[3*id+j]=vertices[k++];
    if (k!==vertices.length || !coords.every(Number.isFinite)) throw Error('核对网格不完整');
    const restored={...result,buffer:coords.buffer,anatomy:structuredClone(record.anatomy),
      measurements:record.measurements,limited:record.limited};
    if (snapshot(meta,record.code,restored).stamp!==record.stamp) throw Error('核对记录与网格不一致');
    return restored;
  }

  // An approved standard plan has an immutable fallback even if a future
  // solver or tuning changes. Never replay it over custom measurements.
  function protect(meta,editor,locked,book) {
    return state=>{
      const result=editor(state);
      const code=state.refs?.left;
      if (!code || state.refs.right!==code) return result;
      const local=book?.get(code);
      const record=locked[code]??(local?.decision==='approved' ? local : null);
      if (!record || record.protocol!==protocol) return result;
      const standard=plan(code).values;
      const values=state.values??{};
      if (Object.entries(standard).some(([k,x])=>(values[k]??(k.startsWith('body_')?0:x))!==x)
          || Object.keys(values).some(k=>!Object.hasOwn(standard,k))
          || Object.values(state.tissue??{}).some(x=>x!=='unknown')) return result;
      if (snapshot(meta,code,result).stamp===record.stamp) return result;
      const restored=restore(meta,result,record);
      return {...restored,previewGuides:editor.restoredGuides(restored),restored:true};
    };
  }

  // IndexedDB stores the two small patches at full Float32 precision. Do
  // not mark a decision as durable before its transaction has completed.
  async function openBook() {
    const book=new Map();
    const db=await new Promise((resolve,reject)=>{
      const r=indexedDB.open('BreastEnhance-'+protocol,1);
      r.onupgradeneeded=()=>r.result.createObjectStore('decisions',{keyPath:'code'});
      r.onerror=()=>reject(r.error);
      r.onsuccess=()=>resolve(r.result);
    });
    const reload=()=>new Promise((resolve,reject)=>{
      const r=db.transaction('decisions').objectStore('decisions').getAll();
      r.onsuccess=()=>{
        book.clear();
        for (const item of r.result) book.set(item.code,item);
        resolve();
      };
      r.onerror=()=>reject(r.error);
    });
    function save(code,entry,previous) {
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('decisions','readwrite'), table=tx.objectStore('decisions');
        const read=table.get(code);
        read.onsuccess=()=>{
          if (read.result?.time!==previous?.time) {tx.abort(); return;}
          if (entry) table.put(entry);
          else table.delete(code);
        };
        tx.oncomplete=()=>{if (entry) book.set(code,entry); else book.delete(code); resolve();};
        tx.onabort=()=>reject(Error('保存失败或其他窗口已更新记录，请刷新后核对。'));
      });
    }
    await reload();
    return {book,save,reload};
  }
  return Object.freeze({protocol,first,order,plan,widePlan,grade,reasons,visibility,checksum,snapshot,restore,protect,openBook});
})();
