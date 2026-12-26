// Node 22+, FEBio 4.13. Run outside the browser. See README for commands.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {spawn} = require('node:child_process');
const {gzipSync} = require('node:zlib');
const {runInNewContext} = require('node:vm');

const root=path.resolve(__dirname,'..');
const load=(file,key)=>runInNewContext(fs.readFileSync(path.join(root,file),'utf8')+'\n'+key);
const catalog=load('assets/catalog/catalog.js','implantCatalog');
const {implantProfile,implantSection,tissueSurface}=load('model/geometry.js','({implantProfile,implantSection,tissueSurface})');
const work=path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(),'gnm-febio-')));
const requested=new Set(process.argv.slice(3));
const jobs=Number(process.env.JOBS || Math.min(6,os.availableParallelism()));
if (!Number.isInteger(jobs) || jobs<1) throw Error('JOBS must be a positive integer');
const config=process.env.FEBIO_CONFIG ? ['-config',path.resolve(process.env.FEBIO_CONFIG)] : [];
const binary=process.env.FEBIO_BIN || 'febio4';

// Physical coordinates in mm. N-mm-s uses tonnes for mass. E values in kPa
// are illustrative sampling levels, not estimates from any patient's data.
const n=7, radius=96, layers=4, depths=[8,20,48,74,100], moduli=[6,11,18];
const stride=(n+1)*(2*n+1), resolution=.05;
const profiles=[null], lookup={}, keys=new Map();
for (const group of catalog) for (const row of group.sizes) {
  const code=row[0];
  if (requested.size && !requested.has(code)) continue;
  const spec=implantProfile(group,row);
  const key=JSON.stringify(spec);
  if (!keys.has(key)) {
    keys.set(key,profiles.length);
    profiles.push(spec);
  }
  lookup[code]=keys.get(key);
}
for (const code of requested) if (!Object.hasOwn(lookup,code)) throw Error('Unknown implant '+code);

// A symmetry half of an idealized, unloaded mound. The back ring is attached,
// the interior can slide on the chest wall. The final 1.5 mm is a stiffer
// outer layer. The posterior contact surface starts flat and progressively
// takes the catalogue shape. Its motion is prescribed, never the skin's.
function model(depth,E,spec,steps) {
  const points=[], solids=[], parts=[], sets=[], bc=[], map=[];
  let elements=0;
  function grid(nx,ny,nz,position) {
    const nodes=[];
    for (let k=0;k<=nz;k++) {
      const slice=[];
      for (let j=0;j<=ny;j++) {
        const row=[];
        for (let i=0;i<=nx;i++) row.push(points.push(position(i,j,k)));
        slice.push(row);
      }
      nodes.push(slice);
    }
    return nodes;
  }
  function block(mesh,name,mat,first,last) {
    parts.push(`<SolidDomain name="${name}" mat="${mat}"/>`);
    solids.push(`<Elements type="hex8" name="${name}">`);
    for (let k=first;k<last;k++) {
      for (let j=0;j<mesh[k].length-1;j++) for (let i=0;i<mesh[k][j].length-1;i++) {
        const quad=a=>[a[j][i],a[j][i+1],a[j+1][i+1],a[j+1][i]];
        const face=quad(mesh[k]), top=quad(mesh[k+1]);
        solids.push(`<elem id="${++elements}">${face},${top}</elem>`);
        if (mat!=='form') tissue.push(face.concat(top));
      }
    }
    solids.push('</Elements>');
  }
  function surface(name,g,back) {
    sets.push(`<Surface name="${name}">`);
    let id=0;
    for (let j=0;j<g.length-1;j++) for (let i=0;i<g[j].length-1;i++) {
      const face=[g[j][i],g[j][i+1],g[j+1][i+1],g[j+1][i]];
      if (back) face.reverse();
      sets.push(`<quad4 id="${++id}">${face}</quad4>`);
    }
    sets.push('</Surface>');
  }
  function fix(name,ids,axes) {
    sets.push(`<NodeSet name="${name}">${ids}</NodeSet>`);
    const flags=[...axes].map(k=>`<${k}_dof>1</${k}_dof>`).join('');
    bc.push(`<bc type="zero displacement" node_set="${name}">${flags}</bc>`);
  }
  const tissue=[];
  const g=grid(n,2*n,layers,(i,j,k)=>{
    const x=i*radius/n, y=(j-n)*radius/n;
    const z=tissueSurface(depth,radius,x,y);
    return [x,y,k===layers ? z : k*(z-1.5)/(layers-1)];
  });
  block(g,'bulk','tissue',0,layers-1);
  block(g,'outer','skin',layers-1,layers);
  surface('posterior',g[0],true);
  const count=points.length;
  sets.push(`<NodeSet name="tissueNodes">${g.flat(2)}</NodeSet>`);
  const rim=g[0].flat().filter(id=>Math.hypot(...points[id-1])>=.93*radius);
  fix('rim',rim,'xyz');
  fix('symmetry',g.flat().map(row=>row[0]).filter(id=>!rim.includes(id)),'x');

  const tool=grid(2*n+4,4*n+4,1,(i,j,k)=>{
    const x=(i-2)*radius/(2*n), y=(j-2*n-2)*radius/(2*n);
    if (k) {
      let height=0;
      if (spec) {
        const row=implantSection(spec,2*y/spec.height);
        const u=row.width ? 2*x/(spec.width*row.width) : Infinity;
        if (Math.abs(u)<1) height=spec.projection*(.09+.91*row.front*(1-u*u)**spec.exponent);
      }
      map.push(`<node lid="${map.length+1}">${height.toFixed(6)}</node>`);
    }
    return [x,y,k?0:-8];
  });
  block(tool,'tool','form',0,1);
  surface('frontal',tool[1],false);
  fix('hold',tool[0].flat(),'xyz');
  fix('guide',tool[1].flat(),'xy');
  bc.push('<bc type="prescribed displacement" node_set="guide"><dof>z</dof><value type="map" lc="2">inflation</value></bc>');
  // Nearly incompressible, uncoupled neo-Hookean solids, nu=0.485.
  function material(id,name,young) {
    return `<material id="${id}" name="${name}" type="incomp neo-Hookean">
<density>1e-9</density><G>${young*.001/2.97}</G><k>${young*.001/.09}</k></material>`;
  }
  // FEBio subtracts density * body force in the solid residual, hence +Y
  // for gravity here. After t=.35 the load stays on during insertion.
  const xml=`<?xml version="1.0" encoding="UTF-8"?>
<febio_spec version="4.0">
<Module type="solid"/>
<Control>
  <analysis>STATIC</analysis><time_steps>${steps}</time_steps><step_size>${1/steps}</step_size>
  <plot_level>PLOT_NEVER</plot_level><output_level>OUTPUT_FINAL</output_level>
  <solver>
    <max_refs>25</max_refs><dtol>0.001</dtol><etol>0.01</etol><rtol>0</rtol>
    <lstol>0.9</lstol><min_residual>1e-18</min_residual>
    <qn_method type="BFGS"><max_ups>5</max_ups></qn_method>
  </solver>
  <time_stepper><dtmin>0.0001</dtmin><dtmax>${steps===100 ? .11 : .035}</dtmax>
  <aggressiveness>1</aggressiveness><max_retries>10</max_retries><opt_iter>9</opt_iter></time_stepper>
</Control>
<Material>
${material(1,'tissue',E)}
${material(2,'skin',38)}
<material id="3" name="form" type="neo-Hookean"><density>1.e-9</density><E>.001</E><v>.25</v></material>
</Material>
<Mesh>
<Nodes name="all">
${points.map((v,i)=>`<node id="${i+1}">${v}</node>`).join('\n')}
</Nodes>
${solids.join('\n')}
${sets.join('\n')}
<SurfacePair name="bed"><primary>posterior</primary><secondary>frontal</secondary></SurfacePair>
</Mesh>
<MeshDomains>${parts.join('\n')}</MeshDomains>
<MeshData><NodeData name="inflation" node_set="guide">${map.join('\n')}</NodeData></MeshData>
<Boundary>${bc.join('\n')}</Boundary>
<Loads><body_load type="body force"><force lc="1">0,9810,0</force></body_load></Loads>
<Contact>
<contact type="sliding-elastic" name="pocket" surface_pair="bed">
  <laugon>0</laugon><auto_penalty>0</auto_penalty><penalty>0.012</penalty>
  <two_pass>0</two_pass><symmetric_stiffness>1</symmetric_stiffness>
  <search_radius>45</search_radius><search_tol>0.02</search_tol><fric_coeff>0</fric_coeff>
</contact>
</Contact>
<LoadData>
<load_controller id="1" type="loadcurve"><points><point>0,0</point><point>0.35,1</point><point>1,1</point></points></load_controller>
<load_controller id="2" type="loadcurve"><points><point>0,0</point><point>0.35,0</point><point>1,1</point></points></load_controller>
</LoadData>
<Output><logfile>
<node_data file="nodes.txt" data="ux;uy;uz" node_set="tissueNodes"/>
<element_data file="strain.txt" data="J;Ez;sz">1:${tissue.length}</element_data>
<face_data file="contact.txt" surface="posterior" data="contact gap;contact pressure"/>
</logfile></Output>
</febio_spec>
`;
  return {xml,points:points.slice(0,count),tissue};
}

// Recompute the deformed volume and orientation at all eight quadrature
// points of every tissue hex. A positive average J can conceal a local fold.
const corners=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
const derivatives=corners.map(x=>corners.map(c=>c.map((v,i)=>{
  const j=(i+1)%3,k=(i+2)%3;
  return v*(1+c[j]*x[j]/Math.sqrt(3))*(1+c[k]*x[k]/Math.sqrt(3))/8;
})));
function readCase(dir,{points,tissue},implanted) {
  const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
  const log=read('model.log');
  const version=log.match(/\bversion ([0-9]+\.[0-9]+\.[\w.]+)/)?.[1];
  if (!version || !log.includes('N O R M A L   T E R M I N A T I O N')) throw Error('Incomplete FEBio run');
  function table(name,count,columns) {
    const lines=read(name+'.txt').trim().split(/\r?\n/);
    if (!/^\*Time\s*=\s*1(?:\.0*)?$/.test(lines[1]) || lines.length!==count+3) throw Error('Incomplete '+name);
    return lines.slice(3).map((s,i)=>{
      const row=s.trim().split(/\s+/).map(Number);
      if (row[0]!==i+1 || row.length!==columns+1 || !row.every(Number.isFinite)) throw Error('Invalid '+name);
      return row.slice(1);
    });
  }
  const delta=table('nodes',points.length,3);
  const strain=table('strain',tissue.length,3);
  const contact=table('contact',2*n*n,2);
  const current=points.map((pt,i)=>pt.map((v,k)=>v+delta[i][k]));
  function jacobian(nodes,el,d) {
    let a=0,b=0,c=0,e=0,f=0,g=0,h=0,j=0,k=0;
    for (let i=0;i<8;i++) {
      const p=nodes[el[i]-1], w=d[i];
      a+=p[0]*w[0]; b+=p[0]*w[1]; c+=p[0]*w[2];
      e+=p[1]*w[0]; f+=p[1]*w[1]; g+=p[1]*w[2];
      h+=p[2]*w[0]; j+=p[2]*w[1]; k+=p[2]*w[2];
    }
    return a*(f*k-g*j)-b*(e*k-g*h)+c*(e*j-f*h);
  }
  let before=0,after=0,minJ=Infinity;
  for (const el of tissue) for (const d of derivatives) {
    const a=jacobian(points,el,d), b=jacobian(current,el,d);
    if (!(a>0 && b>0)) throw Error('Inverted tissue element');
    minJ=Math.min(minJ,b/a);
    before+=a;
    after+=b;
  }
  const gap=Math.max(...contact.map(row=>row[0]));
  const pressure=Math.max(...contact.map(row=>row[1]));
  const ez=Math.min(...strain.map(row=>row[1]));
  const volume=after/before-1;
  const front=delta.slice(-stride).flat(), center=n*(n+1);
  if (implanted ? !(pressure>0 && ez<0 && front[center*3+2]>0) : front[center*3+1]>=0)
    throw Error('Missing gravity or compression response');
  if (Math.abs(volume)>.06 || gap>2) throw Error('Excessive volume change or contact gap '+volume+' '+gap);
  return {version,minJ,volume,gap,pressure,ez,front,back:delta[center][2]};
}

async function solve(i,d,e) {
  let failure;
  const name=`p${i}-d${depths[d]}-e${moduli[e]}`;
  for (const steps of [100,400]) {
    const input=model(depths[d],moduli[e],profiles[i],steps);
    const key=createHash('sha256').update(input.xml).digest('hex').slice(0,20);
    const dir=path.join(work,key);
    fs.mkdirSync(dir,{recursive:true});
    const file=path.join(dir,'model.feb'), done=path.join(dir,'done');
    if (fs.existsSync(done)) {
      try {
        if (fs.readFileSync(done,'utf8')===key && fs.readFileSync(file,'utf8')===input.xml)
          return {...readCase(dir,input,i!==0),key};
      } catch (err) {
        console.warn('Recomputing invalid cached case',name,err.message);
      }
      fs.rmSync(done,{force:true});
    }
    try {
      fs.writeFileSync(file,input.xml);
      await new Promise((resolve,reject)=>{
        const proc=spawn(binary,['-i','model.feb',...config,'-nosplash'],{cwd:dir,stdio:'ignore',
          env:{...process.env,OMP_NUM_THREADS:'1',VECLIB_MAXIMUM_THREADS:'1'},timeout:180000});
        proc.on('error',reject);
        proc.on('close',(code,signal)=>code===0?resolve():reject(Error('FEBio exit '+(signal??code))));
      });
      const result=readCase(dir,input,i!==0);
      fs.writeFileSync(done,key);
      return {...result,key};
    } catch (err) {
      if (err.code==='ENOENT' && err.syscall?.startsWith('spawn')) throw err;
      failure=Error(name+' '+dir+' '+err.message);
    }
  }
  throw failure;
}

async function build() {
  const cases=profiles.flatMap((_,i)=>depths.flatMap((_,d)=>moduli.map((_,e)=>[i,d,e])));
  const results=[], errors=[];
  let next=0,done=0;
  const start=Date.now();
  console.log(`${cases.length} cases, ${jobs} workers, ${work}`);
  await Promise.all(Array.from({length:jobs},async()=>{
    while (next<cases.length) {
      const k=next++;
      try { results[k]=await solve(...cases[k]); }
      catch (err) {
        if (err.syscall?.startsWith('spawn')) throw err;
        errors.push(err.message);
        console.error(err.message);
      }
      if (++done%50===0 || done===cases.length) console.log(`${done}/${cases.length} (${Math.round((Date.now()-start)/1000)}s), ${errors.length} failed`);
    }
  }));
  if (errors.length) throw Error('Incomplete results. No public data updated.');
  const versions=new Set(results.map(r=>r.version));
  if (versions.size!==1) throw Error('Mixed FEBio versions');
  const max=f=>Math.max(...results.map(f));
  const metrics={cases:cases.length,profiles:profiles.length-1,minJ:-max(r=>-r.minJ),
    maxVolumeChange:max(r=>Math.abs(r.volume)),maxMeanGap:max(r=>r.gap)};
  const report=[];
  const fields=results.map(({front,...stats},k)=>{
    const [i,d,e]=cases[k], rest=results[d*moduli.length+e];
    const center=3*n*(n+1);
    const dz=front[center+2]-rest.front[center+2];
    report.push({profile:profiles[i],depth:depths[d],E:moduli[e],...stats,
      center:front.slice(center,center+3),centralShortening:stats.back-rest.back-dz});
    // The first block stores gravity, subsequent blocks only the change
    // relative to the same tissue standing without the implant.
    return front.map((v,j)=>Math.round((v-(i?rest.front[j]:0))/resolution));
  });
  const data={version:results[0].version,n,radius,depths,moduli,resolution,metrics,lookup,profiles,fields};
  fs.writeFileSync(path.join(work,'report.json'),JSON.stringify(report));
  const packed=gzipSync(JSON.stringify(data),{level:9}).toString('base64');
  const file=path.join(requested.size?work:path.join(root,'assets','model'),'febio.js');
  const temp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,`// Generated by tools/build-febio.cjs using FEBio ${data.version}\nconst febioArchive = '${packed}';\n`);
  fs.renameSync(temp,file);
  console.log(file,metrics);
}
build().catch(err=>{console.error(err);process.exitCode=1;});
