import fs from 'node:fs';
import path from 'node:path';
const candidates=[];
function walk(dir) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const file=path.join(dir,entry.name);
    if(entry.isDirectory()) { walk(file); continue; }
    if(!/\.component\.(html|ts)$/.test(file)) continue;
    const text=fs.readFileSync(file,'utf8');
    const pattern=/<label\b([^>]*)>([\s\S]*?)<\/label>\s*(<(?:input|select|textarea)\b[^>]*>)/g;
    for(const match of text.matchAll(pattern)) {
      const [,attrs,body,tag]=match;
      if(/\bfor=/.test(attrs)||/aria-label|\bid=/.test(tag)||/<input|<select|<textarea|{{|@if/.test(body)) continue;
      const label=body.replace(/<[^>]*>/g,' ').replace(/\*/g,'').replace(/\s+/g,' ').trim();
      if(!label||label.includes('"')) continue;
      candidates.push({file:file.replaceAll('\\','/'),tag,label});
    }
  }
}
walk('src/app');
const patches=[];
for(const file of new Set(candidates.map(x=>x.file))) {
  if(file.includes('/my-appointment/')) continue;
  const original=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
  let revised=original;
  for(const x of candidates.filter(x=>x.file===file&&!/\[id\]/.test(x.tag))) revised=revised.replace(x.tag.replaceAll('\r\n','\n'),x.tag.replaceAll('\r\n','\n').replace(/^<(\w+)/,`<$1 aria-label="${x.label}"`));
  const before=original.split('\n'),after=revised.split('\n');
  let patch=`*** Begin Patch\n*** Update File: C:/dentalprojectnew/${file}\n`;
  for(let i=0;i<before.length;i++) if(before[i]!==after[i]) patch+=`@@\n-${before[i]}\n+${after[i]}\n`;
  if(original!==revised) patches.push(patch+'*** End Patch');
}
console.log(JSON.stringify(patches));
