import { personalActor, summaryRows } from './code-audit-model.mjs';
import { buildFRankings, makeFLineDraft } from './f-group-ranking-model.mjs';

const $ = id => document.getElementById(id);
const state = { key:'', identity:null, selected:new Set(), rows:[], active:null, request:null, version:0 };
const num = value => Number(value).toLocaleString('th-TH',{maximumFractionDigits:2});
function el(tag, value, className='') {
  const n=document.createElement(tag);
  if (value!==undefined) n.textContent=String(value);
  if (className) n.className=className;
  return n;
}
function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
function cancel(){if(state.request)state.request.abort();state.request=null;state.version+=1;}
function groupIds(){return [...state.selected].sort();}
function groupLines(){return [...new Set(state.identity.lineGroups.filter(g=>state.selected.has(g.summary_group_id)).map(g=>g.line_group_id))].sort();}
function sameStrings(left,right){return Array.isArray(left)&&left.slice().sort().join('|')===right.slice().sort().join('|');}
function buildTable(headers,rows){
  const table=el('table');const head=el('thead'),header=el('tr');
  for(const [label,number] of headers) header.append(el('th',label,number?'num':''));
  head.append(header);table.append(head);const body=el('tbody');
  for(const cells of rows){const tr=el('tr');for(const [value,isNumber] of cells)tr.append(el('td',value,isNumber?'num':''));body.append(tr);}
  table.append(body);return {table,body};
}
function renderGroups(){
  const root=$('groups');root.replaceChildren();
  for(const id of state.identity.summaryGroups){
    const label=el('label',undefined,'pill'),cb=el('input');cb.type='checkbox';cb.checked=state.selected.has(id);
    cb.addEventListener('change',()=>{if(cb.checked)state.selected.add(id);else state.selected.delete(id);void loadSummary();});
    const name=state.identity.summaryGroupNames?.[id];
    label.append(cb,document.createTextNode(name&&name!==id?`${name} (${id})`:id));root.append(label);
  }
}
function renderCoverage(data){
  const notes=[];
  if(!data.completeRoundScope)notes.push('ข้อมูลรอบล่าสุดไม่ครบทุกกลุ่มสรุปที่เลือก — ยอดอาจไม่ครบ');
  const dates=[...new Set(data.roundScope.map(r=>String(r.business_date||'')).filter(Boolean))];
  if(dates.length>1)notes.push(`กลุ่มที่เลือกมีวันที่รอบต่างกัน: ${dates.join(', ')}`);
  notes.push('แสดงเฉพาะรอบล่าสุดและกลุ่ม LINE ที่บัญชีมีสิทธิ์ เหมือน Code Audit');
  $('coverage').textContent=notes.join('\n');
}
function renderSummary(){
  const root=$('summaryTable');root.replaceChildren();
  const {table,body}=buildTable([['อันดับ'],['เลขชุด'],['จำนวนกลับ'],['รหัสจริง',true],['ยอดรวม',true],['รายละเอียด']],[]);
  state.rows.forEach((g,i)=>{
    const actualCount=g.parts.filter(r=>r.quantity>0).length;
    const tr=el('tr');tr.append(el('td',i+1),el('td',g.code),el('td',`${g.turns} กลับ`),el('td',`${actualCount}/${g.turns}`,'num'),el('td',num(g.total),'num'));
    const cell=el('td'),btn=el('button','ดูรหัส');btn.type='button';btn.addEventListener('click',()=>showDetails(g.code));
    cell.append(btn);tr.append(cell);body.append(tr);
  });
  if(!state.rows.length){const tr=el('tr'),td=el('td','ไม่มีรายการ F กลุ่ม 6 กลับ / 3 กลับ ในรอบที่เลือก');td.colSpan=6;tr.append(td);body.append(tr);}
  root.append(table);$('summaryMeta').textContent=`${num(state.rows.length)} ชุด · เฉพาะหมวด F`;
}
function makeDetailTable(g){
  const data=g.parts.map(r=>[[`F${r.code}`,false],[num(r.quantity),true]]);
  data.push([['รวมทั้งชุด',false],[num(g.total),true]]);
  return buildTable([['รหัสจริง'],['ยอดออเดอร์จริง',true]],data).table;
}
function showDetails(code){
  const g=state.rows.find(x=>x.code===code);if(!g)return;
  state.active=g;$('detailPanel').classList.remove('hidden');$('detailTitle').textContent=`ชุด ${g.code} · ${g.turns} กลับ · ยอดรวม ${num(g.total)}`;
  $('detailTable').replaceChildren(makeDetailTable(g));renderDraft();
  $('detailPanel').scrollIntoView({block:'start',behavior:'smooth'});
}
function renderDraft(){
  const g=state.active;if(!g)return;
  const level=Number($('roundingLevel').value),draft=makeFLineDraft(g,level);
  const min=Math.min(...g.parts.map(x=>x.quantity));
  $('draftLine').textContent=draft.text||'ระดับนี้มากกว่าค่าเฉลี่ย';
  $('copyDraft').disabled=!draft.text;
  $('draftInfo').textContent=`ค่าเฉลี่ย ${num(g.average)} · ยอดต่ำสุดรายรหัส ${num(min)} · ยอดร่างรวม ${num(draft.transferTotal)} · ส่วนต่างจากยอดรับ ${num(draft.difference)} · ไม่ใช่ยอดตัดที่ยืนยันแล้ว`;
}
async function loadSummary(){
  cancel();state.rows=[];state.active=null;$('summaryTable').replaceChildren();$('detailPanel').classList.add('hidden');
  if(!groupIds().length){status('กรุณาเลือกกลุ่มสรุปอย่างน้อยหนึ่งกลุ่ม',true);return;}
  const version=state.version,ctrl=new AbortController();state.request=ctrl;
  const q=new URLSearchParams();for(const id of groupIds())q.append('group',id);
  try {
    status('กำลังอ่านรายการล่าสุด...');
    const response=await fetch(`/api/code-audit-v02-summary?${q}`,{headers:{'x-staff-key':state.key},cache:'no-store',signal:ctrl.signal});
    const payload=await response.json();
    if(!response.ok||payload?.ok!==true)throw Error(payload?.error||`HTTP_${response.status}`);
    if(version!==state.version)return;
    if(!sameStrings(payload.scope?.summary_groups,groupIds())||!sameStrings(payload.scope?.line_groups,groupLines()))throw Error('AUTHORIZED_SCOPE_MISMATCH');
    const data=summaryRows(payload,groupIds());state.rows=buildFRankings(data.rows);renderCoverage(data);renderSummary();
    status('อ่านรายการล่าสุดสำเร็จ');
  }catch(error){if(version!==state.version||error.name==='AbortError')return;status(`อ่านข้อมูลไม่สำเร็จ: ${error.message}`,true);}
  finally{if(state.request===ctrl)state.request=null;}
}
$('loginForm').addEventListener('submit',async ev=>{
  ev.preventDefault();const key=$('accessKey').value.trim();if(!key)return;cancel();status('กำลังตรวจสิทธิ์...');
  try {
    const response=await fetch('/api/staff-me',{headers:{'x-staff-key':key,'x-code-audit-group-names':'1'},cache:'no-store'});
    const body=await response.json();if(!response.ok)throw Error('UNAUTHORIZED');
    const actor=personalActor(body);
    if(!['ADMIN','SUPERVISOR'].includes(actor.actor.role))throw Error('FORBIDDEN');
    if(!actor.summaryGroups.length)throw Error('NO_ASSIGNED_LINE_GROUP');
    const labels=body?.summary_group_names;
    actor.summaryGroupNames=Object.fromEntries(actor.summaryGroups.filter(id=>labels&&typeof labels==='object'&&!Array.isArray(labels)&&typeof labels[id]==='string').map(id=>[id,labels[id].trim().slice(0,120)]));
    state.key=key;state.identity=actor;state.selected=new Set(actor.summaryGroups);
    sessionStorage.setItem('lineOrderAccessKey',key);
    $('accessKey').value='';$('loginPanel').classList.add('hidden');$('workspace').classList.remove('hidden');renderGroups();await loadSummary();
  }catch(error){status(`เข้าสู่ระบบไม่ได้: ${error.message}`,true);}
});
$('refresh').addEventListener('click',()=>void loadSummary());
$('closeDetails').addEventListener('click',()=>{$('detailPanel').classList.add('hidden');state.active=null;});
$('roundingLevel').addEventListener('change',renderDraft);
$('copyDraft').addEventListener('click',async()=>{
  if(!state.active)return;
  const draft=makeFLineDraft(state.active,Number($('roundingLevel').value));if(!draft.text)return;
  if(!window.confirm('คัดลอกข้อความแบบร่าง? ข้อมูลนี้ยังไม่ผ่านการยืนยันตัดยอดและไม่บันทึกการโอน'))return;
  try {await navigator.clipboard.writeText(draft.text);status('คัดลอกแบบร่างแล้ว — ยังไม่ได้ตัดยอด');}
  catch{status('คัดลอกไม่สำเร็จ',true);}
});

const saved=sessionStorage.getItem('lineOrderAccessKey');
if(saved){$('accessKey').value=saved;$('loginForm').requestSubmit();}
