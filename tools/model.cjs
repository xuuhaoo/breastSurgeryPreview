// Use the same packed assets, calculator and review protocol as index.html.
const {existsSync,readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {gunzipSync}=require('node:zlib');
const source=file=>readFileSync(resolve(__dirname,'..',file),'utf8');
const load=(file,key)=>Function(source(file)+'\nreturn '+key)();
const unpack=(file,key)=>JSON.parse(gunzipSync(Buffer.from(load(file,key),'base64')));
const meta=unpack('assets/model/body.js','bodyArchive');
meta.catalog=load('assets/catalog/catalog.js','implantCatalog');
meta.shape=load('assets/model/shape.js','shapeModel');
meta.febio=unpack('assets/model/febio.js','febioArchive');
meta.implantTuning=load('assets/model/implant-tuning.js','implantTuning');
const api=Function(['model/mechanics.js','model/tissue.js','model/contact.js','model/geometry.js','review/review.js'].map(source).join('\n')+
  '\nreturn {standingMechanics,tissueDiffusion,implantBend,implantSection,implantProfile,createGeometryEditor,implantReview}')();
const evaluate=api.createGeometryEditor(meta);
const confirmed=load('assets/review/confirmed.js','confirmedImplants');
const audit=existsSync(resolve(__dirname,'../assets/review/audit.js'))?load('assets/review/audit.js','implantAudit'):{};
module.exports={meta,evaluate,confirmed,audit,...api};
