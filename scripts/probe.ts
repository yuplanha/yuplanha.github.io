import fs from 'node:fs';
import { readXlsx } from '../src/core/xlsx';
import { analyzeWorkbook } from '../src/core/importer';
const buf=fs.readFileSync('/home/claude/quiz-app/tests/fixtures/mau-700-cau.xlsx');
const wb=await readXlsx(new Uint8Array(buf));
const truth=JSON.parse(fs.readFileSync('/home/claude/quiz-app/tests/fixtures/truth-openpyxl.json','utf8'));
let diff=0; const rows=wb.sheets[0].rows;
for(let r=0;r<truth.length;r++) for(let c=0;c<6;c++){ if((rows[r][c]??'')!==truth[r][c]){diff++; if(diff<5)console.log('DIFF',r,c,JSON.stringify(rows[r][c]),JSON.stringify(truth[r][c]))}}
console.log('rows',rows.length,'diff cells',diff);
const {result,detection}=analyzeWorkbook(wb);
console.log(detection.layout?.method, JSON.stringify(detection.layout?.columns));
console.log(JSON.stringify(result!.stats,null,1));
console.log(result!.fileIssues);
const bad=result!.questions.filter(q=>!q.gradable||q.issues.some(i=>i.severity!=='info'));
for(const q of bad) console.log(q.stt,q.type,q.issues.filter(i=>i.severity!=='info').map(i=>i.code+': '+i.message).join(' | '));
