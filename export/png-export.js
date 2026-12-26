'use strict';

// Grab the exact camera and render passes at the time the dialog opens.
// The live renderer uses a transient WebGL buffer. Only this snapshot and
// the local PNG preview survive while the user chooses what to include.
(()=>{
  const dialog=$('pngDialog'), form=dialog.querySelector('form'), preview=$('pngPreview');
  const submit=$('pngDownload'), warning=$('pngWarning');
  const fields=form.querySelector('fieldset'), inspect=$('pngInspect'), viewport=$('pngViewport');
  const colors=measureColors.map(c=>'#'+c.toString(16).padStart(6,'0'));
  const names=['上胸围','下胸围','围差'];
  const ink='#edf4fc', dim='#b9c8d9', hairline='#324151';
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  let frame;

  function picture() {
    const {clientWidth:w,clientHeight:h}=canvas;
    const gl=renderer.getContext();
    if (!w || !h || gl.isContextLost() || !$('status').classList.contains('ready'))
      throw Error('预览尚未就绪，请稍后重试。');
    const image=document.createElement('canvas');
    const original=renderer.getPixelRatio();
    // Wire strokes are one framebuffer pixel wide. Keep their native
    // density, and supersample small solid views without resizing the CSS.
    const target=Math.min(1920,renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    const ratio=display==='solid' ? Math.max(original,target/Math.max(w,h)) : original;
    try {
      if (ratio!==original) renderer.setPixelRatio(ratio);
      drawFrame(true);
      image.width=canvas.width;
      image.height=canvas.height;
      const ctx=image.getContext('2d');
      // Same farthest-corner ellipse and colour stops as #stage.
      ctx.save();
      ctx.translate(.48*image.width,.42*image.height);
      ctx.scale(.52*Math.SQRT2*image.width,.58*Math.SQRT2*image.height);
      const gradient=ctx.createRadialGradient(0,0,0,0,0,1);
      gradient.addColorStop(0,'#344553');
      gradient.addColorStop(.42,'#232e3a');
      gradient.addColorStop(.86,'#151c25');
      ctx.fillStyle=gradient;
      ctx.fillRect(-1,-1,2,2);
      ctx.restore();
      ctx.drawImage(canvas,0,0);
      if (gl.isContextLost()) throw Error('图形设备已断开，请重新载入预览。');
      if (comparing) {
        ctx.fillStyle='#ffffff30';
        ctx.fillRect((image.width-ratio)/2,0,ratio,image.height);
      }
    } finally {
      if (ratio!==original) {
        renderer.setPixelRatio(original);
        drawFrame(true);
      }
    }
    return image;
  }

  function implant(side) {
    const code=state.refs[side];
    if (!code) return null;
    const group=meta.catalog.find(g=>g.sizes.some(row=>row[0]===code));
    const [,cc,width,height,projection]=group.sizes.find(row=>row[0]===code);
    return {code,brand:group.brand,series:group.name,shape:group.shape==='round'?'圆形':'水滴形',
      cc,width,height,projection,blocked:!!anatomy[side].implant?.outOfBounds};
  }

  function snapshot() {
    const image=picture(), split=comparing;
    const modes={solid:'实体',wire:'线框',points:'点云'};
    const mode=modes[display]+(display==='solid' && xray ? '透视' : '');
    const description=(split?'双幅对比':'单幅预览')+' · '+mode;
    const measurements=girths.map(([upper,lower])=>[upper,lower,+(upper-lower).toFixed(1)]);
    const views=[{paths:previewTapePaths,skin:current.surface,values:measurements[1],
      title:hasImplants?'植入示意':'术前基础'}];
    if (split) views.unshift({paths:tapePaths,skin:hasImplants?reference.surface:current.surface,
      values:measurements[0],title:'术前基础'});
    return {image,description,views,measurements,selected:hasImplants,
      eye:camera.clone(),specs:[implant('left'),implant('right')],narrow:canvas.clientWidth<570};
  }

  const font=(size,weight=500)=>weight+' '+size+'px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  function text(ctx,str,x,y,size,color=ink,weight=500,align='left',maxWidth=Infinity) {
    ctx.font=font(size,weight);
    ctx.textAlign=align;
    ctx.textBaseline='middle';
    ctx.fillStyle=color;
    if (Number.isFinite(maxWidth)) ctx.fillText(str,x,y,maxWidth);
    else ctx.fillText(str,x,y);
  }
  function rule(ctx,x,y,w,h=1) {
    ctx.fillStyle=hairline;
    ctx.fillRect(x,y,w,h);
  }
  function specs(ctx,w,stacked) {
    text(ctx,'假体参数',0,0,19,colors[0],650);
    for (const [i,item] of frame.specs.entries()) {
      const x=stacked ? 0 : i*(w/2+16), y=41+(stacked ? i*92 : 0);
      const width=stacked ? w : w/2-16;
      text(ctx,i?'右侧':'左侧',x,y,16,ink,650);
      if (!item) {
        text(ctx,'未选假体',x+50,y,16,dim);
        continue;
      }
      const {code,brand,series,shape,cc,width:base,height,projection,blocked}=item;
      text(ctx,brand+'   '+code+'   ·   '+shape+'   ·   '+cc+' cc',x+50,y,16,ink,600,'left',width-50);
      text(ctx,series,x,y+26,15,dim,450,'left',width);
      text(ctx,'底宽 '+base+' mm     高度 '+height+' mm     凸度 '+projection+' mm',x,y+52,15,ink,500,'left',width);
      if (blocked) text(ctx,(i?'右侧':'左侧')+'透视受限',w-i*110,0,14,colors[1],550,'right');
    }
    if (stacked) rule(ctx,0,113,w);
    else rule(ctx,w/2,30,1,76);
  }
  function changes(ctx,w) {
    const [before,after]=frame.measurements;
    text(ctx,'身体前后变化',0,0,19,colors[0],650);
    text(ctx,'模型截面 · cm',w,0,14,dim,500,'right');
    const xs=[0,w*.4,w*.74,w];
    ['项目','术前',frame.selected?'植入示意':'未选假体','变化'].forEach((label,i)=>
      text(ctx,label,xs[i],41,15,dim,500,i?'right':'left'));
    for (const [i,name] of names.entries()) {
      const y=86+i*44, delta=+(after[i]-before[i]).toFixed(1);
      rule(ctx,0,y-23,w);
      text(ctx,name,0,y,16);
      text(ctx,before[i].toFixed(1),xs[1],y,17,dim,500,'right');
      text(ctx,frame.selected?after[i].toFixed(1):'—',xs[2],y,17,ink,600,'right');
      text(ctx,frame.selected?(delta>0?'+':'')+delta.toFixed(1):'—',xs[3],y,17,
        delta && frame.selected?colors[0]:dim,600,'right');
    }
  }

  // Camera-space samples along the convex tape. Cull the far side, then
  // test against the model to avoid drawing over a nearer arm or shoulder.
  function projectTape(guide,view,w,h) {
    if (!guide) return [];
    const {points}=guide, {eye}=frame;
    const ray=new THREE.Raycaster(), path=[];
    ray.ray.origin.copy(eye.position);
    let move=true;
    for (const [i,a] of points.entries()) {
      const b=points[(i+1)%points.length], dx=b[0]-a[0], dz=b[2]-a[2];
      if ((eye.position.x-a[0])*dz<=(eye.position.z-a[2])*dx) {
        move=true;
        continue;
      }
      const count=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.008));
      for (let j=0;j<=count;j++) {
        if (!move && !j) continue;
        const p=new THREE.Vector3(a[0]+dx*j/count,a[1],a[2]+dz*j/count);
        const ndc=p.clone().project(eye);
        if (Math.max(Math.abs(ndc.x),Math.abs(ndc.y),Math.abs(ndc.z))>1) {
          move=true;
          continue;
        }
        ray.ray.direction.subVectors(p,eye.position).normalize();
        ray.far=eye.position.distanceTo(p)-.004;
        if (ray.intersectObject(view.skin,false).length) {
          move=true;
          continue;
        }
        path.push({x:(ndc.x+1)*w/2,y:(1-ndc.y)*h/2,move});
        move=false;
      }
    }
    return path;
  }

  function plate(ctx,x,y,w,h,color='#0d1825e8') {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x,y,w,h,h*.23);
    else ctx.rect(x,y,w,h);
    ctx.fillStyle=color;
    ctx.fill();
  }
  function annotate(ctx,view,w,h) {
    const unit=Math.min(w/21,h/14,frame.image.width/40);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0,0,w,h);
    ctx.clip();
    view.lines??=view.paths.map(p=>projectTape(p,view,w,h));
    const missing=[];
    for (const [i,line] of view.lines.entries()) {
      if (line.length<2) {
        missing.push(names[i]);
        continue;
      }
      ctx.beginPath();
      for (const p of line) {
        if (p.move) ctx.moveTo(p.x,p.y);
        else ctx.lineTo(p.x,p.y);
      }
      ctx.lineCap='round';
      ctx.lineJoin='round';
      ctx.setLineDash([unit*.55,unit*.31]);
      ctx.strokeStyle='#0a1a26cc';
      ctx.lineWidth=unit*.19;
      ctx.stroke();
      ctx.strokeStyle=colors[i];
      ctx.lineWidth=unit*.1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const split=frame.views.length===2;
    if (split) {
      plate(ctx,unit*.65,unit*.65,unit*5.3,unit*1.8);
      text(ctx,view.title,unit*3.3,unit*1.55,unit,ink,600,'center');
    }
    const bottom=h-unit*3.2;
    const top=unit*(split?2.95:.65);
    let last;
    for (const [i,line] of view.lines.entries()) {
      if (line.length<2) continue;
      const anchor=line.reduce((a,b)=>(b.x>a.x)===!!i?b:a);
      const title=names[i]+'  '+view.values[i].toFixed(1)+' cm';
      ctx.font=font(unit,600);
      const tw=ctx.measureText(title).width+unit*1.4, th=unit*1.85;
      const x=i ? w-tw-unit*.65 : unit*.65;
      const room=i ? x-anchor.x : anchor.x-(x+tw);
      let y=anchor.y-th/2;
      if (room<unit*1.2) y+=unit*(i?2.15:-2.15);
      y=clamp(y,top,bottom-th);
      if (last && Math.abs(y-last)<th+.35*unit && x<tw+1.2*unit)
        y=last+th*2+.35*unit<bottom ? last+th+.35*unit : last-th-.35*unit;
      last=y;
      ctx.beginPath();
      ctx.moveTo(anchor.x,anchor.y);
      ctx.lineTo(clamp(anchor.x,x+unit*.45,x+tw-unit*.45),clamp(anchor.y,y,y+th));
      ctx.strokeStyle='#101b2a';
      ctx.lineWidth=unit*.14;
      ctx.stroke();
      ctx.strokeStyle=colors[i];
      ctx.lineWidth=unit*.065;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(anchor.x,anchor.y,unit*.18,0,Math.PI*2);
      ctx.fillStyle=colors[i];
      ctx.fill();
      plate(ctx,x,y,tw,th);
      text(ctx,title,x+tw/2,y+th/2,unit,colors[i],600,'center');
    }
    if (view.lines[1].length>1) {
      const {width,depth}=view.paths[1];
      const dims='下胸围截面    宽 '+width.toFixed(1)+' cm    深 '+depth.toFixed(1)+' cm';
      ctx.font=font(unit*.88);
      const tw=ctx.measureText(dims).width+unit*1.6;
      plate(ctx,(w-tw)/2,h-unit*2.5,tw,unit*1.85);
      text(ctx,dims,w/2,h-unit*1.575,unit*.88,ink,500,'center');
    }
    ctx.restore();
    return missing;
  }

  // Optional tables extend the image below the frame. No part of the
  // original viewport is cropped, squeezed or hidden by the tables.
  function compose() {
    const {image,views,narrow}=frame;
    const showSpecs=$('pngImplants').checked, showChanges=$('pngChanges').checked;
    const both=showSpecs && showChanges, stacked=narrow || both;
    const width=narrow ? 420 : both ? 880 : 760;
    const scale=image.width/width;
    const extra=both && narrow ? 484 : showChanges || (showSpecs && stacked) ? 242 : showSpecs ? 152 : 0;
    preview.width=image.width;
    preview.height=image.height+Math.round(extra*scale);
    const ctx=preview.getContext('2d');
    ctx.drawImage(image,0,0);
    warning.textContent='';
    if ($('pngGuides').checked) {
      const pane=image.width/views.length;
      const missing=new Set();
      for (const [i,view] of views.entries()) {
        ctx.save();
        ctx.translate(i*pane,0);
        for (const name of annotate(ctx,view,pane,image.height)) missing.add(name);
        ctx.restore();
      }
      if (missing.size)
        warning.textContent=views.some(v=>!v.paths[0])?'旧版核对网格缺少上胸围定位，已省略该线。':
          '当前视角无法显示部分'+[...missing].join('、')+'线。可取消后调整视角或缩小模型。';
    }
    if (extra) {
      ctx.fillStyle='#101823';
      ctx.fillRect(0,image.height,preview.width,preview.height-image.height);
      ctx.translate(0,image.height);
      ctx.scale(scale,scale);
      rule(ctx,0,0,width);
      ctx.translate(24,30);
      if (showSpecs) specs(ctx,both && !narrow ? 452 : width-48,stacked);
      if (both && !narrow) {
        rule(ctx,476,-8,1,182);
        ctx.translate(500,0);
      } else if (both) {
        rule(ctx,0,212,width-48);
        ctx.translate(0,242);
      }
      if (showChanges) changes(ctx,both && !narrow ? width-548 : width-48);
    }
    $('pngSize').textContent=frame.description+' · '+preview.width+' × '+preview.height+' px';
  }

  function enlarge(active) {
    inspect.setAttribute('aria-expanded',String(active));
    inspect.querySelector('span').textContent=active?'收起':'放大';
    fields.hidden=active;
    if (active) viewport.tabIndex=0;
    else viewport.removeAttribute('tabindex');
    viewport.scrollTo(0,0);
  }
  inspect.addEventListener('click',()=>enlarge(!fields.hidden));

  function reset() {
    if (frame) frame.image.width=frame.image.height=0;
    frame=null;
    preview.width=preview.height=0;
    $('pngSize').textContent=warning.textContent='';
    form.reset();
    fields.disabled=submit.disabled=false;
    enlarge(false);
    dialog.returnValue='';
  }
  $('savePngBtn').addEventListener('click',()=>{
    if (dialog.open) return;
    try {
      reset();
      frame=snapshot();
      compose();
      dialog.showModal();
      dialog.querySelector('.png-layout').scrollTop=0;
    } catch (err) {
      reset();
      notify('无法生成图片。'+err.message);
    }
  });
  form.addEventListener('change',compose);
  form.addEventListener('submit',event=>{
    if (event.submitter!==submit) return;
    event.preventDefault();
    const pending=frame;
    if (!pending || submit.disabled) return;
    fields.disabled=submit.disabled=true;
    const failed=()=>{
      enlarge(false);
      fields.disabled=submit.disabled=false;
      warning.textContent='图片生成失败，请重试或缩小浏览器窗口。';
    };
    try {
      preview.toBlob(blob=>{
        // Escape, light dismissal or Cancel can still abort while encoding.
        if (!dialog.open || pending!==frame) return;
        if (!blob) return failed();
        try { download(blob,'BreastEnhanceStudio-效果呈现.png'); }
        catch { return failed(); }
        dialog.close();
      },'image/png');
    } catch {
      failed();
    }
  });
  dialog.addEventListener('close',()=>{ if (!dialog.open) reset(); });
  if (!('closedBy' in dialog)) {
    const outside=event=>{
      const {left,right,top,bottom}=dialog.getBoundingClientRect();
      return event.clientX<left || event.clientX>right || event.clientY<top || event.clientY>bottom;
    };
    let pressedOutside=false;
    dialog.addEventListener('pointerdown',event=>{pressedOutside=outside(event);});
    dialog.addEventListener('pointerup',event=>{if (pressedOutside && outside(event)) dialog.close();});
  }
})();
