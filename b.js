'use strict';
/* 非公式 科目B CBT 模擬環境。公式・未公開問題の配布や採点を行わない。 */
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key='ap-cbt-b-v1';
let sets=new Map(), exam=null, current=0, started=false, completed=false, endTime=0, seconds=0, clock=null;
let answers={}, flags={}, selected=[1], pending=[1], selectionCommitted=false, marks={}, notes='', noteHtml='', internalClipboard='', notesMode='romaji', quickTest=false;
const renderedTextInputs=new Map();
let markerColor='', markerWidth=18, zoom=100, dragPoint=null, splitterDrag=false, pendingFinish=false;
const letter=['ア','イ','ウ','エ'];
const shortTypes=new Set(['single','multi','dropdown','word','short','long']);
const copyableTags=['MARK','SPAN','DIV','P','BR'];
function save(){if(!exam)return;try{localStorage.setItem(key,JSON.stringify({exam,current,started,completed,endTime,seconds,answers,flags,selected,pending,selectionCommitted,marks,notes,noteHtml,notesMode,quickTest,zoom}));}catch(e){console.warn('localStorage unavailable',e)}}
function restore(){let x;try{x=JSON.parse(localStorage.getItem(key)||'null')}catch(_){return false}if(!x?.exam?.questions?.length)return false;
 try{const restored=validateSet(x.exam);renderedTextInputs.clear();exam=restored;current=Math.max(0,Math.min(x.current||0,exam.questions.length-1));started=!!x.started;completed=!!x.completed;endTime=x.endTime||0;seconds=x.seconds||0;answers=x.answers||{};flags=x.flags||{};selected=x.selected||[1];pending=x.pending||selected.slice();selectionCommitted=!!x.selectionCommitted;marks=x.marks||{};notes=x.notes||'';noteHtml=sanitizeMemo(x.noteHtml||esc(notes));notesMode=x.notesMode||'romaji';quickTest=!!x.quickTest;zoom=x.zoom||100;$('memo-text').innerHTML=noteHtml;return true}catch(e){console.warn(e);return false}}
function text(v){return String(v??'')}
function safeImage(v){if(typeof v!=='string'||!v)return '';if(/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(v))return v;if(/^https:\/\/[a-z0-9.-]+\/[a-z0-9_\-.\/%,?=&+#]+$/i.test(v))return v;if(/^(?!\/|\.\.)(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:png|webp|jpg|jpeg|svg)$/i.test(v))return v;return ''}
// Public past-paper answer metadata is an optional sidecar. Missing/unverified entries keep generic answer boxes.
const META_SCHEMA='ap-b-field-meta-v1';
function safeMetadataFile(p){return typeof p==='string'&&/^sets\/b-meta-[a-z0-9-]+\.json$/.test(p)&&!p.includes('..')?p:''}
function genericField(f){return {...f,type:'long',grading:'llm',fallback:true,verified:false,maxLength:1000,maxLengthVerified:false,allowedChars:'any',prompt:f.prompt||'設問の小問ごとの答えを、(1) a：... のように区別して入力してください。'}}
function applyAnswerMetadata(raw,meta){
 if(!meta||meta.schemaVersion!==META_SCHEMA||meta.setId!==raw.id||!meta.questions||typeof meta.questions!=='object')throw Error('解答欄メタデータの識別子が一致しません。');
 const copy=JSON.parse(JSON.stringify(raw));
 for(const q of copy.questions){
  const spec=meta.questions[String(q.number)];
  if(!spec){q.fields=q.fields.map(genericField);continue}
  const overrides=Array.isArray(spec.fields)?spec.fields:[];
  const complete=new Set(Array.isArray(spec.completeGroups)?spec.completeGroups:[]);
  const valid=new Set(q.fields.map(f=>f.id));
  const unique=new Set();
  for(const f of overrides){
   if(!valid.has(f.parent)||typeof f.id!=='string'||!f.id||unique.has(f.id))throw Error('メタデータの対応先が不正：問'+q.number);
   unique.add(f.id);
   if(!shortTypes.has(f.type)||(['single','dropdown','multi'].includes(f.type)&&(!Array.isArray(f.options)||f.options.length<2)))throw Error('メタデータの解答形式が不正：問'+q.number);
   if(f.verified!==true&&f.grading==='exact')throw Error('未検証フィールドの自動採点指定：問'+q.number);
  }
  q.fields=q.fields.flatMap(parent=>{
    const matches=overrides.filter(f=>f.parent===parent.id);
    if(!complete.has(parent.id)||!matches.length)return [genericField(parent)];
    return matches.map(f=>({...f,sourceGroup:parent.id,sourceAnswerGroup:parent.reference,verified:f.verified===true,fallback:false,
      grading:f.verified===true?f.grading||'llm':'llm',
      reference:f.reference||parent.reference||'',
      maxLength:Number.isInteger(f.maxLength)&&f.maxLength>=1?f.maxLength:1000,
      maxLengthVerified:!!f.maxLengthVerified,allowedChars:f.allowedChars||'any'}));
  });
 }
 copy.metadataVersion=meta.schemaVersion;
 return copy;
}
async function loadAnswerMetadata(raw,descriptor){
 const file=safeMetadataFile(descriptor?.metadataFile||raw.metadataFile);
 if(!file){
   if(raw.sourceUrl) return {...raw,questions:raw.questions.map(q=>({...q,fields:q.fields.map(genericField)}))};
   return raw;
 }
 try{const r=await fetch('./'+file,{cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);
   return applyAnswerMetadata(raw,await r.json());
 }catch(e){console.warn('解答欄メタデータを適用できません。汎用入力欄を使用します。',e);
   return {...raw,questions:raw.questions.map(q=>({...q,fields:q.fields.map(genericField)}))};}
}
function filterAllowed(value,rule){
 if(rule==='digits')return value.replace(/[^0-9]/g,'');
 if(rule==='alphanumeric')return value.replace(/[^0-9a-zA-Z]/g,'');
 if(rule==='alphabet')return value.replace(/[^a-zA-Z]/g,'');
 if(rule==='katakana')return value.replace(/[^\u30a1-\u30fa\u30fc\u30fd\u30fe]/g,'');
 if(rule==='ascii')return value.replace(/[^\x20-\x7e]/g,'');
 if(rule==='kanji')return value.replace(/[^\u3400-\u9fff\uf900-\ufaff\u3005]/g,'');
 return value;
}

function validateSet(o){if(!o||typeof o!=='object'||!Array.isArray(o.questions))throw Error('questions配列が必要です');const id=text(o.id||'local');if(o.questions.length<1||o.questions.length>50)throw Error('大問数は1～50問にしてください');const q=o.questions.map((v,i)=>{let n=Number(v.number)||i+1;if(!Number.isInteger(n)||n<1||n>99)throw Error('問番号が不正');if(!Array.isArray(v.fields)||!v.fields.length)throw Error('設問がありません：問'+n);const content=Array.isArray(v.content)?v.content:[{type:'p',text:text(v.body||v.question||'問題文を入力してください。')}];
 const fields=v.fields.map((f,k)=>{const type=text(f.type||'long');if(!shortTypes.has(type))throw Error('解答欄の種類が不正：'+type);let options=Array.isArray(f.options)?f.options.map(text).slice(0,12):[];if(['single','dropdown','multi'].includes(type)&&options.length<2)throw Error('選択肢が不足：'+n);let grading=(['single','dropdown','multi','word'].includes(type)&&f.grading==='exact')?'exact':'llm';
 let correct=Array.isArray(f.correct)?f.correct.map(text):f.correct==null?[]:[text(f.correct)];if(!correct.length)grading='llm';let max=Math.min(1000,Math.max(1,Number(f.maxLength)||((type==='long')?120:30)));if(o.sourceUrl&&f.verified!==true)grading='llm';
 return {id:text(f.id||'f'+(k+1)),label:text(f.label||'設問'+(k+1)),prompt:text(f.prompt||''),type,options,correct,grading,maxLength:max,weight:Math.max(0,Number(f.weight)||1),caseSensitive:!!f.caseSensitive,reference:text(f.reference||correct.join('／')),reviewedSource:text(f.reviewedSource||''),fallback:!!f.fallback,verified:f.verified===true,sourceGroup:text(f.sourceGroup||''),sourceAnswerGroup:text(f.sourceAnswerGroup||''),maxLengthVerified:f.maxLengthVerified!==false,allowedChars:['any','digits','alphanumeric','ascii','kanji','alphabet','katakana'].includes(f.allowedChars)?f.allowedChars:'any'};});
 return {number:n,title:text(v.title||'分野'),required:!!v.required||n===1,content,fields};});
 const seen=new Set();for(const x of q){if(seen.has(x.number))throw Error('問番号が重複');seen.add(x.number)}return {id,title:text(o.title||id),year:text(o.year||''),season:text(o.season||''),description:text(o.description||''),source:text(o.source||'自作・サンプル問題'),requiredCount:Math.max(0,Math.min(q.length,Number(o.requiredCount??1))),selectCount:Math.max(1,Math.min(q.length,Number(o.selectCount||5))),questions:q,metadataVersion:text(o.metadataVersion||'')};}
function getQ(n){return exam.questions.find(x=>x.number===n)}
function currentQ(){return exam?.questions[current]}
function fieldKey(q,f){return q.number+':'+f.id}
function getAnswer(q,f){const a=answers[fieldKey(q,f)];return a==null?(f.type==='multi'?[]:''):a}
function normalize(v,sensitive=false){let t=String(v??'').normalize('NFKC').replace(/\s+/g,'').trim();return sensitive?t:t.toLocaleLowerCase('ja')}
function isAnswered(q,f){let a=getAnswer(q,f);return Array.isArray(a)?a.length>0:!!String(a).trim()}
function emit(name,data){console.log('AP CBT B:',name,data||'')}
function registerDemo(raw){const set=validateSet(raw);sets.set(set.id,set);return set}
function openDialog(html){$('dialog').innerHTML=html;$('layer').classList.remove('hidden')}
function closeDialog(){$('layer').classList.add('hidden')}
function begin(){if(!exam)return;renderedTextInputs.clear();started=true;completed=false;selectionCommitted=false;pending=[...new Set(exam.questions.filter(q=>q.required).map(q=>q.number))];selected=pending.slice();current=0;answers={};flags={};marks={};notes='';noteHtml='';$('memo-text').innerHTML='';const mins=quickTest?15:150;endTime=Date.now()+mins*60*1000;seconds=mins*60;save();render();clockStart();showSelection(true)}
function showSetup(){document.body.classList.remove('exam-running');$('remaining').textContent='02:30:00';const names=[...sets.values()].sort((a,b)=>Number(b.year||0)-Number(a.year||0)||String(b.season||'').localeCompare(a.season||'','ja'));let options=[['公式公開過去問',names.filter(x=>x.file)],['自作・操作確認',names.filter(x=>!x.file)]].filter(x=>x[1].length).map(([label,items])=>'<optgroup label="'+esc(label)+'">'+items.map(x=>`<option value="${esc(x.id)}">${esc(x.title)}</option>`).join('')+'</optgroup>').join('');let ready=!!localStorage.getItem(key);
 openDialog(`<h2>応用情報技術者試験 科目B｜問題選択</h2><p>公式の記述式CBT画面を模した練習環境です。問題集を選んでください。</p><div class="formset"><label for="dataset">問題セット</label><select id="dataset" style="width:100%">${options}</select><div class="preview-note" id="dataset-info"></div></div><div class="formset"><label><input type="radio" name="exam-length" value="150" checked> 本番時間（150分）</label><label><input type="radio" name="exam-length" value="15"> 操作練習（15分）</label></div><div class="formset"><label for="upload-set">自作問題JSONを読み込む</label><input id="upload-set" type="file" accept=".json,application/json"><p class="subtle">ファイルはこのブラウザだけで読み込みます。GitHubにはアップロードされません。</p></div><div id="setup-message" class="subtle"></div><div class="actions"><a class="btn secondary" style="text-decoration:none" href="./index.html">トップページへ戻る</a>${ready?'<button class="btn secondary" id="resume">前回の続きを再開</button>':''}<button class="btn" id="begin">試験開始</button></div>`);
 $('dataset').onchange=()=>{let v=sets.get($('dataset').value);$('dataset-info').textContent=v?`${v.questions.length||v.count||0}大問・${v.selectCount}問解答／${v.metadataFile?'小問別入力欄（試験運用）':'汎用入力欄'}／${v.description||''}`:''};$('dataset').onchange();
 $('upload-set').onchange=async()=>{try{const file=$('upload-set').files[0];if(!file)return;if(file.size>2_000_000)throw Error('2MB以内のJSONを指定してください。');let obj=JSON.parse(await file.text());let s=registerDemo(obj);$('dataset').insertAdjacentHTML('beforeend',`<option value="${esc(s.id)}">${esc(s.title)}</option>`);$('dataset').value=s.id;$('dataset').onchange();$('setup-message').textContent='読み込み成功：'+s.questions.length+'大問';}catch(e){$('setup-message').textContent='読み込みエラー：'+e.message}};
 $('begin').onclick=async()=>{const btn=$('begin');btn.disabled=true;try{let data=sets.get($('dataset').value);if(data?.file&&!data.questions?.length){const r=await fetch('./'+data.file,{cache:'no-store'});if(!r.ok)throw Error('公開過去問を取得できません（HTTP '+r.status+'）');const raw=await r.json();if(raw.id!==data.id)throw Error('取得した問題セットIDが一致しません');data=registerDemo(await loadAnswerMetadata(raw,data))}exam=validateSet(data);quickTest=document.querySelector('input[name=exam-length]:checked')?.value==='15';closeDialog();begin()}catch(e){$('setup-message').textContent=e.message;btn.disabled=false}};
 if($('resume'))$('resume').onclick=()=>{if(restore()){closeDialog();render();if(!completed)clockStart();else showResults()}else{$('setup-message').textContent='再開データが見つかりません'}};
}
function startApp(){showSetup()}
function selectionCount(){return pending.filter(x=>getQ(x)).length}
function showSelection(initial=false){if(!exam||completed)return;captureAnswerDrafts();save();pending=selectionCommitted?selected.slice():pending;const required=exam.questions.filter(q=>q.required).map(q=>q.number);for(const n of required)if(!pending.includes(n))pending.push(n);
 const cards=exam.questions.map(q=>`<label class="select-q"><div style="display:flex;align-items:center;gap:7px"><input type="checkbox" data-qnum="${q.number}" ${pending.includes(q.number)?'checked':''} ${q.required?'disabled':''}><strong>問${q.number}</strong>${q.required?'<small>必須</small>':''}</div><small>${esc(q.title)}</small></label>`).join('');
 openDialog(`<h2>問題選択</h2><p>解答する大問を選択してください。<strong>「選択」を押すと確定</strong>します。必須問題は変更できません。</p><div id="selection-status" class="selection-status"></div><div class="selection-list">${cards}</div><p class="subtle">選択は試験中も変更できます。採点対象は最後に確定した${exam.selectCount}問です。</p><div class="actions"><button class="btn secondary" id="select-cancel">${initial?'後で選ぶ':'戻る（変更を破棄）'}</button><button class="btn" id="select-confirm">選択</button></div>`);
 function update(){const e=$('selection-status');const count=selectionCount();e.textContent=`選択中：${count} / ${exam.selectCount}問　${selectionCommitted?'（最後の確定：'+selected.length+'問）':'（未確定）'}`;e.classList.toggle('invalid',count!==exam.selectCount)}
 $('dialog').querySelectorAll('[data-qnum]').forEach(e=>{e.onchange=()=>{const n=Number(e.dataset.qnum);pending=e.checked?[...new Set([...pending,n])]:pending.filter(x=>x!==n);update()}});
 $('select-confirm').onclick=()=>{if(selectionCount()!==exam.selectCount){$('selection-status').textContent=`${exam.selectCount}問を指定してください（現在${selectionCount()}問）。`;return}selected=[...pending].sort((a,b)=>a-b);selectionCommitted=true;closeDialog();save();render();};
 $('select-cancel').onclick=()=>{pending=selected.slice();closeDialog();save();render()};update();}
function clockStart(){clearInterval(clock);tick();clock=setInterval(tick,350)}
function tick(){if(!started||completed)return;const s=Math.max(0,Math.ceil((endTime-Date.now())/1000));seconds=s;const h=String(Math.floor(s/3600)).padStart(2,'0'),m=String(Math.floor(s%3600/60)).padStart(2,'0'),ss=String(s%60).padStart(2,'0');$('remaining').textContent=`${h}:${m}:${ss}`;$('remaining').style.color=s<=300?'#bd3041':'';if(s<=0)finish(true)}
function renderBody(q){let out=`<h2>問${q.number}　${esc(q.title)}</h2>`;
 for(const block of q.content){const typ=block?.type||'p';if(typ==='h')out+=`<h3>${esc(block.text)}</h3>`;else if(typ==='p')out+=`<p>${esc(block.text)}</p>`;else if(typ==='code')out+=`<pre>${esc(block.text)}</pre>`;else if(typ==='table')out+=`<table>${Array.isArray(block.headers)?'<tr>'+block.headers.map(h=>`<th>${esc(h)}</th>`).join('')+'</tr>':''}${(block.rows||[]).map(row=>'<tr>'+row.map(v=>`<td>${esc(v)}</td>`).join('')+'</tr>').join('')}</table>`;else if(typ==='image'){let src=safeImage(block.src);if(src)out+=`<img src="${esc(src)}" alt="${esc(block.alt||'設問の図表')}">${block.caption?`<div class="doc-caption">${esc(block.caption)}</div>`:''}`;}
 }
 // オリジナル練習問題では問題文側にも解答群を示す。実過去問の原本画像には重複させない。
 if(q.showChoiceBank!==false&&!q.content.some(b=>b?.type==='image')){for(const f of q.fields){if(!['single','dropdown'].includes(f.type))continue;
   out+='<h3>'+esc(f.label)+' 解答群</h3><p>'+f.options.map((v,i)=>(letter[i]||String(i+1))+' '+esc(v)).join('　　')+'</p>';}}
 return out}
function optionLabel(o,i,f){const t=String(o);return f?.sourceGroup||/^[A-Z○×①-⑳]$/.test(t)||/^[アイウエオカキクケコサシスセソタチツテト]$/.test(t)||/^\d+(?:\.\d+)?$/.test(t)?esc(t):(letter[i]||esc(t));}
function optionText(o,i,f){const label=optionLabel(o,i,f),value=esc(o);return label===value?value:label+'　'+value;}
function renderField(q,f){const k=fieldKey(q,f),value=getAnswer(q,f),flag=!!flags[k],req=f.maxLength;
 let control='';if(f.type==='single'){control='<div>'+f.options.map((o,i)=>`<button class="choicebtn ${value===String(o)?'selected':''}" data-radio="${esc(k)}" data-value="${esc(o)}" title="${esc(o)}">${optionLabel(o,i,f)}</button>`).join('')+'</div>'}
 else if(f.type==='multi'){control=f.options.map((o,i)=>`<label class="multiopt"><input type="checkbox" data-multi="${esc(k)}" value="${esc(o)}" ${value.includes(String(o))?'checked':''}> ${optionText(o,i,f)}</label>`).join('')}
 else if(f.type==='dropdown'){control=`<select class="drop-input" data-drop="${esc(k)}"><option value="">選択してください</option>${f.options.map((o,i)=>`<option value="${esc(o)}" ${value===String(o)?'selected':''}>${optionText(o,i,f)}</option>`).join('')}</select>`}
 else if(f.type==='word'||f.type==='short'){control=`<input class="word-input" data-input="${esc(k)}" type="text" autocomplete="off" spellcheck="false" inputmode="${f.allowedChars==='digits'?'numeric':'text'}" maxlength="${req}" value="${esc(value)}">`}
 else if(f.type==='long'){control=`<textarea class="long-input" data-input="${esc(k)}" maxlength="${req}" autocomplete="off" spellcheck="false">${esc(value)}</textarea><div class="ans-tools"><div><button class="btn secondary" data-edit="cut" data-key="${esc(k)}">カット</button><button class="btn secondary" data-edit="copy" data-key="${esc(k)}">コピー</button><button class="btn secondary" data-edit="paste" data-key="${esc(k)}">ペースト</button></div><span class="count" data-count="${esc(k)}">${f.maxLengthVerified?`${String(value).length} / ${req} 文字`:`${String(value).length}文字（練習用上限 ${req}字）`}</span></div>`}
 return `<section class="answer-box ${flag?'review':''}" id="field-${esc(k.replace(':','-'))}"><label class="answer-heading"><input type="checkbox" data-review="${esc(k)}" ${flag?'checked':''}> ${esc(f.label)}</label><div class="answer-prompt">${esc(f.prompt)}</div>${control}${f.fallback?'<p class="field-notice">解答形式未設定：汎用解答欄です。小問番号を付けて入力してください。</p>':(!f.verified?'<p class="field-notice">入力形式は暫定です。公式の入力形式・制限文字数は未確認のため、正誤はLLMで確認してください。</p>':'')}${['word','short'].includes(f.type)&&f.maxLengthVerified?`<div class="ans-smalltext">入力上限 ${req}字</div>`:''}</section>`;
}
// Keep DOM drafts keyed by their ORIGINAL question/field, not by the current page.
// IME composition is saved as a draft without applying character restrictions until committed.
function captureTextInput(binding,commit=false){
 if(!binding||completed||!started||binding.exam!==exam||renderedTextInputs.get(binding.key)!==binding)return;
 const {el,field,key:k}=binding;
 const value=commit?filterAllowed(el.value,field.allowedChars).slice(0,field.maxLength):el.value;
 if(commit&&el.value!==value)el.value=value;
 answers[k]=value;
 const ct=$('answers').querySelector('[data-count="'+CSS.escape(k)+'"]');
 if(ct)ct.textContent=field.maxLengthVerified?value.length+' / '+field.maxLength+' 文字':value.length+'文字（練習用上限 '+field.maxLength+'字）';
}
function captureAnswerDrafts(){
 if(!started||completed)return;
 for(const binding of renderedTextInputs.values()){
  // A navigation or timeout may precede compositionend; retain the visible draft.
  captureTextInput(binding,!binding.composing);
 }
}
function bindTextAnswer(el,field){
 const k=el.dataset.input;
 const binding={el,field,key:k,exam,composing:false};
 renderedTextInputs.set(k,binding);
 el.disabled=completed;
 // Set the value property explicitly (HTML textarea parsing can drop a leading newline).
 el.value=String(answers[k]??'');
 el.oncompositionstart=()=>{binding.composing=true};
 el.oninput=event=>{if(event?.isComposing)binding.composing=true;captureTextInput(binding,!binding.composing);save()};
 el.oncompositionend=()=>{binding.composing=false;captureTextInput(binding,true);save()};
 el.onblur=()=>{captureTextInput(binding,!binding.composing);save()};
 el.onchange=()=>{captureTextInput(binding,!binding.composing);save()};
}
function refreshReviewControls(q){
 for(const el of $('answers').querySelectorAll('[data-review]')){
  el.checked=!!flags[el.dataset.review];
  el.closest('.answer-box')?.classList.toggle('review',el.checked);
 }
 $('review-all').setAttribute('aria-pressed',String(q.fields.every(f=>flags[fieldKey(q,f)])));
}

function render(){if(!exam)return;captureAnswerDrafts();renderedTextInputs.clear();document.body.classList.toggle('exam-running',!completed);const q=currentQ();if(!q)return;
 $('current-info').textContent=`${exam.questions.length}問中　問${q.number}　${q.title}`;$('answer-label').textContent=`問${q.number}　解答選択欄`;
 $('question-document').innerHTML=renderBody(q);$('question-document').style.fontSize=zoom/100*16+'px';$('zoom').value=zoom;$('zoom-label').textContent=zoom+'%';$('answers').innerHTML=(!selectionCommitted?'<div class="select-note">大問の選択がまだ確定していません。「問題選択」で確定してください。</div>':!selected.includes(q.number)?'<div class="select-note">この大問は現在の解答対象に選択されていません。</div>':'')+q.fields.map(f=>renderField(q,f)).join('');
 $('previous').disabled=current===0||completed;$('next').disabled=current===exam.questions.length-1||completed;$('review-all').disabled=completed;
 $('review-all').setAttribute('aria-pressed',String(q.fields.every(f=>flags[fieldKey(q,f)])));$('question-scroll').scrollTop=0;$('answers-pane').scrollTop=0;attachAnswerEvents(q);redrawMarkers();save()}
function attachAnswerEvents(q){const byKey=k=>q.fields.find(f=>fieldKey(q,f)===k);
 $('answers').querySelectorAll('[data-review]').forEach(el=>el.onchange=()=>{if(completed)return;captureAnswerDrafts();flags[el.dataset.review]=el.checked;refreshReviewControls(q);save()});
 $('answers').querySelectorAll('[data-radio]').forEach(b=>b.onclick=()=>{if(completed)return;captureAnswerDrafts();const k=b.dataset.radio;answers[k]=answers[k]===b.dataset.value?'':b.dataset.value;for(const btn of $('answers').querySelectorAll('[data-radio]'))if(btn.dataset.radio===k)btn.classList.toggle('selected',answers[k]===btn.dataset.value);save()});
 $('answers').querySelectorAll('[data-multi]').forEach(el=>el.onchange=()=>{if(completed)return;captureAnswerDrafts();const k=el.dataset.multi;const f=byKey(k);answers[k]=f.options.filter(v=>Array.from($('answers').querySelectorAll('[data-multi]')).some(e=>e.dataset.multi===k&&e.value===v&&e.checked));save()});
 $('answers').querySelectorAll('[data-drop]').forEach(el=>el.onchange=()=>{if(completed)return;captureAnswerDrafts();answers[el.dataset.drop]=el.value;save()});
 $('answers').querySelectorAll('[data-input]').forEach(el=>{const f=byKey(el.dataset.input);if(f)bindTextAnswer(el,f)});
 $('answers').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{const el=$('answers').querySelector(`[data-input="${CSS.escape(b.dataset.key)}"]`);if(el)textEditing(el,b.dataset.edit)});
}
function renderPreserveScroll(){const y=$('answers-pane').scrollTop,x=$('question-scroll').scrollTop;render();$('answers-pane').scrollTop=y;$('question-scroll').scrollTop=x}
function textEditing(el,op){if(completed)return;const a=el.selectionStart,b=el.selectionEnd;if(op==='copy'||op==='cut'){internalClipboard=el.value.slice(a,b);if(op==='cut'){el.setRangeText('',a,b,'start');el.dispatchEvent(new Event('input',{bubbles:true}));}}else if(op==='paste'){el.setRangeText(internalClipboard,a,b,'end');el.dispatchEvent(new Event('input',{bubbles:true}));}el.focus()}
function next(){if(current<exam.questions.length-1){current++;render()}}
function previous(){if(current>0){current--;render()}}
function showStatus(){if(!exam)return;captureAnswerDrafts();save();let tiles=exam.questions.flatMap(q=>q.fields.map(f=>{const k=fieldKey(q,f);return `<button data-status="${esc(k)}" class="${isAnswered(q,f)?'answered':''} ${flags[k]?'reviewed':''} ${q.number===currentQ().number?'current':''}">問${q.number} ${esc(f.label)}</button>`}));openDialog(`<h2>解答状況</h2><p class="subtle">緑：解答済み　赤枠：後で見直す　黄枠：現在の大問</p><div class="review-status-grid">${tiles.join('')}</div><div class="actions"><button class="btn" id="status-close">閉じる</button></div>`);$('status-close').onclick=closeDialog;$('dialog').querySelectorAll('[data-status]').forEach(b=>b.onclick=()=>{const n=Number(b.dataset.status.split(':')[0]);const i=exam.questions.findIndex(q=>q.number===n);if(i>=0){current=i;closeDialog();render();const target=$('field-'+b.dataset.status.replace(':','-'));if(target)target.scrollIntoView({block:'nearest'})}})}
function noteInfo(){const sel=new Set(selectionCommitted?selected:[]);return exam.questions.filter(q=>sel.has(q.number))}
function evaluation(){let checked=0,correct=0,points=0,possible=0,pendingLLM=0,autoAttempted=0;
 const selectedQuestions=noteInfo();const details=[];
 for(const q of selectedQuestions){for(const f of q.fields){const a=getAnswer(q,f),eligible=f.grading==='exact'&&['single','multi','dropdown','word'].includes(f.type)&&f.correct.length>0;let ok=null;
 if(eligible){if(f.type==='multi'){const expected=f.correct.map(v=>normalize(v,f.caseSensitive)).sort();const actual=(Array.isArray(a)?a:[]).map(v=>normalize(v,f.caseSensitive)).sort();ok=expected.length===actual.length&&expected.every((v,i)=>v===actual[i]);}
 else {const value=normalize(a,f.caseSensitive);ok=!!value&&f.correct.some(e=>normalize(e,f.caseSensitive)===value)}checked++;possible+=f.weight;if(ok){correct++;points+=f.weight}if(isAnswered(q,f))autoAttempted++;}
 else pendingLLM++;
 details.push({question:q.number,fieldId:f.id,label:f.label,type:f.type,autoGraded:eligible,isCorrect:ok,user:a,example:f.reference,correct:f.correct,weight:f.weight,questionPrompt:f.prompt});}}
 return {checked,correct,points,possible,pendingLLM,autoAttempted,selectedQuestions,details}}
function finish(auto=false){if(!started||completed)return;captureAnswerDrafts();save();if(!auto){if(!selectionCommitted||selected.length!==exam.selectCount){openDialog(`<h2>問題選択が未確定です</h2><p class="warning">解答対象の${exam.selectCount}問が確定していません。</p><p>採点対象は最後に確定した問題だけです。問題選択画面で選び直してください。</p><div class="actions"><button class="btn secondary" id="finish-cancel">戻る</button><button class="btn" id="finish-select">問題選択へ</button><button class="btn danger" id="finish-force">このまま終了</button></div>`);$('finish-cancel').onclick=closeDialog;$('finish-select').onclick=()=>showSelection(false);$('finish-force').onclick=()=>finish(true);return}
 openDialog(`<h2>試験を終了しますか？</h2><p>終了すると解答を変更できません。終了後は一意に採点できる設問のみ採点し、記述解答はLLM向けに出力します。</p><div class="actions"><button class="btn secondary" id="no-end">試験へ戻る</button><button class="btn" id="yes-end">終了する</button></div>`);$('no-end').onclick=closeDialog;$('yes-end').onclick=()=>finish(true);return;}
 completed=true;clearInterval(clock);save();render();showResults()}
function showResults(){const r=evaluation(),sel=selected.length;let missing=exam.selectCount-sel;openDialog(`<h2>科目B 模擬試験　終了</h2><p class="subtle">部分的な自動採点結果です。記述式答案の総合得点・合否ではありません。</p><table class="result-table"><tr><th>確定済み大問</th><td>${selectionCommitted?sel:'未確定'} / ${exam.selectCount}問</td></tr><tr><th>自動採点できた設問</th><td><strong>${r.correct} / ${r.checked}</strong> 問正解</td></tr><tr><th>自動採点部分の参考配点</th><td>${r.points} / ${r.possible}（サンプル独自配点）</td></tr><tr><th>LLMによる採点が必要</th><td>${r.pendingLLM} 設問</td></tr></table><p>選択・記号・単語など正解が一意に定まる項目のみを判定しています。短文や説明文には機械的な正誤・0点を付けません。</p><div class="actions"><button id="export-json" class="btn">全答案JSON出力</button><button id="export-md" class="btn secondary">LLM用Markdown出力</button><button id="new-practice" class="btn secondary">問題選択画面へ</button></div>`);$('export-json').onclick=()=>download(JSON.stringify(exportObject(),null,2),'application/json','ap_subject_b_answers.json');$('export-md').onclick=()=>download(markdownReport(),'text/markdown','ap_subject_b_llm_review.md');$('new-practice').onclick=()=>{clearInterval(clock);renderedTextInputs.clear();localStorage.removeItem(key);exam=null;started=false;completed=false;current=0;closeDialog();showSetup()};}
function exportObject(){captureAnswerDrafts();const r=evaluation();return {schemaVersion:'ap-subject-b-results-v1',source:'非公式CBT練習',createdAt:new Date().toISOString(),exam:{id:exam.id,title:exam.title,source:exam.source,selectCount:exam.selectCount,selectedQuestionNumbers:selectionCommitted?selected:[],selectionCommitted,metadataVersion:exam.metadataVersion||null},summary:{autoGraded:r.checked,autoCorrect:r.correct,referencePoints:r.points,referencePossible:r.possible,requiresLLM:r.pendingLLM,notFinalScore:true},selectedQuestions:r.selectedQuestions.map(q=>({questionNumber:q.number,title:q.title,content:q.content.map(b=>b.type==='image'?{...b,src:new URL(b.src,location.href).href}:b),fields:q.fields.map(f=>({id:f.id,label:f.label,prompt:f.prompt,type:f.type,maxLength:f.maxLength,maxLengthVerified:f.maxLengthVerified,allowedChars:f.allowedChars,verified:f.verified,fallback:f.fallback,sourceGroup:f.sourceGroup,sourceAnswerGroup:f.sourceAnswerGroup,choices:f.options,userAnswer:getAnswer(q,f),referenceAnswer:f.reference,reviewedSource:f.reviewedSource,exactAnswers:f.correct,autoGrading:f.grading==='exact'&&['single','multi','dropdown','word'].includes(f.type),reviewFlag:!!flags[fieldKey(q,f)]}))})),nonSelectedAnswers:exam.questions.filter(q=>!selectionCommitted||!selected.includes(q.number)).flatMap(q=>q.fields.filter(f=>isAnswered(q,f)).map(f=>({question:q.number,label:f.label,userAnswer:getAnswer(q,f)})))};}
function markdownReport(){const data=exportObject();let out=['# 科目B CBT模擬試験 — LLM採点・復習依頼','','**未採点の短文・記述式設問のみ**採点してください。公式解答例は参考であり、同じ趣旨の適切な表現には部分点も検討してください。','問題文・選択肢・本人解答を比較し、設問ごとに根拠・全選択肢の説明・改善例・誤答要因を提示してください。自動採点済み項目を再採点する場合も、その旨を明示してください。','','出典: '+data.exam.source,'確定した大問: '+(data.exam.selectedQuestionNumbers.join('、')||'なし'),`自動採点: ${data.summary.autoCorrect}/${data.summary.autoGraded}設問（全体得点ではありません）`,`LLM判定待ち: ${data.summary.requiresLLM}設問`,''];
 for(const q of data.selectedQuestions){out.push('---',`## 問${q.questionNumber} ${q.title}`);for(const block of q.content){if(block.type==='p'||block.type==='h'||block.type==='code')out.push(block.text);if(block.type==='table')out.push('表: '+JSON.stringify({headers:block.headers,rows:block.rows}));if(block.type==='image')out.push('問題画像: '+block.src);}for(const f of q.fields)out.push('',`### ${f.label}（${f.type}${f.fallback?'・汎用':''}）`,f.prompt,`自分の解答: ${Array.isArray(f.userAnswer)?f.userAnswer.join('、'):(f.userAnswer||'未回答')}`,`模範解答例: ${f.referenceAnswer||'未登録'}`,f.sourceAnswerGroup?`公式解答例（元の設問全体）: ${f.sourceAnswerGroup}`:'',`採点区分: ${f.autoGrading?'機械採点対象（同義語などは別途確認可）':'LLMで採点してください'}`);}
 return out.join('\n');}
function download(content,mime,name){const blob=new Blob([content],{type:mime+';charset=utf-8'}),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1200)}
/* 問題文マーカー：座標は本文の幅・高さに対する相対値で保存する。 */
function canvasCtx(){return $('marker-canvas').getContext('2d')}
function canvasSize(){const wrap=$('doc-wrap'),c=$('marker-canvas'),w=wrap.clientWidth,h=Math.max(wrap.scrollHeight,wrap.clientHeight);const scale=window.devicePixelRatio||1;c.style.width=w+'px';c.style.height=h+'px';c.width=Math.round(w*scale);c.height=Math.round(h*scale);const ctx=canvasCtx();ctx.setTransform(scale,0,0,scale,0,0);return {w,h,ctx}}
function redrawMarkers(){if(!exam)return;const {w,h,ctx}=canvasSize();ctx.clearRect(0,0,w,h);for(const s of marks[String(currentQ().number)]||[]){ctx.beginPath();ctx.strokeStyle=s.color==='red'?'#db334b':s.color==='blue'?'#2b55d1':'#f1bd1b';ctx.globalAlpha=.52;ctx.lineWidth=s.size;ctx.lineJoin='round';ctx.lineCap='round';s.points.forEach(([x,y],i)=>i?ctx.lineTo(x*w,y*h):ctx.moveTo(x*w,y*h));if(s.points.length===1)ctx.lineTo(s.points[0][0]*w+1,s.points[0][1]*h);ctx.stroke()}ctx.globalAlpha=1;}
function markActive(color){markerColor=markerColor===color?'':color;document.querySelectorAll('[data-color]').forEach(x=>x.classList.toggle('active',x.dataset.color===markerColor));$('doc-wrap').classList.toggle('is-marking',!!markerColor)}
function docPoint(e){const r=$('marker-canvas').getBoundingClientRect();return [Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))]}
$('marker-canvas').onpointerdown=e=>{if(!markerColor||!started||completed)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);dragPoint={color:markerColor,size:markerWidth,points:[docPoint(e)]};};
$('marker-canvas').onpointermove=e=>{if(!dragPoint)return;dragPoint.points.push(docPoint(e));const {w,h,ctx}=canvasSize();redrawMarkers();ctx.lineWidth=dragPoint.size;ctx.strokeStyle=dragPoint.color==='red'?'#db334b':dragPoint.color==='blue'?'#2b55d1':'#f1bd1b';ctx.globalAlpha=.52;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();dragPoint.points.forEach(([x,y],i)=>i?ctx.lineTo(x*w,y*h):ctx.moveTo(x*w,y*h));ctx.stroke();ctx.globalAlpha=1;};
$('marker-canvas').onpointerup=e=>{if(!dragPoint)return;const n=String(currentQ().number);marks[n]=marks[n]||[];marks[n].push(dragPoint);dragPoint=null;redrawMarkers();save()};
$('marker-canvas').onpointercancel=()=>{dragPoint=null;redrawMarkers()};
$('clear-markers').onclick=()=>{if(!exam)return;marks[String(currentQ().number)]=[];redrawMarkers();save()};$('marker-off').onclick=()=>markActive('');
document.querySelectorAll('[data-color]').forEach(b=>b.onclick=()=>markActive(b.dataset.color));$('stroke-size').onchange=e=>markerWidth=Number(e.target.value)||18;
$('zoom').oninput=e=>{zoom=Number(e.target.value);$('zoom-label').textContent=zoom+'%';$('question-document').style.fontSize=zoom/100*16+'px';redrawMarkers();save()};
new ResizeObserver(()=>{if(exam)redrawMarkers()}).observe($('question-pane'));
const divider=$('splitter');divider.onpointerdown=e=>{splitterDrag=true;divider.setPointerCapture(e.pointerId)};divider.onpointermove=e=>{if(!splitterDrag)return;const r=$('workspace').getBoundingClientRect(),p=100*(e.clientX-r.left)/r.width;$('question-pane').style.flexBasis=Math.max(35,Math.min(77,p))+'%';redrawMarkers()};divider.onpointerup=()=>splitterDrag=false;
function popQuestion(){if(!exam)return;const q=currentQ();const popup=window.open('','apb-review-'+q.number,'popup,width=1000,height=750,scrollbars=yes');if(!popup){alert('ポップアップがブロックされました。ブラウザのポップアップ設定をご確認ください。');return}popup.document.open();popup.document.write('<!doctype html><html lang="ja"><meta charset="utf-8"><title>問'+q.number+'（別画面）</title><style>body{font-family:Meiryo,sans-serif;max-width:900px;margin:24px auto;padding:16px;line-height:1.9}table{border-collapse:collapse;width:100%}td,th{border:1px solid #777;padding:9px}pre{white-space:pre-wrap;background:#eee;padding:12px}</style>'+renderBody(q)+'</html>');popup.document.close();}
/* メモ機能 */
function sanitizeMemo(html){const box=document.createElement('div');box.innerHTML=html;const walk=n=>{if(n.nodeType===Node.TEXT_NODE)return esc(n.textContent);if(n.nodeType!==Node.ELEMENT_NODE)return '';if(n.tagName==='BR')return '<br>';const children=Array.from(n.childNodes).map(walk).join('');if(n.tagName==='MARK'&&['red','blue','yellow'].includes(n.className))return '<mark class="'+n.className+'">'+children+'</mark>';if(n.tagName==='DIV'||n.tagName==='P')return '<div>'+children+'</div>';return children};return Array.from(box.childNodes).map(walk).join('')}
function memoSave(){const el=$('memo-text');notes=el.innerText.slice(0,10000);noteHtml=sanitizeMemo(el.innerHTML);$('memo-count').textContent=notes.length+' / 10,000 文字';save()}
function editMemo(type){const box=$('memo-text'),sel=window.getSelection();if(!sel||!sel.rangeCount||!box.contains(sel.anchorNode))return;let range=sel.getRangeAt(0);if(type==='copy'||type==='cut'){internalClipboard=sel.toString();if(type==='cut'&&!range.collapsed){range.deleteContents();memoSave()}return}if(type==='paste'){range.deleteContents();const node=document.createTextNode(internalClipboard);range.insertNode(node);range.setStartAfter(node);range.collapse(true);sel.removeAllRanges();sel.addRange(range);memoSave();}else if(['red','blue','yellow'].includes(type)&&!range.collapsed){try{const m=document.createElement('mark');m.className=type;m.appendChild(range.extractContents());range.insertNode(m);sel.removeAllRanges();memoSave()}catch(e){console.warn(e)}}else if(type==='clear'&&!range.collapsed){const content=range.extractContents(),frag=document.createDocumentFragment();frag.append(...content.childNodes);range.insertNode(frag);sel.removeAllRanges();memoSave()}}
$('memo-text').addEventListener('input',()=>{const el=$('memo-text');if(el.innerText.length>10000){el.innerText=el.innerText.slice(0,10000)}memoSave()});
$('memo-copy').onclick=()=>editMemo('copy');$('memo-cut').onclick=()=>editMemo('cut');$('memo-paste').onclick=()=>editMemo('paste');
document.querySelectorAll('[data-memo-color]').forEach(b=>b.onclick=()=>editMemo(b.dataset.memoColor));
$('memo-search-button').onclick=()=>{$('memo-find-wrap').classList.toggle('visible');$('memo-search-field').focus()};$('memo-find-action').onclick=()=>{const s=$('memo-search-field').value.trim(),n=s?(notes.split(s).length-1):0;$('memo-search-info').textContent=n+'件';if(s){const i=$('memo-text').innerText.indexOf(s);if(i>=0)$('memo-text').scrollTop=0}};
$('memo-alpha').onchange=e=>$('memo-window').style.opacity=e.target.checked?'.78':'1';
document.querySelectorAll('[data-ime]').forEach(b=>b.onclick=()=>{notesMode=b.dataset.ime;document.querySelectorAll('[data-ime]').forEach(e=>e.classList.toggle('active',e===b));$('memo-text').focus();save()});
function toggleFloat(id){if(completed)return;$(id).classList.toggle('visible');if(id==='memo-window'&&$(id).classList.contains('visible')){$('memo-text').innerHTML=noteHtml||esc(notes);$('memo-count').textContent=notes.length+' / 10,000 文字'}}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>{if(b.dataset.close==='memo-window')memoSave();$(b.dataset.close).classList.remove('visible')});
/* 電卓 */
let ca='0',cb=null,co=null,beginNumber=true;function calcShow(){$('calc-screen').textContent=ca.slice(0,18)}
function calcClick(s){if(/^(?:\d+|\.)$/.test(s)){if(s==='.'&&ca.includes('.'))return;ca=(beginNumber||ca==='0')?(s==='.'?'0.':s):ca+s;beginNumber=false}else if(s==='AC'){ca='0';cb=null;co=null;beginNumber=true}else if(s==='BS'){ca=ca.length>1?ca.slice(0,-1):'0'}else if(s==='±'){ca=String(-Number(ca))}else if(['÷','×','−','+'].includes(s)){cb=Number(ca);co=s;beginNumber=true}else if(s==='='){if(cb!=null&&co){const v=Number(ca);const calc={'+':cb+v,'−':cb-v,'×':cb*v,'÷':v?cb/v:NaN}[co];ca=Number.isFinite(calc)?String(Number(calc.toPrecision(12))):'Error';cb=null;co=null;beginNumber=true}}calcShow()}
const buttons=['±','AC','BS','÷','7','8','9','×','4','5','6','−','1','2','3','+','0','00','.','='];$('calc-buttons').innerHTML=buttons.map(x=>`<button data-calc="${x}">${x}</button>`).join('');$('calc-buttons').querySelectorAll('[data-calc]').forEach(b=>b.onclick=()=>calcClick(b.dataset.calc));document.querySelectorAll('[data-csize]').forEach(b=>b.onclick=()=>{$('calc-window').dataset.size=b.dataset.csize;document.querySelectorAll('[data-csize]').forEach(x=>x.classList.toggle('active',x===b))});
function draggable(el){let dragging=false,start=[0,0];const title=el.querySelector('.float-header');title.onpointerdown=e=>{if(e.target.closest('button,input,label'))return;dragging=true;start=[e.clientX-el.offsetLeft,e.clientY-el.offsetTop];title.setPointerCapture(e.pointerId)};title.onpointermove=e=>{if(!dragging)return;el.style.left=Math.max(0,e.clientX-start[0])+'px';el.style.top=Math.max(0,e.clientY-start[1])+'px';el.style.right='auto'};title.onpointerup=()=>dragging=false}
draggable($('memo-window'));draggable($('calc-window'));
/* 試験中のクリップボード・文字選択を抑止する（ブラウザ上のベストエフォート）。 */
document.addEventListener('keydown',e=>{if(!started||completed)return;const mod=e.ctrlKey||e.metaKey;if(mod&&['c','v','x','a'].includes(e.key.toLowerCase())){e.preventDefault();return}});
document.addEventListener('copy',e=>{if(started&&!completed)e.preventDefault()});document.addEventListener('cut',e=>{if(started&&!completed)e.preventDefault()});document.addEventListener('paste',e=>{if(started&&!completed)e.preventDefault()});document.addEventListener('contextmenu',e=>{if(started&&!completed)e.preventDefault()});document.addEventListener('selectstart',e=>{if(started&&!completed&&e.target.closest('#question-document'))e.preventDefault()});
// Persist the visible draft before browser navigation or tab suspension.
window.addEventListener('pagehide',()=>{if(started&&!completed){captureAnswerDrafts();save()}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&started&&!completed){captureAnswerDrafts();save()}});
/* ナビゲーション */
$('previous').onclick=previous;$('next').onclick=next;$('select-btn').onclick=()=>showSelection();$('status-btn').onclick=showStatus;$('review-all').onclick=()=>{if(completed)return;captureAnswerDrafts();const q=currentQ(),all=q.fields.every(f=>flags[fieldKey(q,f)]);for(const f of q.fields)flags[fieldKey(q,f)]=!all;refreshReviewControls(q);save()};$('finish-btn').onclick=()=>finish(false);
$('new-window').onclick=popQuestion;$('memo-btn').onclick=()=>toggleFloat('memo-window');$('calc-btn').onclick=()=>toggleFloat('calc-window');$('foot-calc').onclick=()=>toggleFloat('calc-window');$('invert').onclick=()=>{const on=document.body.classList.toggle('inverted');$('invert').setAttribute('aria-pressed',String(on))};
$('help-btn').onclick=()=>{openDialog(`<h2>科目B 操作説明（練習版）</h2><p>解答する大問は「問題選択」で${exam?.selectCount||5}問選び、必ず<strong>選択</strong>ボタンで確定してください。</p><p>左に問題文、右に解答欄が表示されます。各設問のチェック欄と、下部「後で見直す」は見直しフラグです。問題文へのマーカーは赤・青・黄で、解除できます。別画面表示は新しいウィンドウを開きます。</p><p>文字制限を超えて入力すると上限までに制限します。コピーと貼り付けは画面上のボタンのみです。試験中のトップページへの移動ボタンは表示しません。</p><p class="subtle">これは非公式の操作練習画面で、本番画面の完全な複製ではありません。実試験の未公開問題は使用しません。</p><div class="actions"><button class="btn" id="help-close">閉じる</button></div>`);$('help-close').onclick=closeDialog};
/* 起動時は設定画面に戻る。試験中の画面にトップへのリンクは作らない。 */
(async()=>{try{const r=await fetch('./sets/b-demo.json');if(!r.ok)throw Error('デモ問題の取得に失敗しました');registerDemo(await r.json());}catch(e){console.warn(e);registerDemo({id:'b-fallback',title:'操作確認（簡易）',questions:[{number:1,required:true,title:'情報セキュリティ',body:'画面操作の確認用問題です。',fields:[{id:'a',label:'設問1',prompt:'最も適切なものを選べ',type:'single',options:['ア','イ'],correct:['ア'],grading:'exact'}]}],selectCount:1})}try{const response=await fetch('./sets/b-index.json',{cache:'no-store'});if(response.ok){const items=await response.json();if(!Array.isArray(items))throw Error('公開問題一覧が配列ではありません');for(const v of items){if(typeof v.id!=='string'||typeof v.file!=='string'||!v.file.startsWith('sets/b-')||!v.file.endsWith('.json')||v.file.includes('..'))continue;sets.set(v.id,{id:v.id,title:v.title,year:v.year,season:v.season,selectCount:5,count:11,description:'IPA公開過去問。解答形式のない設問は汎用記述欄',file:v.file,metadataFile:safeMetadataFile(v.metadataFile),questions:[]})}}}catch(e){console.warn('科目B過去問の一覧を読み込めませんでした',e)}startApp()})();