const assert=require('node:assert/strict');

// Synthetic lean preset, independently specified tapes and bilateral shape.
function foldPlan(support,code) {
  const values={body_000:-2.95,body_001:1.35,bust:109,under:89};
  const shape={poleBalance:-55,roundness:25,lateralBias:10,lowerLength:50,lift:-13,outward:-10,support};
  for (const side of ['left','right']) for (const [key,value] of Object.entries(shape))
    values[side+'_'+key]=value;
  return {values,refs:code?{left:code,right:code}:{}};
}

// Front elevation of the free skin in mm. Follow the local tape depth so
// a cut that excludes the abdomen doesn't also clip the lateral return.
// Use the same vertical sections through triangle edges on both meshes.
function lowerArcs({v=current.solid.geometry.attributes.position.array,
  index=current.solid.geometry.index.array,tape=tapePaths[1].points,regions=anatomy}={}) {
  const fold=tape[0][1];
  return Object.values(regions).map(({sign,center:[cx]})=>{
    const center=cx+sign*.010;
    return [-40,-20,0,20,40].map(mm=>{
      const x=center+sign*mm/1000;
      let wall=-Infinity,low=Infinity;
      for (let j=0;j<tape.length;j++) {
        const [u,,z]=tape[j],[w,,h]=tape[(j+1)%tape.length];
        if ((u>x)!==(w>x)) wall=Math.max(wall,z+(h-z)*(x-u)/(w-u));
      }
      if (!Number.isFinite(wall)) throw Error('下围截面缺失');
      for (let i=0;i<index.length;i++) {
        const a=3*index[i],b=3*index[i%3===2?i-2:i+1];
        if ((v[a]>x)===(v[b]>x) || Math.abs(v[a+1]-fold)>.09) continue;
        const t=(x-v[a])/(v[b]-v[a]);
        if (v[a+2]+t*(v[b+2]-v[a+2])<wall+.015) continue;
        low=Math.min(low,v[a+1]+t*(v[b+1]-v[a+1]));
      }
      return (low-fold)*1000;
    });
  });
}

function checkArcs(arcs,label) {
  assert.equal(arcs.length,2);
  for (const [i,row] of arcs.entries()) {
    const id=label+' '+['左','右'][i]+' 下缘高度（mm）'+row.map(x=>x.toFixed(2)).join(' / ');
    assert.ok(row.every(Number.isFinite),id);
    for (const d of [-1,1]) {
      const near=row[2+d]-row[2],far=row[2+2*d]-row[2];
      // Both halves must already rise near the centre, then steepen.
      assert.ok(near>.3 && far>3.5 && far>2*near,id);
    }
    assert.ok(row[2]<0,id);
  }
}

function checkProfiles(soft,medium,post) {
  checkArcs(soft,'术前支撑 5');
  checkArcs(medium,'术前支撑 50');
  checkArcs(post,'ERSF-625Q');
  for (const [i,row] of soft.entries()) {
    const drop=medium[i][2]-row[2];
    assert.ok(drop>4,['左','右'][i]+'侧减弱支撑后下缘仅下移 '+drop.toFixed(2)+' mm');
  }
}

async function run() {
  const {chromium}=require('playwright-core');
  const {openPage}=require('../tools/open-page.cjs');
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await openPage(page);
    await page.waitForSelector('#status.ready');
    const profiles=[];
    for (const plan of [foldPlan(5),foldPlan(50),foldPlan(5,'ERSF-625Q')]) {
      await page.evaluate(async next=>{
        state={...structuredClone(initial),...next};
        step=next.refs.left?'result':'before';
        refresh();
        await new Promise(requestAnimationFrame);
        if (!$('status').classList.contains('ready') || current.pending || !current.solid.visible ||
            current.solid.geometry.index.count<=meta.indices.length || hasImplants!==!!next.refs.left)
          throw Error('显示网格未就绪');
      },plan);
      profiles.push(await page.evaluate(lowerArcs));
    }
    checkProfiles(...profiles);
    assert.deepEqual(errors,[]);
    console.log('术前两档支撑与植入后双侧下缘弧度通过显示网格检查');
  } finally {await browser.close();}
}
if (require.main===module) run().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={foldPlan,lowerArcs,checkProfiles};
