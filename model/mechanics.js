// Reduced-order, upright contact model. Geometry in mm, volume in cc,
// pressure in kPa, membrane force in N/m (= kPa mm). These coefficients
// are scenario assumptions, not patient measurements or product tests.
const standingMechanics = (() => {
  const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
  const version='standing-4';
  const defaults=Object.freeze({settling:1, spread:1, roll:1, foldPasses:0, foldBand:21});
  // The estimated share of unmeasured tissue and the UI spread setting
  // are separate scenario inputs. Never interpret one as a measurement
  // of the other. Users may change spread without changing composition.
  const presets=Object.freeze({
    glandular:Object.freeze({glandShare:.75,spread:35}),
    fatty:Object.freeze({glandShare:.25,spread:65}),
    mixed:Object.freeze({glandShare:.5,spread:50})
  });
  const preset=kind=>Object.hasOwn(presets,kind)?presets[kind]:presets.mixed;

  // The atlas deduplicates identical geometry across products. Only the
  // immutable reference solution is shared. Never tune a profile by block ID.
  function recipes(catalog, overrides={}) {
    const models=new Map();
    for (const {sizes} of catalog) for (const [code] of sizes) {
      const tuning={...defaults,...overrides[code]};
      const valid=([key,x])=>{
        if (!Number.isFinite(x)) return false;
        if (key==='contact' || key==='surfaceOnly') return x>0 && x<=1.25;
        if (key==='foldPasses' || key==='contactFold') return Number.isInteger(x) && x>=0 && x<=5;
        if (key==='foldBand') return x>=15 && x<=45;
        return Object.hasOwn(defaults,key) && x>=.5 && x<=1.5;
      };
      if (models.has(code) || !Object.entries(tuning).every(valid) ||
          tuning.contactFold!=null && !tuning.contact)
        throw Error('型号调校参数无效 · '+code);
      models.set(code,Object.freeze(tuning));
    }
    for (const code of Object.keys(overrides)) if (!models.has(code)) throw Error('未知调校型号 · '+code);
    return models;
  }

  function solve(reference, region, values, side, tissue, recipe) {
    const {width:w,height:h,cc,shape}=reference;
    const input=(key,fallback)=>values[side+'_'+key]??fallback;
    const base=region.width*10;
    const width=input('pocketWidth',w), height=input('pocketHeight',h);
    const tension=input('skinTension',50)/100;
    // Soft pocket. An undersized opening resists expansion, but does not
    // trim the shell or manufacture a smaller product. The equivalent cap
    // uses the loaded span. Free margins distribute traction over more skin.
    const pinchX=Math.max(0,Math.log(w/width)), pinchY=Math.max(0,Math.log(h/height));
    const mismatch=Math.max(0,Math.log(w/base));
    const rimStrain=Math.hypot(pinchX,pinchY,.5*mismatch);
    const radius2=Math.max(w,width)*Math.max(h,height)/4;
    const area=Math.PI*w*h/4;
    const overlap=Math.min(1,base/w);
    const E=region.support<=50 ? 6+5*region.support/50 : 11+7*(region.support-50)/50;
    // Same near-incompressible bulk law as the offline material (K=E/.09).
    // The split only supplies a sensitivity contrast. Measured layers take
    // precedence; unknown portions are distributed using the chosen preset.
    const {glandShare}=preset(tissue);
    let Vg=0,Vf=0,skin=0;
    for (const layer of Object.values(region.layers)) {
      const t=layer.effective;
      // An inferred skin thickness may use only the unmeasured remainder.
      // A known layer, even if it exceeds the nominal cover, is never cut.
      const room=layer.superficial??Math.max(0,t-(layer.known??0));
      const ts=layer.skin??Math.min(1.5,room);
      const available=Math.max(0,t-ts);
      const fatMin=(layer.superficial!=null ? layer.superficial-ts : layer.fat??0)+(layer.retroFat??0);
      const gland=layer.gland??(Math.max(0,available-fatMin)*glandShare);
      layer.partition={skin:ts,gland:Math.min(gland,available),fat:Math.max(0,available-gland)};
      Vg+=layer.partition.gland*area*overlap/4000;
      Vf+=layer.partition.fat*area*overlap/4000;
      skin+=ts/4;
    }
    const Kg=1.2*E/.09,Kf=.8*E/.09;
    const T0=24*tension;
    const stiffness=38*skin/(2*(1-.485));
    const h0=Math.max(0,region.depth);
    const cap=z=>Math.PI*z*(3*radius2+z*z)/6000;
    const A0=radius2+h0*h0;
    const entry=E*rimStrain;
    // Find the height at which a stretched membrane and the compressed
    // columns agree on displaced volume. Pressure is relative to standing
    // preload. J is the volume ratio; J / Js is normal thinning, which
    // also accounts for tangential redistribution of nearly conserved tissue.
    function balance(z) {
      const Js=(radius2+z*z)/A0;
      const strain=Math.log(Js);
      const T=T0*Js+stiffness*strain*(1+strain*strain);
      const p=entry+Math.max(0,4*(T*z/(radius2+z*z)-T0*h0/A0));
      const Jg=Math.exp(-p/Kg), Jf=Math.exp(-p/Kf);
      const glandLoss=Vg*(1-Jg), fatLoss=Vf*(1-Jf);
      const target=cc-glandLoss-fatLoss;
      return {Js,T,p,Jg,Jf,glandLoss,fatLoss,target,residual:cap(z)-cap(h0)-target};
    }
    let lo=h0, hi=h0+Math.cbrt(6000*cc/Math.PI);
    for (let i=0;i<32;i++) {
      const mid=(lo+hi)/2;
      if (balance(mid).residual>0) hi=mid;
      else lo=mid;
    }
    const equilibrium=balance((lo+hi)/2);
    const infeasible=Math.abs(equilibrium.residual)>.001;
    const {Js,Jg,Jf,T,p}=equilibrium;
    for (const layer of Object.values(region.layers)) {
      const {skin,gland,fat}=layer.partition;
      layer.loaded=(skin+Jg*gland+Jf*fat)/Js;
      // A partial observation remains a lower bound, not a complete scan.
      const skinKnown=layer.superficial!=null ? skin : layer.skin??0;
      const fatKnown=(layer.superficial!=null ? layer.superficial-skinKnown : layer.fat??0)
        +(layer.retroFat??0);
      layer.loadedMin=layer.known==null ? null :
        (skinKnown+Jg*(layer.gland??0)+Jf*fatKnown)/Js;
    }

    // A single settling mode driven by the hydrostatic head rho*g*H.
    // Geometric bias is intrinsic to an anatomic shell. Gel resistance is
    // inferred from the atlas's reference sag at a common 115 mm height.
    const bias=shape==='anatomic' ? .18 : 0;
    const head=.00981*h, rigidity=.00981*115/(reference.drop-bias);
    const drop=clamp(bias+recipe.settling*head/(rigidity+.45*p+E*pinchY),0,.36);
    const exponent=fitImplantExponent({...reference,drop},24);
    const shell={...reference,drop,exponent};
    return {version,shell,recipe,base,width,height,infeasible,pinchX,pinchY,mismatch,tension,
      E,Kg,Kf,Vg,Vf,head,rigidity,...equilibrium,
      // Membrane on an elastic foundation. The transfer length is sqrt(T/k).
      transfer:Math.sqrt(T*region.tissueThickness/E),
      target:clamp(equilibrium.target,0,cc)};
  }
  return Object.freeze({version,recipes,solve,preset});
})();
