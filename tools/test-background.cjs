const fs=require('node:fs'),path=require('node:path');
module.exports=function(file){const root=path.dirname(file);return ['models.js','recovery-worker.mjs','exam-report.mjs','exam-search.mjs'].map(n=>fs.readFileSync(path.join(root,n),'utf8').replace(/^export /gm,'')).join('\n')+'\n'+fs.readFileSync(file,'utf8').replace(/^import[^\n]+\n/gm,'');};
