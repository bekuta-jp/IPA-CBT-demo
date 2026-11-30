'use strict';
// Regression test against the production draft and control handlers.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','b.js'),'utf8');
function extract(a,b){
 const i=source.indexOf(a),j=source.indexOf(b,i+1);
 assert(i>=0&&j>i,a);
 return source.slice(i,j);
}
const helpers=extract('function captureTextInput(','function render(){');
const events=extract('function attachAnswerEvents(','function renderPreserveScroll(');
const filter=extract('function filterAllowed(','function validateSet(');
const report=vm.runInNewContext(helpers+events+filter+"\nlet exam={id:'test'},started=true,completed=false,answers={},flags={},renderedTextInputs=new Map(),saved={};\nconst fieldKey=(q,f)=>q.number+':'+f.id;\nconst CSS={escape:x=>x};\nconst elements={};\nconst pane={querySelector:()=>null,querySelectorAll:s=>elements[s]||[]};\nconst $=id=>id==='answers'?pane:{setAttribute(){}};\nconst save=()=>{saved=JSON.parse(JSON.stringify(answers))};\nconst check=(ok,msg)=>{if(!ok)throw Error(msg)};\nconst field=(id,type='long',more={})=>({id,type,maxLength:1000,allowedChars:'any',maxLengthVerified:false,...more});\nconst q1={number:1,fields:[field('s1'),field('s2','single'),field('s3','short'),field('s4','word',{allowedChars:'katakana',maxLength:12})]};\nconst q2={number:2,fields:[field('s1')]};\nfunction input(k){return {dataset:{input:k},value:'',disabled:false}}\nfunction radio(k,v){return {dataset:{radio:k,value:v},classList:{toggle(){}}}}\nconst first=input('1:s1'),short=input('1:s3'),kana=input('1:s4'),r=radio('1:s2','ア');\nelements['[data-input]']=[first,short,kana];elements['[data-radio]']=[r];attachAnswerEvents(q1);\nfirst.oncompositionstart();first.value='変換途中の文章';first.oninput({isComposing:true});\ncheck(saved['1:s1']==='変換途中の文章','composition draft not saved');\nshort.value='短文の解答';short.oninput({});\nr.onclick();check(answers['1:s1']==='変換途中の文章','choice erased draft');\ncheck(renderedTextInputs.get('1:s1').el===first,'choice rebuilt the text field');\ncheck(saved['1:s3']==='短文の解答','short answer lost');\nkana.oncompositionstart();kana.value='かたかな';kana.oninput({isComposing:true});\ncheck(kana.value==='かたかな'&&saved['1:s4']==='かたかな','IME filtered before conversion');\nkana.value='カタカナ';kana.oncompositionend();\ncheck(saved['1:s4']==='カタカナ','committed IME value missing');\nfirst.value='変更後の文章';captureAnswerDrafts();save();renderedTextInputs.clear();\nconst second=input('2:s1');elements['[data-input]']=[second];elements['[data-radio]']=[];attachAnswerEvents(q2);\nsecond.value='別の問の記述';second.oninput({});\nfirst.value='古いイベント';first.oncompositionend();\ncheck(saved['1:s1']==='変更後の文章','detached event overwrote saved answer');\ncheck(saved['2:s1']==='別の問の記述','question key collision');\ncaptureAnswerDrafts();renderedTextInputs.clear();\nconst restored=input('1:s1');elements['[data-input]']=[restored];attachAnswerEvents(q1);\ncheck(restored.value==='変更後の文章','return lost text');\nrestored.value='改行を含む記述\\n次の行';restored.oninput({});\ncaptureAnswerDrafts();save();renderedTextInputs.clear();\nanswers=JSON.parse(JSON.stringify(saved));\nconst resumed=input('1:s1');elements['[data-input]']=[resumed];attachAnswerEvents(q1);\ncheck(resumed.value==='改行を含む記述\\n次の行','serialized resume lost multiline text');\nexam={id:'new-test'};answers={};renderedTextInputs.clear();\nresumed.value='前のセッション';resumed.onblur();\ncheck(!('1:s1' in answers),'old session draft leaked into new exam');\n({ok:true});\n");
assert.equal(report.ok,true);
assert(source.includes('function render(){if(!exam)return;captureAnswerDrafts();renderedTextInputs.clear();'));
assert(source.includes('function finish(auto=false){if(!started||completed)return;captureAnswerDrafts();save();'));
console.log('PASS: Subject B text draft persistence, IME, cross-question navigation, same-page choices, resume and stale events');
