// Import an explicitly reviewed book into source control. Never auto-accept
// the rest of a series or rewrite an existing lock when the solver changes.
const {resolve}=require('node:path');
const {readFileSync,writeFileSync}=require('node:fs');
const {meta,confirmed,evaluate,implantReview}=require('./model.cjs');
const {protocol,plan,snapshot}=implantReview;
function verify(code,stamp,restStamp) {
  if (!Object.hasOwn(meta.febio.lookup,code)) throw Error('未知型号 '+code);
  const record=snapshot(meta,code,evaluate(plan(code)));
  if (!record.eligible || record.stamp!==stamp || restStamp && record.restStamp!==restStamp)
    throw Error(code+' 与核对时的版本不符，不能锁定');
  return record;
}
function merge(book) {
  if (book?.protocol!==protocol || !Array.isArray(book.records)) throw Error('核对文件格式或版本不匹配');
  const next={...confirmed};
  for (const {code,stamp,decision,restStamp} of book.records) {
    if (decision!=='approved') continue;
    const item=verify(code,stamp,restStamp);
    if (Object.hasOwn(next,code)) {
      if (next[code].stamp!==stamp) throw Error('不能覆盖已确认的 '+code);
      continue;
    }
    // No notes, personal plans or timestamps in the release fixture.
    next[code]={...item,vertices:Buffer.from(item.vertices.buffer).toString('base64')};
  }
  return next;
}
if (require.main===module) {
  const file=process.argv[2];
  if (!file) throw Error('请提供逐款核对页面导出的 JSON 记录');
  const next=merge(JSON.parse(readFileSync(file,'utf8')));
  const rows=Object.entries(next).map(([k,v])=>'  '+JSON.stringify(k)+': '+JSON.stringify(v));
  writeFileSync(resolve(__dirname,'../assets/review/confirmed.js'),
    '// User-approved standard phantom snapshots. Only tools/lock-review.cjs writes these.\n'+
    'const confirmedImplants=Object.freeze({\n'+rows.join(',\n')+'\n});\n');
  console.log('新增 '+(rows.length-Object.keys(confirmed).length)+' 个型号，共锁定 '+rows.length+' 款。');
}
module.exports={merge};
