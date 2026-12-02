import { locale as uiLocale } from './i18n.js';
import { t as uiText } from './i18n.js';
import { quotaUsageView } from './turn-quotas.js';
import {elicitationForm} from './elicitation.js';
export function rerouteLabel(route) {
  const label = uiText`Modelo encaminhado: ${route.from} → ${route.to}`;
  return route.reason ? label + ' · ' + route.reason : label;
}

export function diagnosticsView(diagnostics = []) {
  const section=document.createElement('section');section.className='native-diagnostics';
  section.setAttribute('role','status');section.setAttribute('aria-label',uiText('Diagnóstico do cliente'));
  for(const diagnostic of diagnostics){
    const row=document.createElement('div');row.className='native-diagnostic';row.dataset.code=diagnostic.code;
    const label=document.createElement('strong');label.textContent=diagnostic.label;
    const message=document.createElement('p');message.textContent=diagnostic.message;row.append(label,message);
    if(diagnostic.detail){const details=document.createElement('details'),summary=document.createElement('summary'),text=document.createElement('pre');summary.textContent=uiText('Detalhes comunicados pelo cliente');text.textContent=diagnostic.detail;details.append(summary,text);row.append(details);}
    section.append(row);
  }
  return section;
}

const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
const names={codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',opencode:uiText('OpenCode · gratuitos'),cursor:'Cursor'};
const statuses={queued:uiText('Em fila'),starting:uiText('A preparar'),running:uiText('A responder'),stopping:uiText('A parar'),completed:uiText('Concluído'),failed:uiText('Falhou'),uncertain:uiText('Resultado incerto'),interrupted:uiText('Interrompido')};
const effortLabels={none:uiText('Sem raciocínio'),minimal:uiText('Mínimo'),low:uiText('Leve'),medium:uiText('Médio'),high:uiText('Alto'),xhigh:uiText('Muito alto'),max:uiText('Máximo'),ultra:'Ultra'};
const active=j=>['queued','starting','running','stopping'].includes(j.status);
const reviewModes={comment:uiText('Comentar resposta'),plan:uiText('Criticar plano'),implementation:uiText('Rever implementação')};
const cycleStates={'waiting-main':uiText('Resposta inicial em curso'),preparing:uiText('Resposta inicial pronta · a consultar revisores'),reviewing:uiText('Revisores a analisar'),delivering:uiText('Pareceres prontos · a enviar ao principal'),assessing:uiText('Principal a preparar resposta final'),completed:uiText('Revisão concluída'),skipped:uiText('Revisão dispensada'),failed:uiText('Revisão falhou'),suspended:uiText('Revisão suspensa'),cancelled:uiText('Revisão parada'),'needs-decision':uiText('Decisão de envio pendente')};
const shortNames={codex:'Codex',claude:'Claude',antigravity:'Antigravity',opencode:'OpenCode',cursor:'Cursor'};
const REVIEW_VIEW_KEY='hydraq.review.view',REVIEW_VIEWS=['panels','list','collapsed'];
const glyphPaths={
 opinion:['M3.5 6A2.5 2.5 0 0 1 6 3.5h7A2.5 2.5 0 0 1 15.5 6v4a2.5 2.5 0 0 1-2.5 2.5H8.5L5 15.5v-3.1A2.5 2.5 0 0 1 3.5 10z','M18.5 8.5h.5a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2v3l-3.5-3H12a2 2 0 0 1-2-2v-.5'],
 alternative:['M12 21v-7','M12 14 6.5 7.5','M12 14l5.5-6.5','M6 11.5V7h4.5','M18 11.5V7h-4.5'],
 close:['M6 6l12 12','M18 6 6 18'],
 expand:['M14 4h6v6','M10 20H4v-6','M20 4l-6.5 6.5','M4 20l6.5-6.5'],
 shrink:['M4 14h6v6','M20 10h-6V4','M10 14l-6.5 6.5','M14 10l6.5-6.5'],
 copy:['M9 9h10.5v11.5H9z','M15 9V4.5H4.5V15H9'],
 panels:['M3.5 4.5h7.5v7h-7.5z','M13 4.5h7.5v7H13z','M3.5 13.5h17v6h-17z'],
 list:['M4 6h16','M4 12h16','M4 18h11'],
 fold:['M4 8h16','M4 16h16','M9.5 12h5'],
 check:['M5.5 12.5l4 4L18.5 7.5'],
 cross:['M7.5 7.5l9 9','M16.5 7.5l-9 9'],
 alert:['M12 7v6.5','M12 17h.01'],
 dash:['M7.5 12h9'],
 stop:['M8 8h8v8H8z'],
 down:['M12 5v13','M6.5 12.5 12 18l5.5-5.5'],
};
// Inline SVG built through the DOM, so the CSP needs no exceptions.
export const glyph=(name,cls='opinion-glyph')=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',class:cls}))svg.setAttribute(k,v);for(const d of glyphPaths[name]){const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',d);svg.append(path);}return svg;};
// The live cursor ends the last line of prose, never inside a code block.
export const streamingTarget=container=>{let last=container.lastElementChild;if(/^(UL|OL)$/.test(last?.tagName))last=last.lastElementChild;return last&&/^(P|LI|H[1-6]|BLOCKQUOTE)$/.test(last.tagName)?last:container;};
export const opinionMessageKey=(message,index)=>message.id||`${message.requestId||message.turnId||'legacy'}:${message.role}:${index}`;
// Presentation only: keep independent alternatives after the original reply.
export function opinionResultAnchors(timeline){
 const requests=new Map(),turns=new Map(),fallback=[];let last=-1;
 const id=(owner,value)=>JSON.stringify([owner.id,value]);
 for(let i=timeline.length-1;i>=0;i--){const {owner,message:m}=timeline[i];if(m.internal)continue;
  if(m.role==='assistant'){
   if(m.requestId&&!requests.has(id(owner,m.requestId)))requests.set(id(owner,m.requestId),i);
   if(m.turnId&&!turns.has(id(owner,m.turnId)))turns.set(id(owner,m.turnId),i);
   if(last<0)last=i;
  }else if(m.role==='user'){fallback[i]=last<0?i:last;if(m.kind!=='steer')last=-1;}
 }
 return timeline.map(({owner,message:m},i)=>{if(m.role!=='user'||m.internal)return i;const match=(m.requestId?requests.get(id(owner,m.requestId)):undefined)??(m.turnId?turns.get(id(owner,m.turnId)):undefined);return match>i?match:(fallback[i]??i);});
}
// A projection of public review records only; native histories and delivery stay untouched.
export function opinionTranscriptGroups(timeline, state = {}) {
 state ||= {};
 const groups = new Map(), batches = state.batches || [], cycles = state.automatic?.cycles || [], merges = state.merges || [];
 const eligible = cycle => cycle && automaticReturnMode(cycle.config)!=='manual' && cycle.status!=='skipped';
 const sameTurn = (a,b) => a.requestId && b.requestId ? a.requestId === b.requestId : Boolean(a.turnId && a.turnId === b.turnId);
 const add = (ownerId, source, batch, cycle) => {
  const at = timeline.findIndex(({owner,message},i) => owner.id === ownerId && message.role === 'assistant' && !message.internal && (source ? opinionMessageKey(message,owner.messages?.indexOf(message) ?? i) === source : message.requestId === cycle.requestId));
  const anchor = at >= 0 ? at : cycle?.status==='waiting-main' ? timeline.findIndex(({owner,message})=>owner.id===ownerId&&message.role==='user'&&!message.internal&&message.requestId===cycle.requestId) : -1;
  if (anchor < 0) return;
  const original = at<0?[]:timeline.map(({owner,message},i) => owner.id === ownerId && message.role === 'assistant' && !message.internal && (i === at || sameTurn(message,timeline[at].message)) ? i : -1).filter(i=>i>=0);
  const id = JSON.stringify([ownerId,timeline[anchor].message.requestId || timeline[anchor].message.turnId || source || anchor]);
  if (!groups.has(id)) groups.set(id,{id,ownerId,anchor,original,batchIds:[],cycleIds:[],deliveries:[],finals:[],questions:[]});
  const group=groups.get(id);
  if(batch&&!group.batchIds.includes(batch.id))group.batchIds.push(batch.id);
  if(cycle&&!group.cycleIds.includes(cycle.id))group.cycleIds.push(cycle.id);
 };
 for(const batch of batches){const cycle=cycles.find(c=>c.id===batch.automaticCycleId);if(!eligible(cycle))continue;const source=timeline.find(({owner,message},i)=>owner.id===batch.conversationId&&opinionMessageKey(message,owner.messages?.indexOf(message)??i)===batch.sourceKey);if(source?.message.role==='assistant')add(batch.conversationId,batch.sourceKey,batch,cycle);}
 for(const cycle of cycles)if(cycle.requestId&&eligible(cycle))add(cycle.conversationId,null,null,cycle);
 for(const group of groups.values()){
  const ownBatches=batches.filter(b=>group.batchIds.includes(b.id)), ownCycles=cycles.filter(c=>group.cycleIds.includes(c.id));
  const jobIds=new Set(ownBatches.flatMap(b=>b.jobs.map(j=>j.id)));
  const returns=new Set([...ownCycles.map(c=>c.returnRequestId),...merges.filter(m=>m.conversationId===group.ownerId&&m.jobIds?.some(id=>jobIds.has(id))).map(m=>m.requestId)].filter(Boolean));
  timeline.forEach(({owner,message},i)=>{if(owner.id!==group.ownerId||message.internal)return;if(message.role==='user'&&sameTurn(message,timeline[group.anchor].message))group.questions.push(i);if(returns.has(message.requestId)){if(message.role==='user')group.deliveries.push(i);else if(message.role==='assistant')group.finals.push(i);}});
 }
 return [...groups.values()].sort((a,b)=>a.anchor-b.anchor);
}
export const automaticParticipants = config => config?.participants || (config?.participant ? [config.participant] : []);
export const automaticReturnMode = config => config?.returnMode ?? (config?.returnToPrincipal === false ? 'manual' : 'always');
export function reviewProgress(cycle, jobs = []) {
 const done=jobs.filter(j=>j.status==='completed'&&j.text?.trim()).length;
 const failed=jobs.filter(j=>['failed','uncertain','interrupted'].includes(j.status)).length;
 const pending=jobs.filter(j=>j.approvals?.length).length;
 const count=jobs.length?uiText`${done}/${jobs.length} pareceres prontos${failed?uiText` · ${failed} sem parecer`:''}`:'';
 const phase=cycle?.status==='waiting-main'?uiText('Resposta inicial a ser escrita'):cycle?.status==='preparing'?uiText('Resposta inicial pronta · a consultar revisores'):cycle?.status==='reviewing'?(pending?uiText('Aguarda a tua decisão'):uiText('Revisores a analisar')):cycleStates[cycle?.status]||uiText('Consulta concluída');
 return [phase,count].filter(Boolean).join(' · ');
}
const pendingCycle=status=>['waiting-main','preparing','reviewing','delivering','assessing'].includes(status);
/** Four fixed stages shown under the review panels: initial answer, reviewers, delivery, final answer. */
export function reviewSteps(cycle, jobs = [], context = {}) {
 const status=cycle?.status,final=context.final||{},total=jobs.length||automaticParticipants(cycle?.config).length;
 const ready=jobs.filter(j=>j.status==='completed'&&j.text?.trim()).length,missing=jobs.filter(j=>['failed','uncertain','interrupted'].includes(j.status)).length,deciding=jobs.some(j=>j.approvals?.length);
 const sent=cycle?.selectedJobIds?.length??ready,separate=cycle?.selectedJobIds?Math.max(0,total-sent):0;
 const count=total?`${ready}/${total} ${total===1?uiText('parecer'):uiText('pareceres')}`:'';
 const steps=[
  {key:'initial',label:uiText('Resposta inicial'),state:'done',detail:uiText('Pronta')},
  {key:'review',label:total>1?uiText('Revisores'):uiText('Revisor'),state:'done',detail:count+(missing?uiText` · ${missing} sem parecer`:'')},
  {key:'delivery',label:uiText('Envio ao principal'),state:'done',detail:`${sent} ${sent===1?uiText('enviado'):uiText('enviados')}${separate?` · ${separate} ${separate===1?uiText('separado'):uiText('separados')}`:''}`},
  {key:'final',label:uiText('Resposta final'),state:'done',detail:uiText('Pronta')},
 ];
 const set=(i,state,detail)=>{steps[i]={...steps[i],state,...(detail===undefined?{}:{detail})};};
 const from=i=>{for(let k=i;k<steps.length;k++)set(k,'pending','');};
 const stopAt=()=>context.initial&&!['starting','running','waiting'].includes(context.initial)?(!jobs.length||ready<total?1:final.exists?3:2):0;
 switch(status){
  case 'waiting-main':set(0,'active',uiText('A escrever'));from(1);if(total)set(1,'pending',uiText`${total} à espera`);break;
  case 'preparing':set(1,'active',uiText('A consultar'));from(2);break;
  case 'reviewing':set(1,deciding?'warn':'active',deciding?uiText('Aguarda a tua decisão'):count);from(2);break;
  case 'delivering':set(2,'active',uiText`A enviar ${sent}`);from(3);break;
  case 'assessing':set(3,'active',final.streaming?uiText('A escrever'):uiText('A preparar'));break;
  case 'completed':if(!final.exists){set(2,'skipped',uiText('Nenhum recomendado'));set(3,'done',uiText('Mantida a inicial'));}else if(!final.confirmed)set(3,'warn',uiText('Parcial'));break;
  case 'needs-decision':set(2,'warn',uiText('Decisão pendente'));from(3);break;
  case 'suspended':set(3,'warn',uiText('Suspensa · nada reenviado'));break;
  case 'failed':
   if(!jobs.length&&context.initial&&context.initial!=='completed'){set(0,'failed',uiText('Sem resposta'));from(1);}
   else if(final.exists)set(3,'failed',uiText('Sem confirmação'));
   else if(cycle?.selectedJobIds?.length&&ready===total){set(2,'failed',uiText('Envio falhou'));from(3);}
   else{set(1,'failed',jobs.length?(missing?uiText`${missing} sem parecer`:uiText('Falhou')):uiText('Não iniciada'));from(2);}
   break;
  case 'cancelled':{const at=stopAt();from(at);set(at,'stopped',uiText('Parada'));break;}
 }
 if(steps[1].state==='done'&&missing)steps[1]={...steps[1],state:'warn'};
 return steps;
}
export function opinionContextLabel(job, delivery) {
 if (delivery.state !== 'separate') return delivery.label;
 const recommendation = job.recommendation;
 if (recommendation?.status === 'pending') return uiText('Separado · decisão de envio pendente');
 if (recommendation?.status === 'decided') return recommendation.sendToPrincipal ? uiText('Separado · revisor recomenda enviar') : uiText('Separado · revisor não recomendou enviar');
 return delivery.label;
}
export function opinionDelivery(jobId, merges = []) {
 const deliveries = merges.filter(merge => merge.jobIds?.includes(jobId));
 if (deliveries.some(merge => merge.status === 'submitted')) return {state:'submitted', label:uiText('Enviado ao principal')};
 if (deliveries.some(merge => merge.status === 'uncertain')) return {state:'uncertain', label:uiText('Entrega incerta · não reenviado')};
 if (deliveries.some(merge => merge.status === 'sending')) return {state:'sending', label:uiText('A enviar ao principal')};
 if (deliveries.some(merge => merge.status === 'failed')) return {state:'separate', label:uiText('Envio falhou · separado do contexto principal')};
 return {state:'separate', label:uiText('Separado · ainda não enviado ao principal')};
}
let sequence=0;

/** Panels with their own scroll and expansion memory, so a rebuilt transcript keeps the reader's place. Shared with dual.js. */
export class PanelKit{
 constructor({toast}){this.toast=toast;this.scroll=new Map();this.focus=new Map();}
 button(text,fn,cls='secondary-button'){const b=node('button',cls,text);b.type='button';b.addEventListener('click',fn);return b;}
 /** A fixed-size column: header, decisions, scrolling text that follows new output, and a footer. */
 panel({key,client,title,role}){
  const panel=node('article','review-panel'),head=node('header','review-panel-head'),avatar=node('span','review-panel-avatar',({codex:'C',claude:'C',antigravity:'A',cursor:'G',opencode:'O'})[client]||'·'),titles=node('div','review-panel-titles'),name=node('strong','review-panel-title',title),meta=node('span','review-panel-meta'),status=node('span','review-panel-status'),tools=node('span','review-panel-tools');
  panel.dataset.role=role;panel.dataset.panelKey=key;if(client)panel.dataset.client=client;avatar.setAttribute('aria-hidden','true');
  const viewport=node('div','review-panel-viewport'),body=node('div','review-panel-body'),alert=node('div','review-panel-alert'),foot=node('footer','review-panel-foot');
  body.id='review-panel-'+(++sequence);body.tabIndex=0;body.setAttribute('role','region');body.dataset.panelKey=key;alert.hidden=true;foot.hidden=true;
  const view={panel,avatar,name,meta,status,tools,alert,body,foot,key,text:''};
  const jump=this.button('',()=>{this.scroll.set(key,{top:0,follow:true});this.restore(body);},'review-panel-jump');jump.append(glyph('down','review-icon'),node('span','',uiText('Mais recente')));jump.dataset.tip=uiText('Voltar a acompanhar o texto mais recente');
  view.copy=this.button('',async()=>{try{await navigator.clipboard.writeText(view.text);view.copy.dataset.copied='true';view.copy.dataset.tip=uiText('Copiado');setTimeout(()=>{delete view.copy.dataset.copied;view.copy.dataset.tip=uiText('Copiar o texto deste painel');},1600);}catch{this.toast(uiText('Não foi possível copiar o texto.'));}},'review-panel-tool');
  view.copy.append(glyph('copy','review-icon'));view.copy.setAttribute('aria-label',uiText('Copiar texto · ')+title);view.copy.dataset.tip=uiText('Copiar o texto deste painel');view.copy.hidden=true;
  view.expand=this.button('',()=>this.toggleFocus(panel),'review-panel-tool review-panel-expand');view.expand.setAttribute('aria-controls',body.id);
  tools.append(view.copy,view.expand);titles.append(name,meta);head.append(avatar,titles,status,tools);viewport.append(body,jump);panel.append(head,alert,viewport,foot);
  body.addEventListener('scroll',()=>{const follow=body.scrollHeight-body.scrollTop-body.clientHeight<28;this.scroll.set(key,{top:body.scrollTop,follow});panel.toggleAttribute('data-behind',panel.dataset.live==='true'&&!follow);},{passive:true});
  panel.view=view;return view;
 }
 /** Live panels follow new text until the reader scrolls up; finished panels open at the top. */
 restore(body){
  const panel=body.closest('.review-panel');if(!panel)return;
  const record=this.scroll.get(body.dataset.panelKey),live=panel.dataset.live==='true',follow=record?record.follow:live;
  if(follow)body.scrollTop=body.scrollHeight;else if(record)body.scrollTop=record.top;
  panel.toggleAttribute('data-behind',live&&!follow&&body.scrollHeight>body.clientHeight+28);
 }
 status(view,label,tone){view.status.textContent=label;view.status.title=label;view.status.dataset.tone=tone;}
 placeholder(text){return node('p','review-panel-empty',text);}
 activity(label,status){const line=node('span','review-panel-activity');line.append(node('i','review-activity-dot'),node('span','',label));line.title=label+(status?' · '+status:'');return line;}
 // A stage marks itself with data-panel-stage and names its grid, id and default expanded panel.
 focusKey(stage){const id=stage.panelStageId;return this.focus.has(id)?this.focus.get(id):stage.defaultFocus;}
 toggleFocus(panel){const stage=panel.closest('[data-panel-stage]');if(!stage)return;const key=panel.dataset.panelKey;this.focus.set(stage.panelStageId,this.focusKey(stage)===key?null:key);this.applyFocus(stage);panel.scrollIntoView({block:'nearest'});panel.view.expand.focus({preventScroll:true});}
 applyFocus(stage){
  const key=this.focusKey(stage),panels=[...stage.grid.children],focused=panels.some(p=>p.dataset.panelKey===key);
  stage.grid.dataset.focus=String(focused);stage.grid.style.setProperty('--rest-span',String(12/Math.max(1,Math.min(4,panels.length-1))));
  for(const panel of panels){const on=focused&&panel.dataset.panelKey===key,button=panel.view.expand;panel.toggleAttribute('data-expanded',on);button.replaceChildren(glyph(on?'shrink':'expand','review-icon'));button.setAttribute('aria-expanded',String(on));button.setAttribute('aria-label',(on?uiText('Repor tamanho · '):uiText('Expandir · '))+panel.view.name.textContent);button.dataset.tip=on?uiText('Repor o tamanho fixo'):uiText('Expandir este painel em largura total');this.restore(panel.view.body);}
 }
}
export class OpinionUI{
 constructor({getState,api,getTarget,getSettings,getKey,refresh,toast,markdown}){Object.assign(this,{getState,api,getTarget,getSettings,getKey,refresh,toast,markdown});this.refreshState=refresh;delete this.refresh;this.selected=new Set();this.deliveryFilters=new Map();this.slots=new Set();this.submissions=new Map();this.quickDrafts=new Map();this.automaticDrafts=new Map();this.archived=new Map();this.archiveRevision=0;this.sequence=0;this.dialog=node('dialog','opinion-dialog');this.dialog.setAttribute('aria-label',uiText('Consultar outros modelos'));document.body.append(this.dialog);
  this.folds=new Map();this.reviewGroups=new Set();this.seenApprovals=new Set();
  this.panels=new PanelKit({toast:message=>this.toast(message)});this.staged={batches:new Set(),cycles:new Set()};
  try{this.reviewView=REVIEW_VIEWS.includes(localStorage.getItem(REVIEW_VIEW_KEY))?localStorage.getItem(REVIEW_VIEW_KEY):'panels';}catch{this.reviewView='panels';}
  this.quick=node('section','opinion-quick');this.quick.id='opinion-quick';this.quick.hidden=true;this.quick.setAttribute('role','dialog');this.quick.setAttribute('aria-modal','false');this.quick.setAttribute('aria-label',uiText('Escolha rápida de modelos'));document.body.append(this.quick);
  this.quick.addEventListener('pointerenter',()=>clearTimeout(this.hoverClose));this.quick.addEventListener('pointerleave',()=>this.scheduleClose());
  document.getElementById('review-toggle')?.addEventListener('click',()=>this.configureAutomatic());
  document.addEventListener('pointerdown',event=>{if(!this.quick.hidden&&!this.quick.contains(event.target)&&!this.quickAnchor?.contains(event.target))this.closeQuick();});
  document.addEventListener('focusin',event=>{if(!this.quick.hidden&&!this.quick.contains(event.target)&&!this.quickAnchor?.contains(event.target))this.closeQuick();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!this.quick.hidden){event.preventDefault();event.stopPropagation();this.closeQuick(true);}});
  window.addEventListener('resize',()=>this.positionQuick());document.addEventListener('scroll',event=>{if(!this.quick.contains(event.target))this.positionQuick();},true);
  this.quickObserver=new ResizeObserver(()=>this.positionQuick());this.quickObserver.observe(this.quick);
 }
 button(text,fn,cls='secondary-button'){const b=node('button',cls,text);b.type='button';b.addEventListener('click',fn);return b;}
 fold(id,cls,label,open=false){const details=node('details',cls),summary=node('summary','',label);details.dataset.foldId=id;details.open=this.folds.get(id)??open;let previous=details.open;details.append(summary);details.addEventListener('toggle',()=>{if(details.open===previous)return;previous=details.open;if(details.isConnected)this.folds.set(id,details.open);});return details;}
 openAncestors(element){for(let parent=element;parent;parent=parent.parentElement)if(parent.tagName==='DETAILS'){parent.open=true;if(parent.dataset.foldId)this.folds.set(parent.dataset.foldId,true);}}
 foldMessage(article,owner,message){
  const header=article.querySelector(':scope > .message-header');if(!header)return;
  const key='message:'+owner.id+':'+opinionMessageKey(message,owner.messages.indexOf(message)),body=node('div','message-body');
  body.id='message-body-'+(++this.sequence);while(header.nextSibling)body.append(header.nextSibling);article.append(body);
  const button=this.button('',()=>{this.folds.set(key,body.hidden);sync();},'message-fold-toggle');
  const sync=()=>{body.hidden=!(this.folds.get(key)??true);article.classList.toggle('message-folded',body.hidden);button.textContent=body.hidden?uiText('Expandir'):uiText('Recolher');button.setAttribute('aria-expanded',String(!body.hidden));button.dataset.tip=body.hidden?uiText('Mostrar esta mensagem completa'):uiText('Recolher o texto desta mensagem');};
  button.setAttribute('aria-controls',body.id);header.append(button);sync();
 }
 submission(message,owner){if(message.role!=='user')return null;const state=this.viewState();return state?.merges.find(m=>m.requestId===message.requestId&&m.conversationId===owner.id)||state?.automatic?.cycles.find(c=>c.returnRequestId===message.requestId&&c.conversationId===owner.id);}
 organizeTranscript(view,timeline){
  for(const slot of this.slots)if(!slot.isConnected)this.slots.delete(slot);
  for(const stage of this.reviewGroups)if(!stage.isConnected)this.reviewGroups.delete(stage);
  const state=this.viewState(),articles=new Map([...view.querySelectorAll(':scope > [data-timeline-index]')].map(e=>[Number(e.dataset.timelineIndex),e]));
  const groups=opinionTranscriptGroups(timeline,state).filter(group=>articles.has(group.anchor));
  // Automatic review records live in their stage; slots keep only manual opinions on the same messages.
  this.staged={batches:new Set(groups.flatMap(g=>g.batchIds)),cycles:new Set(groups.flatMap(g=>g.cycleIds))};
  for(const slot of this.slots){slot.signature='';this.renderSlot(slot);}
  for(const group of groups)this.buildStage(group,timeline,articles,state);
 }
 buildStage(group,timeline,articles,state){
  const first=articles.get(group.anchor),source=timeline[group.anchor],owner=source.owner;
  const cycle=(state?.automatic?.cycles||[]).filter(c=>group.cycleIds.includes(c.id)).at(-1);
  const turn=owner.turns?.find(t=>t.requestId===(cycle?.requestId||source.message.requestId)||t.id===source.message.turnId);
  const finalAt=group.finals.at(-1),finalEntry=finalAt===undefined?null:timeline[finalAt],finalTurn=finalEntry?.owner.turns?.find(t=>t.requestId===finalEntry.message.requestId||t.id===finalEntry.message.turnId);
  const writing=cycle?.status==='waiting-main'||['starting','running','waiting'].includes(turn?.status);
  const stage=node('section','review-stage');stage.dataset.reviewGroup=group.id;stage.dataset.client=owner.provider;stage.reviewGroup=group;stage.dataset.panelStage='review';stage.panelStageId=group.id;stage.setAttribute('aria-label',uiText('Resposta inicial e revisão'));
  stage.context={initial:turn?.status||null,final:{exists:Boolean(finalEntry),confirmed:finalTurn?.status==='completed',streaming:Boolean(finalEntry?.message.streaming)||['starting','running','waiting'].includes(finalTurn?.status)}};
  // Once the cycle ends without a final answer, the initial answer is the answer: show it whole.
  stage.defaultFocus=cycle&&!pendingCycle(cycle.status)&&!finalEntry?group.id+':initial':null;
  const head=node('header','review-stage-head'),heading=node('div','review-stage-heading'),tools=node('div','review-stage-tools');
  stage.stateText=node('span','review-stage-state');stage.stateText.setAttribute('role','status');
  heading.append(node('strong','review-stage-title',uiText('Resposta inicial e revisão')),stage.stateText);
  stage.stopButton=this.button('',async()=>{if(!stage.cycle)return;stage.stopButton.disabled=true;try{await this.api('/api/automatic-reviews/'+stage.cycle.id+'/cancel',{});await this.refreshState();}catch(e){this.toast(e.message);}finally{stage.stopButton.disabled=false;}},'review-stage-stop');
  stage.stopButton.append(glyph('stop','review-icon'),node('span','',uiText('Parar revisão')));stage.stopButton.dataset.tip=uiText('Parar a revisão automática. A resposta inicial e os pareceres já recebidos ficam guardados.');
  tools.append(this.viewSwitch(),stage.stopButton);head.append(heading,tools);
  stage.grid=node('div','review-grid');stage.reviewers=[];
  const initial=this.panel({key:group.id+':initial',client:owner.provider,title:uiText('Resposta inicial'),role:'initial'});stage.initial=initial;stage.grid.append(initial.panel);
  stage.steps=node('ol','review-steps');stage.steps.setAttribute('aria-label',uiText('Etapas da revisão'));
  stage.note=node('p','review-stage-note');stage.note.hidden=true;
  stage.actions=node('div','review-stage-actions');stage.actions.hidden=true;
  const extra=node('div','review-stage-extra');
  stage.append(head,stage.grid,stage.steps,stage.note,stage.actions,extra);
  group.original.length?first.before(stage):first.after(stage);
  const last=group.original.length?timeline[group.original.at(-1)].message:null,model=last?.model||turn?.model||cycle?.settings?.model,effort=last?.effort||turn?.effort||cycle?.settings?.effort;
  initial.meta.textContent=[names[owner.provider],this.modelName(owner.provider,model),effortLabels[effort]||effort].filter(Boolean).join(' · ');
  initial.panel.dataset.live=String(writing);initial.panel.dataset.status=writing?'running':turn?.status||'completed';
  this.statusPill(initial,writing?(turn?.status==='waiting'?uiText('Aguarda decisão'):uiText('A responder')):({failed:uiText('Falhou'),interrupted:uiText('Interrompida'),uncertain:uiText('Resultado incerto')})[turn?.status]||uiText('Pronta'),writing?(turn?.status==='waiting'?'warn':'active'):['failed','interrupted','uncertain'].includes(turn?.status)?'failed':'done');
  const items=owner.items?.filter(i=>i.turnId===turn?.id).slice(-8)||[];
  if(items.length){
   const activity=this.fold('initial-activity:'+group.id,'review-activity',uiText`Raciocínio e atividade · ${items.length} ${items.length===1?uiText('passo'):uiText('passos')}`,!group.original.length);
   for(const item of items){activity.append(node('p','opinion-caption',`${item.type==='reasoning'?uiText('A analisar o pedido'):item.command||item.title||item.tool||item.type} · ${item.status||''}`));if(item.type==='reasoning'&&item.summary?.length)activity.append(node('p','opinion-caption',Array.isArray(item.summary)?item.summary.join('\n'):String(item.summary)));}
   initial.body.append(activity);
  }
  for(const at of group.original){
   const article=articles.get(at);if(!article)continue;const message=timeline[at].message;
   if(group.original.length>1)article.prepend(node('p','review-message-phase',message.phase==='final_answer'||!writing&&at===group.original.at(-1)?uiText('Resposta'):uiText('Progresso')));
   const folded=article.querySelector(':scope > .message-body');if(folded)folded.hidden=false;article.classList.remove('message-folded');
   initial.body.append(article);
  }
  if(!group.original.length)initial.body.append(this.placeholder(writing?uiText('A preparar a resposta inicial…'):uiText('Sem resposta inicial visível.')));
  const latest=items.at(-1);if(writing&&latest){initial.foot.append(this.activityLine(latest.type==='reasoning'?uiText('A analisar o pedido'):latest.command||latest.title||latest.tool||latest.type,latest.status));initial.foot.hidden=false;}
  initial.text=last?.text||'';initial.copy.hidden=!initial.text;initial.body.setAttribute('aria-label',uiText('Resposta inicial de ')+names[owner.provider]);
  const sourceIndices=new Set([...group.original,...group.questions]);
  for(const slot of this.slots)if(slot.isConnected&&sourceIndices.has(Number(slot.dataset.sourceIndex)))extra.append(slot);
  for(const at of group.deliveries){const article=articles.get(at);if(article)extra.append(article);}
  const sentIds=new Set((state?.merges||[]).filter(m=>group.deliveries.some(i=>timeline[i].message.requestId===m.requestId)).flatMap(m=>m.jobIds||[]));
  const reviewers=(state?.batches||[]).filter(b=>group.batchIds.includes(b.id)).flatMap(b=>b.jobs).filter(j=>sentIds.has(j.id));
  if(group.finals.length>1){const assessment=this.fold('assessment:'+group.id,'review-original',uiText('Etapas da avaliação do principal'));for(const at of group.finals.slice(0,-1)){const article=articles.get(at);if(article)assessment.append(article);}extra.append(assessment);}
  const final=articles.get(finalAt);
  if(final){const {message}=finalEntry,confirmed=finalTurn?.status==='completed';final.classList.add('review-final');const label=node('div','review-final-label',confirmed?uiText('Resposta final'):message.streaming||['running','starting','waiting'].includes(finalTurn?.status)?uiText('A preparar resposta final'):uiText('Resposta da avaliação · parcial'));if(confirmed)label.append(node('span','review-final-hint',uiText('· após os pareceres recebidos')));for(const provider of new Set(reviewers.map(j=>j.provider))){const badge=node('span','opinion-provider review-provider-badge',names[provider]);badge.dataset.provider=provider;badge.title=uiText('Parecer recebido deste cliente; a resposta indica quais as sugestões aceites.');label.append(badge);}final.prepend(label);}
  this.reviewGroups.add(stage);this.updateGroup(stage);
 }
 // Panels are shared with the dual conversation; the review keeps its own scroll and focus memory.
 panel(options){return this.panels.panel(options);}
 restorePanel(body){this.panels.restore(body);}
 statusPill(view,label,tone){this.panels.status(view,label,tone);}
 placeholder(text){return this.panels.placeholder(text);}
 activityLine(label,status){return this.panels.activity(label,status);}
 modelName(provider,id){return this.getState()?.providers?.[provider]?.models?.find(m=>m.id===id)?.name||id||'';}
 viewSwitch(){
  const group=node('div','review-view-switch');group.setAttribute('role','group');group.setAttribute('aria-label',uiText('Apresentação da revisão'));
  for(const [value,label,tip,icon] of [['panels',uiText('Painéis'),uiText('Resposta inicial e revisores lado a lado, em painéis de tamanho fixo'),'panels'],['list',uiText('Lista'),uiText('Mensagens completas, umas por baixo das outras'),'list'],['collapsed',uiText('Recolhido'),uiText('Mostrar só as etapas; a resposta final continua visível'),'fold']]){
   const option=this.button('',()=>this.setReviewView(value),'review-view-option');option.dataset.view=value;option.dataset.tip=tip;option.setAttribute('aria-label',label);option.append(glyph(icon,'review-icon'),node('span','',label));group.append(option);
  }
  return group;
 }
 setReviewView(value){this.reviewView=value;try{localStorage.setItem(REVIEW_VIEW_KEY,value);}catch{}for(const stage of this.reviewGroups)if(stage.isConnected)this.applyStageView(stage);}
 // A pending decision is never hidden behind the collapsed view.
 applyStageView(stage){
  const view=this.reviewView==='collapsed'&&stage.querySelector('.review-panel[data-attention]')?'panels':this.reviewView;stage.dataset.view=view;
  for(const option of stage.querySelectorAll('.review-view-option'))option.setAttribute('aria-pressed',String(option.dataset.view===view));
  for(const panel of stage.grid.children)this.restorePanel(panel.view.body);
 }
 toggleFocus(panel){this.panels.toggleFocus(panel);}
 applyFocus(stage){this.panels.applyFocus(stage);}
 step(step,index){
  const item=node('li','review-step'),mark=node('span','review-step-mark'),text=node('span','review-step-text'),icon={done:'check',failed:'cross',warn:'alert',skipped:'dash',stopped:'stop'}[step.state];
  item.dataset.state=step.state;item.dataset.step=step.key;mark.setAttribute('aria-hidden','true');if(icon)mark.append(glyph(icon,'review-icon'));else if(step.state==='pending')mark.textContent=String(index+1);
  text.append(node('strong','',step.label));if(step.detail)text.append(node('small','',step.detail));item.append(mark,text);
  item.setAttribute('aria-label',`${step.label}: ${({done:uiText('concluído'),active:uiText('em curso'),pending:uiText('por fazer'),warn:uiText('requer atenção'),failed:uiText('falhou'),skipped:uiText('dispensado'),stopped:uiText('parado')})[step.state]}${step.detail?' · '+step.detail:''}`);
  if(step.state==='active')item.setAttribute('aria-current','step');return item;
 }
 updateGroup(stage){
  const state=this.viewState(),group=stage.reviewGroup,cycle=(state?.automatic?.cycles||[]).filter(c=>group.cycleIds.includes(c.id)).at(-1);
  const entries=(state?.batches||[]).filter(b=>group.batchIds.includes(b.id)).flatMap(batch=>batch.jobs.map(job=>({job,batch}))),jobs=entries.map(e=>e.job),pending=pendingCycle(cycle?.status);
  stage.cycle=cycle;stage.stateText.textContent=reviewProgress(cycle,jobs);stage.stopButton.hidden=!pending;
  stage.dataset.waiting=String(jobs.some(j=>j.approvals?.length));stage.dataset.failed=String(cycle?.status==='failed'||jobs.some(j=>['failed','uncertain'].includes(j.status)));
  const wanted=entries.length?entries.map(({job,batch})=>({key:'job:'+job.id,job,batch,who:job})):automaticParticipants(cycle?.config).map((participant,index)=>({key:group.id+':reviewer:'+index,participant,who:participant}));
  if(stage.reviewers.map(r=>r.key).join()!==wanted.map(w=>w.key).join()){
   for(const view of stage.reviewers)view.panel.remove();
   stage.reviewers=wanted.map(w=>{const view=this.panel({key:w.key,client:w.who.provider,title:names[w.who.provider]||w.who.provider,role:'reviewer'});stage.grid.append(view.panel);return view;});
  }
  let changed=false;
  wanted.forEach((w,i)=>{changed=(w.job?this.fillReviewer(stage,stage.reviewers[i],w.job,cycle):this.fillPlaceholder(stage.reviewers[i],w.participant,cycle))||changed;});
  stage.grid.dataset.reviewers=String(stage.reviewers.length);
  const steps=reviewSteps(cycle,jobs,stage.context),signature=JSON.stringify(steps);
  if(stage.steps.signature!==signature){stage.steps.signature=signature;stage.steps.replaceChildren(...steps.map((s,i)=>this.step(s,i)));}
  const note=cycle?.error||(['completed','needs-decision','skipped','suspended','cancelled'].includes(cycle?.status)?cycle.reason:'')||'';
  stage.note.textContent=note;stage.note.hidden=!note;stage.note.classList.toggle('opinion-error',Boolean(cycle?.error));
  this.stageActions(stage,entries,pending);this.applyStageView(stage);this.applyFocus(stage);
  return changed;
 }
 // Opinions kept separate (manual or not recommended) can still be sent once the cycle is over.
 stageActions(stage,entries,pending){
  const state=this.viewState(),separate=pending?[]:entries.filter(({job})=>job.status==='completed'&&job.text&&opinionDelivery(job.id,state?.merges).state==='separate'),chosen=separate.filter(({job})=>this.selected.has(job.id));
  stage.actions.hidden=!separate.length;if(!separate.length)return stage.actions.replaceChildren();
  const send=this.button(chosen.length?uiText`Enviar ${chosen.length} ${chosen.length===1?uiText('selecionado'):uiText('selecionados')} à conversa`:uiText('Enviar selecionados à conversa'),()=>this.incorporate(chosen[0].batch,chosen.map(e=>e.job.id)),'secondary-button');
  send.disabled=!chosen.length||new Set(chosen.map(e=>e.batch.id)).size>1;send.dataset.tip=uiText('Enviar ao principal os pareceres selecionados que ficaram separados, com um comentário opcional.');
  stage.actions.replaceChildren(node('span','opinion-caption',uiText`${separate.length} ${separate.length===1?uiText('parecer separado'):uiText('pareceres separados')} do contexto principal`),send);
 }
 fillPlaceholder(view,participant,cycle){
  const signature=JSON.stringify([participant,cycle?.status]);if(view.signature===signature)return false;view.signature=signature;
  view.panel.dataset.live='false';view.panel.dataset.status='queued';view.panel.removeAttribute('data-attention');
  view.meta.textContent=[uiText('Revisor'),this.modelName(participant.provider,participant.model),effortLabels[participant.effort]||participant.effort].filter(Boolean).join(' · ');
  this.statusPill(view,cycle?.status==='preparing'?uiText('A preparar'):uiText('À espera'),'idle');
  view.body.replaceChildren(this.placeholder(cycle?.status==='preparing'?uiText('A preparar o revisor…'):uiText('Começa quando a resposta inicial estiver pronta.')));
  view.body.setAttribute('aria-label',uiText('Revisor ')+(names[participant.provider]||participant.provider));view.text='';view.copy.hidden=true;view.alert.hidden=true;view.foot.hidden=true;return true;
 }
 fillReviewer(stage,view,job,cycle){
  const state=this.viewState(),delivery=opinionDelivery(job.id,state?.merges),pending=pendingCycle(cycle?.status),signature=JSON.stringify([job,delivery,pending]);
  if(view.signature===signature)return false;view.signature=signature;
  const live=active(job),deciding=Boolean(job.approvals?.length),focused=view.panel.contains(document.activeElement)?document.activeElement:null;
  view.panel.dataset.live=String(live&&!deciding);view.panel.dataset.status=deciding?'waiting':job.status;view.panel.toggleAttribute('data-attention',deciding);
  view.meta.replaceChildren(document.createTextNode([job.modelReroute ? rerouteLabel(job.modelReroute) : uiText('Revisor'),this.modelName(job.provider,job.model),effortLabels[job.effort]||job.effort].filter(Boolean).join(' · ')));
  view.meta.title=job.allowWrite?uiText('Escrita explicitamente ativada · autorizações nativas'):uiText('Planear / só leitura · não edita ficheiros');
  if(job.allowWrite)view.meta.append(node('span','review-panel-tag',uiText('Escrita ativada')));
  this.statusPill(view,deciding?uiText('Aguarda decisão'):statuses[job.status]||job.status,deciding?'warn':live?'active':job.status==='completed'?'done':['failed','uncertain','interrupted'].includes(job.status)?'failed':'idle');
  // Decisions sit above the scrolling text, so they stay visible whatever the scroll position.
  const previous=new Map([...view.alert.querySelectorAll('.opinion-approval')].map(e=>[e.dataset.approvalId,e]));
  view.alert.replaceChildren(...(job.approvals||[]).map(request=>{const old=previous.get(String(request.id));return old?.approvalSignature===JSON.stringify(request)?old:this.approval(job,request);}));view.alert.hidden=!deciding;
  const content=[];
  if(job.recommendation)content.push(node('p','opinion-recommendation',(job.recommendation.status==='pending'?uiText('Decisão pendente: '):job.recommendation.sendToPrincipal?uiText('Recomenda enviar: '):uiText('Não recomenda enviar: '))+job.recommendation.reason));
  if(job.text){const text=this.markdown(job.text);if(live)streamingTarget(text).append(node('span','streaming-indicator'));content.push(text);}
  else if(live||deciding)content.push(this.placeholder(deciding?uiText('O revisor aguarda a tua decisão.'):uiText('A analisar a resposta inicial…')));
  if(job.error)content.push(node('p','opinion-error',job.error));
  if(job.quotaUsage)content.push(quotaUsageView(job.quotaUsage));
  if(job.diagnostics?.length)content.push(diagnosticsView(job.diagnostics));
  if(!content.length)content.push(this.placeholder(uiText('Sem texto comunicado pelo revisor.')));
  view.body.replaceChildren(...content);view.body.setAttribute('aria-label',uiText('Parecer de ')+names[job.provider]);view.text=job.text||'';view.copy.hidden=!view.text;
  const foot=[],latest=job.activity?.at(-1);
  if(live&&latest)foot.push(this.activityLine(latest.label,latest.status));
  if(job.status==='completed'&&job.text){const badge=node('span','review-delivery-badge',delivery.state==='submitted'?uiText('Enviado ao principal'):delivery.state==='uncertain'?uiText('Entrega incerta'):delivery.state==='sending'?uiText('A enviar'):job.recommendation?.status==='decided'&&!job.recommendation.sendToPrincipal?uiText('Não recomenda enviar'):uiText('Separado'));badge.dataset.delivery=delivery.state;badge.title=opinionContextLabel(job,delivery);foot.push(badge);}
  if(job.usage&&!live){const u=job.usage,usage=node('span','review-panel-usage',uiText`Entrada ${u.inputTokens??u.input_tokens??'—'} · Saída ${u.outputTokens??u.output_tokens??'—'}${job.provider==='opencode'?' · '+(Number.isFinite(job.costUSD)?job.costUSD+' USD':uiText('custo não medido')):''}`);usage.title=usage.textContent;foot.push(usage);}
  const controls=node('span','review-panel-actions');
  if(live&&!deciding)controls.append(this.button(uiText('Parar'),async()=>{try{await this.api('/api/opinions/'+job.id+'/stop',{});await this.refreshState();}catch(e){this.toast(e.message);}},'review-panel-action'));
  if(job.status==='completed'&&job.text&&delivery.state==='separate'&&!pending){
   const label=node('label','review-panel-select'),check=node('input');check.type='checkbox';check.checked=this.selected.has(job.id);check.setAttribute('aria-label',uiText('Selecionar parecer de ')+names[job.provider]);
   check.addEventListener('change',()=>{check.checked?this.selected.add(job.id):this.selected.delete(job.id);this.updateGroup(stage);});label.append(check,document.createTextNode(uiText('Selecionar')));
   const batch=(state?.batches||[]).find(b=>b.jobs.some(j=>j.id===job.id));controls.append(label,this.button(uiText('Enviar este'),()=>this.incorporate(batch,[job.id]),'review-panel-action'));
  }
  if(controls.childElementCount)foot.push(controls);
  view.foot.replaceChildren(...foot);view.foot.hidden=!foot.length;
  this.restorePanel(view.body);
  if(focused?.isConnected&&document.activeElement!==focused)focused.focus({preventScroll:true});
  return true;
 }
 field(parent,label,tag='select'){const wrap=node('label','opinion-field',label),e=node(tag);e.id='opinion-control-'+(++this.sequence);wrap.htmlFor=e.id;e.setAttribute('aria-label',label);wrap.append(e);parent.append(wrap);return e;}
 options(select,values,value){select.replaceChildren(...values.map(v=>{const o=node('option','',v.label||v.value);o.value=v.value;o.disabled=Boolean(v.disabled);return o;}));select.value=values.some(v=>v.value===value&&!v.disabled)?value:values.find(v=>!v.disabled)?.value||'';}
 header(title){this.dialog.classList.remove('automatic-review-dialog');this.dialog.replaceChildren();const h=node('div','opinion-dialog-heading');h.append(node('h2','',title),this.button(uiText('Fechar'),()=>this.dialog.close()));this.dialog.append(h);}
 error(text){if(!this.errorBox){this.errorBox=node('p','opinion-error');this.errorBox.setAttribute('role','alert');this.dialog.append(this.errorBox);}this.errorBox.textContent=text;}
 mount(article,owner,message){
  if(!['user','assistant'].includes(message.role)||message.internal||message.streaming||this.submission(message,owner)||!message.text?.trim())return;
  const sourceKey=opinionMessageKey(message,owner.messages.indexOf(message)),bar=node('div','message-opinions');
  const alternative=message.role==='user',ask=this.button('',()=>this.openQuick(owner,sourceKey,message.role,ask),'opinion-trigger');ask.append(glyph(alternative?'alternative':'opinion'),node('span','',alternative?uiText('Outra resposta'):uiText('Segunda opinião')));ask.setAttribute('aria-haspopup','dialog');ask.setAttribute('aria-controls',this.quick.id);ask.setAttribute('aria-expanded','false');ask.addEventListener('pointerenter',event=>{if(event.pointerType!=='mouse')return;clearTimeout(this.hoverClose);this.hoverOpen=setTimeout(()=>{if(!this.dialog.open)this.openQuick(owner,sourceKey,message.role,ask,true);},450);});ask.addEventListener('pointerleave',()=>{clearTimeout(this.hoverOpen);this.scheduleClose();});bar.append(ask);article.append(bar);
 }
 mountResults(parent,owner,message,sourceIndex){
  if(!['user','assistant'].includes(message.role)||message.internal||!message.text?.trim())return;
  const slot=node('section','opinion-thread');slot.dataset.conversationId=owner.id;slot.dataset.messageKey=opinionMessageKey(message,owner.messages.indexOf(message));slot.dataset.requestId=message.requestId||'';slot.dataset.role=message.role;slot.dataset.sourceIndex=sourceIndex;slot.opinionList=node('div','opinion-batches');slot.append(slot.opinionList);this.slots.add(slot);parent.append(slot);this.renderSlot(slot);
 }
 preferences(){try{const value=JSON.parse(localStorage.getItem('hydraq.opinions.preferences')||'[]');return Array.isArray(value)?value.slice(0,4):[];}catch{return [];}}
 participant(parent,owner,pref){
  const p=this.field(parent,uiText('Cliente')),m=this.field(parent,uiText('Modelo')),e=this.field(parent,uiText('Raciocínio')),state=this.getState(),caps=state.opinions?.capabilities||{},available=Object.entries(names).filter(([id])=>state.providers[id]?.models?.length);
  this.options(p,available.map(([id,name])=>({value:id,label:name+(caps[id]?.available?'':uiText(' · indisponível')),disabled:!caps[id]?.available})),pref?.provider||available.find(([id])=>id!==owner.provider&&caps[id]?.available)?.[0]);
  const efforts=()=>{const model=this.getState().providers[p.value]?.models.find(x=>x.id===m.value);this.options(e,(model?.efforts||[]).map(value=>({value,label:effortLabels[value]||value})),pref?.model===m.value?pref.effort:model?.defaultEffort);};
  const models=()=>{this.options(m,(this.getState().providers[p.value]?.models||[]).filter(x=>p.value!=='opencode'||x.free).map(x=>({value:x.id,label:x.name||x.id})),pref?.provider===p.value?pref.model:undefined);efforts();};p.addEventListener('change',models);m.addEventListener('change',efforts);models();return {p,m,e,read:()=>({provider:p.value,model:m.value,effort:e.value})};
 }
 positionQuick(){
  if(this.quick.hidden)return;if(!this.quickAnchor?.isConnected){this.closeQuick();return;}
  const box=this.quickAnchor.getBoundingClientRect(),panel=this.quick.getBoundingClientRect(),margin=10,gap=10,height=window.innerHeight;
  const below=box.bottom+gap,above=box.top-panel.height-gap,preferred=below+panel.height<=height-margin?below:above>=margin?above:height-panel.height-margin;
  const top=Math.max(margin,Math.min(preferred,height-panel.height-margin));
  const edge=this.quickAnchor.closest('#messages')?.getBoundingClientRect().right||window.innerWidth,wanted=box.left+panel.width>edge?box.right-panel.width:box.left-6;
  const left=Math.round(Math.max(margin,Math.min(wanted,window.innerWidth-panel.width-margin)));
  // The notch points at the trigger's icon; it is hidden when the panel cannot sit next to it.
  this.quick.dataset.side=top===below?'below':top===above?'above':'free';
  this.quick.style.setProperty('--notch-x',Math.round(Math.min(Math.max(box.left+15-left,18),panel.width-18))+'px');
  this.quick.style.left=left+'px';this.quick.style.top=Math.round(top)+'px';
 }
 providerChips(select){
  const group=node('div','opinion-providers');group.setAttribute('role','radiogroup');group.setAttribute('aria-label',uiText('Cliente'));
  const usable=chip=>chip.getAttribute('aria-disabled')!=='true';
  const sync=()=>{for(const chip of chips){const on=chip.dataset.provider===select.value;chip.setAttribute('aria-checked',String(on));chip.tabIndex=on?0:-1;}};
  const chips=[...select.options].map(option=>{const chip=node('button','opinion-provider');chip.type='button';chip.setAttribute('role','radio');chip.dataset.provider=option.value;
   chip.append(node('i','opinion-provider-dot'),node('span','',shortNames[option.value]||option.textContent));if(option.value==='opencode')chip.append(node('small','',uiText('grátis')));
   if(option.disabled){chip.setAttribute('aria-disabled','true');chip.dataset.tip=option.textContent;}
   chip.addEventListener('click',()=>{if(!usable(chip)||select.value===option.value)return;select.value=option.value;select.dispatchEvent(new Event('change'));sync();});return chip;});
  group.addEventListener('keydown',event=>{const steps={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1};if(!(event.key in steps)&&!['Home','End'].includes(event.key))return;event.preventDefault();
   const enabled=chips.filter(usable),index=enabled.indexOf(document.activeElement),next=event.key==='Home'?enabled[0]:event.key==='End'?enabled.at(-1):enabled[(index+steps[event.key]+enabled.length)%enabled.length];next?.click();next?.focus();});
  group.append(...chips);sync();return group;
 }
 scheduleClose(){clearTimeout(this.hoverClose);this.hoverClose=setTimeout(()=>{if(!this.quick.matches(':hover')&&!this.quick.contains(document.activeElement))this.closeQuick();},350);}
 closeQuick(focus=false){clearTimeout(this.hoverOpen);clearTimeout(this.hoverClose);this.quick.hidden=true;this.quickAnchor?.setAttribute('aria-expanded','false');if(focus&&this.quickAnchor?.isConnected)this.quickAnchor.focus();this.quickAnchor=null;}
 openQuick(owner,messageKey,role,anchor,hover=false){
  if(this.quickAnchor===anchor&&!this.quick.hidden){if(!hover)(this.quick.querySelector('textarea')||this.quick).focus({preventScroll:true});return;}this.closeQuick();
  const problem=this.getState()?.opinions?.error;if(problem){this.toast(problem);return;}
  const alternative=role==='user';this.quickAnchor=anchor;this.quick.replaceChildren();this.quick.dataset.kind=alternative?'alternative':'opinion';
  const heading=node('header','opinion-quick-heading'),title=node('div','opinion-quick-title'),close=this.button('',()=>this.closeQuick(true),'opinion-quick-close');
  title.append(node('strong','',alternative?uiText('Outra resposta'):uiText('Segunda opinião')),node('small','',alternative?uiText('Responde à mesma pergunta noutra sessão.'):uiText('Avalia esta resposta noutra sessão.')));
  close.append(glyph('close'));close.setAttribute('aria-label',uiText('Fechar escolha rápida'));heading.append(glyph(alternative?'alternative':'opinion','opinion-quick-glyph'),title,close);this.quick.append(heading);
  const draftKey=owner.id+':'+messageKey,draft=this.quickDrafts.get(draftKey)||{},fields=node('div','opinion-quick-fields'),preferences=this.preferences(),record=this.participant(fields,owner,draft.participant||preferences[0]);
  // The client select stays the source of truth; the chips are its visible control.
  const [clientField,modelField,effortField]=[record.p,record.m,record.e].map(control=>control.closest('label')),chips=this.providerChips(record.p),row=node('div','opinion-quick-row');
  clientField.hidden=true;row.append(modelField,effortField);fields.append(chips,row);this.quick.append(fields);
  const mode=alternative?null:this.field(this.quick,uiText('O que verificar'));if(mode){this.options(mode,Object.entries(reviewModes).map(([value,label])=>({value,label})),draft.mode||'comment');}
  const focus=this.field(this.quick,uiText('Instruções adicionais / foco'),'textarea');focus.rows=1;focus.value=draft.focus||'';focus.placeholder=alternative?uiText('Ex.: propõe uma alternativa mais simples.'):uiText('Ex.: procura regressões e casos limite.');
  const remember=()=>this.quickDrafts.set(draftKey,{participant:record.read(),mode:mode?.value||'comment',focus:focus.value});this.quick.oninput=remember;this.quick.onchange=remember;
  const error=node('p','opinion-error');error.setAttribute('role','alert');error.hidden=true;this.quick.append(error);const actions=node('div','opinion-quick-actions'),submit=this.button(uiText('Consultar'),async()=>{
   submit.disabled=true;error.hidden=true;try{const result=await this.submitOpinion(owner,messageKey,[record.read()],focus.value,mode?.value||'comment');this.quickDrafts.delete(draftKey);this.closeQuick();await this.refreshState();this.revealResult(result.id);}catch(e){error.hidden=false;error.textContent=e.message;this.positionQuick();}finally{submit.disabled=false;}
  },'primary-button');const more=this.button(uiText('Mais opções…'),()=>{const pref=record.read();this.closeQuick();this.choose(owner,messageKey,role,[pref,...preferences.slice(1)],{focus:focus.value,mode:mode?.value||'comment'});},'opinion-quick-more');more.dataset.tip=uiText('Comparar vários modelos, indicar um foco e consultar os detalhes do contexto.');submit.dataset.tip=uiText('Consultar agora (Ctrl+Enter). As escolhas desta conversa mantêm-se.');
  this.quick.onkeydown=event=>{if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&!submit.disabled){event.preventDefault();submit.click();}};
  actions.append(more,submit);this.quick.append(actions);this.quick.hidden=false;anchor.setAttribute('aria-expanded','true');this.positionQuick();if(!hover)(chips.querySelector('[aria-checked="true"]')||record.p).focus({preventScroll:true});
 }
 revealResult(id){const panel=[...document.querySelectorAll('.opinion-batch')].find(e=>e.dataset.batchId===id);if(panel){this.openAncestors(panel);panel.scrollIntoView({block:'nearest',behavior:'instant'});}}
 async submitOpinion(owner,messageKey,participants,comment,reviewMode='comment'){
  const signature=JSON.stringify([owner.id,messageKey,participants,comment,reviewMode]);let requestId=this.submissions.get(signature);if(!requestId){requestId=crypto.randomUUID();this.submissions.set(signature,requestId);}
  const result=await this.api('/api/conversations/'+owner.id+'/opinions',{requestId,messageKey,participants,comment,reviewMode});this.submissions.delete(signature);try{localStorage.setItem('hydraq.opinions.preferences',JSON.stringify(participants));}catch{}return result;
 }
 renderSubmission(content,message){
  const state=this.viewState(),merge=state?.merges.find(m=>m.requestId===message.requestId),marker='\n\n<hydraq_selected_opinions>';
  if(!merge&&!state?.automatic?.cycles.some(c=>c.returnRequestId===message.requestId))return false;
  const jobs=(merge?.jobIds||[]).map(id=>state.batches.flatMap(b=>b.jobs).find(j=>j.id===id)).filter(Boolean);
  const details=this.fold('delivery:'+message.requestId,'review-delivery',uiText('Contexto interno · ')+(merge?.jobIds?.length||jobs.length)+uiText(' parecer(es) enviado(s) ao principal'));
  details.append(node('p','opinion-caption',uiText('Pedido interno de síntese. Os pareceres são contexto citado; só o principal decide o que aceitar.')));
  const instruction=this.fold('instruction:'+message.requestId,'review-instruction',uiText('Instruções da avaliação'));instruction.append(node('pre','',message.text.split(marker)[0]));details.append(instruction);
  for(const job of jobs){const opinion=this.fold('submitted:'+message.requestId+':'+job.id,'opinion-submitted',names[job.provider]+' · '+job.model);opinion.append(this.markdown(job.text));details.append(opinion);}
  if(jobs.length<(merge?.jobIds?.length||0)){const raw=this.fold('raw:'+message.requestId,'review-instruction',uiText('Conteúdo enviado · histórico arquivado'));raw.append(node('pre','',message.text));details.append(raw);}
  content.append(details);return true;
 }

 refresh(){
  const view=document.querySelector('#messages'),top=view?.scrollTop||0,nearBottom=view?view.scrollHeight-top-view.clientHeight<120:false;let changed=false;
  for(const slot of this.slots){if(!slot.isConnected){this.slots.delete(slot);continue;}const previous=slot.signature;this.renderSlot(slot);changed ||= previous!==slot.signature;}
  for(const stage of this.reviewGroups){if(!stage.isConnected)this.reviewGroups.delete(stage);else changed=this.updateGroup(stage)||changed;}
  if(changed&&view)view.scrollTop=nearBottom?view.scrollHeight:top;this.positionQuick();
 }
 renderSlot(slot){const state=this.viewState(),batches=state?.batches.filter(b=>b.conversationId===slot.dataset.conversationId&&b.sourceKey===slot.dataset.messageKey&&!this.staged.batches.has(b.id))||[],cycles=slot.dataset.role==='user'?(state?.automatic?.cycles||[]).filter(r=>r.conversationId===slot.dataset.conversationId&&r.requestId===slot.dataset.requestId&&!this.staged.cycles.has(r.id)):[];const signature=JSON.stringify([batches,cycles,state?.merges,state?.automatic?.cycles,state?.error,batches.map(batch=>this.deliveryFilters.get(batch.id))]);if(slot.signature===signature)return;slot.signature=signature;const focused=slot.contains(document.activeElement)?document.activeElement:null,approvalNodes=new Map([...slot.querySelectorAll('.opinion-approval')].map(e=>[e.dataset.approvalId,e]));slot.opinionList.replaceChildren();slot.hidden=!batches.length&&!cycles.length;
  for(const cycle of cycles){const note=node('div','automatic-review-note');note.setAttribute('role','status');note.append(node('strong','',uiText('Revisão automática · ')+(cycleStates[cycle.status]||cycle.status)));if(cycle.reason||cycle.error)note.append(node('p',cycle.error?'opinion-error':'opinion-caption',cycle.error||cycle.reason));if(['waiting-main','preparing','reviewing','delivering','assessing'].includes(cycle.status))note.append(this.button(uiText('Parar revisão automática'),async()=>{try{await this.api('/api/automatic-reviews/'+cycle.id+'/cancel',{});await this.refreshState();}catch(e){this.toast(e.message);}}));slot.opinionList.append(note);}
  if(state?.error&&batches.length)slot.opinionList.append(node('p','opinion-error',state.error));
  for(const batch of batches){const panel=this.fold('batch:'+batch.id,'opinion-batch',(batch.kind==='delegation'?uiText('Investigação delegada'):batch.kind==='alternative'?uiText('Outras respostas'):uiText('Pareceres'))+' · '+batch.jobs.filter(j=>j.status==='completed').length+'/'+batch.jobs.length+uiText(' prontos')+(batch.jobs.some(j=>j.approvals?.length)?uiText(' · Decisão pendente'):batch.jobs.some(active)?uiText(' · Em curso'):batch.jobs.some(j=>j.status!=='completed')?uiText(' · Com falhas'):''),Boolean(batch.automaticCycleId));panel.dataset.batchId=batch.id;
   panel.append(node('p','opinion-caption',batch.automaticCycleId?uiText('Revisão automática · ')+(reviewModes[batch.reviewMode]||uiText('Comentar resposta')):(batch.kind==='alternative'?uiText('Resposta independente'):reviewModes[batch.reviewMode]||uiText('Comentar resposta'))+uiText(' · não entra automaticamente no contexto da conversa.')));
   const filter=node('div','opinion-delivery-filter');filter.setAttribute('role','group');filter.setAttribute('aria-label',uiText('Filtrar pareceres por entrega'));
   const pendingOnly=this.deliveryFilters.get(batch.id)===true;
   for(const [value,label] of [[false,uiText('Todos')],[true,uiText('Por enviar')]]){const button=this.button(label,()=>{this.deliveryFilters.set(batch.id,value);slot.signature='';this.renderSlot(slot);});button.setAttribute('aria-pressed',String(value===pendingOnly));filter.append(button);}panel.append(filter);
   const cycle=state?.automatic?.cycles.find(r=>r.id===batch.automaticCycleId),automaticPending=cycle&&['waiting-main','preparing','reviewing','delivering','assessing'].includes(cycle.status);
   if(batch.comment)panel.append(node('p','opinion-focus',uiText('Foco: ')+batch.comment));for(const warning of batch.warnings||[])panel.append(node('p','opinion-caption',warning));
   for(const job of batch.jobs){const delivery=opinionDelivery(job.id,state?.merges);if(pendingOnly&&delivery.state==='submitted')continue;const card=this.fold('job:'+job.id,'message assistant opinion-card','');const jobSummary=card.firstElementChild;card.dataset.provider=job.provider;card.dataset.jobId=job.id;card.dataset.delivery=delivery.state;
    const contextNote=node('p','opinion-context-status',opinionContextLabel(job,delivery)+(automaticPending&&delivery.state==='separate'&&automaticReturnMode(cycle.config)!=='manual'?uiText(' · ciclo automático em curso'):''));contextNote.dataset.delivery=delivery.state;jobSummary.append(node('strong','',names[job.provider]),node('span','opinion-summary-model',this.getState().providers[job.provider]?.models.find(m=>m.id===job.model)?.name||job.model),node('span','opinion-summary-state',job.approvals?.length?uiText('Decisão pendente'):statuses[job.status]||job.status));const contextBadge=node('span','opinion-summary-context',delivery.state==='submitted'?uiText('Enviado'):delivery.state==='uncertain'?uiText('Entrega incerta'):delivery.state==='sending'?uiText('A enviar'):job.recommendation?.status==='decided'&&!job.recommendation.sendToPrincipal?uiText('Não recomenda enviar'):uiText('Separado'));contextBadge.dataset.delivery=delivery.state;contextBadge.title=contextNote.textContent;jobSummary.append(contextBadge);card.append(contextNote);
    if(job.error)jobSummary.append(node('span','opinion-summary-error',job.error));
    if(job.diagnostics?.length){jobSummary.append(node('span','opinion-diagnostic-summary',job.diagnostics.map(d=>d.label).join(' · ')));card.append(diagnosticsView(job.diagnostics));}
    card.append(node('p','opinion-access',job.allowWrite?uiText('Escrita explicitamente ativada · autorizações nativas'):uiText('Planear / só leitura · não edita ficheiros')));
    if(job.recommendation)card.append(node('p','opinion-recommendation',(job.recommendation.status==='pending'?uiText('Decisão pendente: '):job.recommendation.sendToPrincipal?uiText('Recomenda enviar: '):uiText('Não recomenda enviar: '))+job.recommendation.reason));

    const header=node('header','message-header'),avatar=node('span','avatar',({codex:'C',claude:'C',antigravity:'A',cursor:'G',opencode:'O'})[job.provider]),model=this.getState().providers[job.provider]?.models.find(m=>m.id===job.model),time=node('time','',new Date(job.startedAt||job.createdAt).toLocaleTimeString(uiLocale(),{hour:'2-digit',minute:'2-digit'}));avatar.setAttribute('aria-hidden','true');time.dateTime=job.startedAt||job.createdAt;
    header.append(avatar,node('strong','',names[job.provider]),node('span','message-model',(model?.name||job.model)+' · '+(effortLabels[job.effort]||job.effort)),node('span','opinion-role',batch.kind==='alternative'?uiText('Outra resposta'):uiText('Parecer')),time);card.append(header);
    if(job.modelReroute)card.append(node('p','message-model',rerouteLabel(job.modelReroute)));
    const status=node('p','opinion-state',job.approvals?.length?uiText('Aguarda a tua decisão'):statuses[job.status]||job.status);if(active(job))status.setAttribute('role','status');card.append(status);
    if(job.healthCheck&&active(job)){
     const label={'awaiting-approval':uiText('À espera de autorização'),starting:uiText('Ainda a preparar o cliente'),'recent-activity':uiText('Atividade recente do cliente'),'no-recent-activity':uiText('Sem atividade recente reportada pelo cliente')}[job.healthCheck.state];
     if(label)card.append(node('p','opinion-caption',uiText('Verificado às ')+new Date(job.healthCheck.checkedAt).toLocaleTimeString(uiLocale(),{hour:'2-digit',minute:'2-digit'})+' · '+label));
    }
    if(job.activity?.length){const activity=this.fold('activity:'+job.id,'review-activity',uiText('Raciocínio e atividade comunicados pelo cliente'),true);for(const item of job.activity)activity.append(node('p','opinion-caption',`${item.label} · ${item.status}`));card.append(activity);}
    if(job.text)card.append(this.markdown(job.text));else if(active(job))card.append(node('p','opinion-caption',uiText('A aguardar texto do revisor…')));if(job.error)card.append(node('p','opinion-error',job.error));
    for(const request of job.approvals||[]){const previous=approvalNodes.get(String(request.id)),approval=previous?.approvalSignature===JSON.stringify(request)?previous:this.approval(job,request);card.append(approval);if(!this.seenApprovals.has(request.id)){this.seenApprovals.add(request.id);this.openAncestors(card);slot.pendingReveal=approval;}}
    if(job.usage){const u=job.usage;card.append(node('p','opinion-caption',uiText`Entrada: ${u.inputTokens??u.input_tokens??uiText('não medida')} · Saída: ${u.outputTokens??u.output_tokens??uiText('não medida')}${job.provider==='opencode'?uiText(' · Custo: ')+(Number.isFinite(job.costUSD)?job.costUSD+' USD':uiText('não medido')):''}`));}
    if(job.quotaUsage)card.append(quotaUsageView(job.quotaUsage));
    const controls=node('div','opinion-card-actions');
    if(active(job)&&(batch.kind==='delegation'||!job.approvals?.length))controls.append(this.button(batch.kind==='delegation'?uiText('Parar delegação'):uiText('Parar este parecer'),async()=>{try{await this.api('/api/opinions/'+job.id+'/stop',{});await this.refreshState();}catch(e){this.toast(e.message);}}));
    if(job.status==='completed'&&job.text&&delivery.state==='separate'&&!automaticPending){const label=node('label','opinion-selection'),check=node('input');check.type='checkbox';check.checked=this.selected.has(job.id);check.setAttribute('aria-label',uiText('Selecionar parecer de ')+names[job.provider]+' '+job.model);check.addEventListener('change',()=>{check.checked?this.selected.add(job.id):this.selected.delete(job.id);this.updateUseButton(panel,batch);});label.append(check,document.createTextNode(uiText('Selecionar')));controls.append(label,this.button(batch.kind==='delegation'?uiText('Enviar ao principal'):uiText('Enviar este à conversa'),()=>this.incorporate(batch,[job.id])));}
    card.append(controls);panel.append(card);
   }
   panel.useButton=this.button(uiText('Enviar selecionados à conversa'),()=>this.incorporate(batch,batch.jobs.filter(j=>this.selected.has(j.id)&&j.status==='completed'&&opinionDelivery(j.id,this.viewState()?.merges).state==='separate').map(j=>j.id)));panel.append(panel.useButton);this.updateUseButton(panel,batch);slot.opinionList.append(panel);if(slot.pendingReveal){this.openAncestors(slot.pendingReveal);slot.pendingReveal=null;}
  }
  if(focused?.isConnected&&document.activeElement!==focused)focused.focus({preventScroll:true});
 }
 approval(job,request){const card=node('section','opinion-approval'),p=request.params||{},send=async result=>{try{await this.api('/api/opinions/'+job.id+'/respond',{id:request.id,...result});await this.refreshState();}catch(error){this.toast(error.message);}};
  card.dataset.approvalId=String(request.id);card.approvalSignature=JSON.stringify(request);
  card.append(node('h4','',names[job.provider]+uiText(' · decisão pendente')));
  const preview=p.description||p.reason||p.toolCall?.title||p.displayName||p.toolName||p.message||request.method;
  card.append(node('p','',preview));const input=p.input||p.toolCall?.rawInput;if(input)card.append(node('pre','',typeof input==='string'?input:JSON.stringify(input,null,2)));
  if(request.method==='session/request_permission'){
   if(job.provider==='cursor'&&p.options?.some(option=>option.kind==='allow_always'))card.append(node('p','opinion-caption',uiText('Permitir sempre pode guardar a autorização na configuração do Cursor para pedidos futuros.')));
   for(const option of p.options||[])card.append(this.button(option.name||option.optionId,()=>send({optionId:option.optionId})));
  }else if(['elicitation/create','mcpServer/elicitation/request'].includes(request.method)){
   try{const form=elicitationForm(p.requestedSchema);card.append(form.container,this.button(uiText('Responder'),()=>{try{send({action:'accept',content:form.read()});}catch(e){this.toast(e.message);}}),this.button(uiText('Recusar'),()=>send({action:'decline'})));}catch(e){card.append(node('p','opinion-error',e.message),this.button(uiText('Recusar'),()=>send({action:'decline'})));}
  }else if(request.method==='tool/requestUserInput'){
   const fields=(p.questions||[]).map(q=>({q,input:this.field(card,q.question||q.header||q.id,'textarea')}));card.append(this.button(uiText('Responder'),()=>send({answers:Object.fromEntries(fields.map(({q,input})=>[q.id,input.value]))})));
  }else if(request.method==='cursor/ask_question'){
   const fields=(p.questions||[]).map(q=>{const group=node('fieldset');group.append(node('legend','',q.prompt));const inputs=(q.options||[]).map(option=>{const label=node('label'),i=node('input');i.type=q.allowMultiple?'checkbox':'radio';i.name=request.id+q.id;i.value=option.id;label.append(i,document.createTextNode(option.label));group.append(label);return i;});card.append(group);return {q,inputs};});card.append(this.button(uiText('Responder'),()=>send({answers:fields.map(({q,inputs})=>({questionId:q.id,selectedOptionIds:inputs.filter(i=>i.checked).map(i=>i.value)}))})));
  }else if(request.method==='cursor/create_plan'){
   card.append(node('pre','',p.plan||''),this.button(uiText('Aceitar plano'),()=>send({decision:'accept'})),this.button(uiText('Recusar'),()=>send({decision:'decline'})));
  }else if(request.method==='claude/canUseTool'||request.method.endsWith('/requestApproval'))card.append(this.button(uiText('Permitir desta vez'),()=>send({decision:'accept'})),this.button(uiText('Recusar'),()=>send({decision:'decline'})));
  card.append(this.button(uiText('Parar este parecer'),async()=>{try{await this.api('/api/opinions/'+job.id+'/stop',{});await this.refreshState();}catch(e){this.toast(e.message);}}));return card;
 }
 updateUseButton(panel,batch){const state=this.viewState(),cycle=state?.automatic?.cycles.find(r=>r.id===batch.automaticCycleId),pending=cycle&&['waiting-main','preparing','reviewing','delivering','assessing'].includes(cycle.status);panel.useButton.hidden=!batch.jobs.some(j=>j.status==='completed'&&opinionDelivery(j.id,state?.merges).state==='separate');panel.useButton.disabled=Boolean(pending)||batch.jobs.some(active)||!batch.jobs.some(j=>this.selected.has(j.id)&&j.status==='completed'&&opinionDelivery(j.id,state?.merges).state==='separate');panel.useButton.dataset.tip=pending?uiText('O ciclo automático ainda está em curso.'):batch.jobs.some(active)?uiText('Aguarda os restantes pareceres ou interrompe-os antes de enviar à conversa.'):uiText('Enviar apenas os resultados selecionados que ainda estão separados, com um comentário opcional.');}
 choose(owner,messageKey,role,preferences=this.preferences(),initial={}){this.header(role==='user'?uiText('Pedir outra resposta'):uiText('Pedir opinião'));this.errorBox=null;this.dialog.append(node('p','opinion-caption',role==='user'?uiText('Os participantes recebem a pergunta e o contexto anterior relevante, sem as respostas posteriores.'):uiText('Os participantes recebem a pergunta, esta resposta e o contexto relevante, incluindo referências aos ficheiros observados.')));
  const mode=role==='user'?null:this.field(this.dialog,uiText('O que verificar'));if(mode)this.options(mode,Object.entries(reviewModes).map(([value,label])=>({value,label})),initial.mode||'comment');
  const rows=node('div','opinion-participants');this.dialog.append(rows);const controls=[];
  const add=pref=>{if(controls.length>=4)return;const row=node('div','opinion-participant'),record={row,...this.participant(row,owner,pref)};controls.push(record);row.append(this.button(uiText('Remover'),()=>{controls.splice(controls.indexOf(record),1);row.remove();}));rows.append(row);};
  if(preferences.length)for(const pref of preferences)add(pref);else add();
  this.dialog.append(this.button(uiText('＋ Outro participante'),()=>add()));const comment=this.field(this.dialog,uiText('Foco opcional'),'textarea');comment.rows=2;comment.value=initial.focus||'';comment.placeholder=uiText('Ex.: procura falhas no plano, sugere alternativas ou avalia o design.');
  const limits=node('details','opinion-context-info');limits.append(node('summary','',uiText('Contexto e limites')),node('p','opinion-caption',uiText('Sem troca de cliente na conversa principal. Cada participante usa uma sessão própria, com as ferramentas habituais em Planear (só leitura no Codex), e consome a sua conta/quota. As autorizações aparecem no respetivo cartão. Históricos extensos seguem como excertos identificados.')));
  this.dialog.append(limits);const submit=this.button(uiText('Consultar modelos'),async()=>{
   const participants=controls.map(({p,m,e})=>({provider:p.value,model:m.value,effort:e.value}));if(!participants.length){this.error(uiText('Escolhe pelo menos um participante.'));return;}submit.disabled=true;
   try{const result=await this.submitOpinion(owner,messageKey,participants,comment.value,mode?.value||'comment');this.dialog.close();await this.refreshState();this.revealResult(result.id);}
   catch(error){this.error(error.message);await this.refreshState().catch(()=>{});}finally{submit.disabled=false;}
  },'primary-button');this.dialog.append(submit);this.dialog.showModal();}
 automaticSetting(){const key=this.getKey(),target=this.getTarget();if(this.automaticDrafts.has(key))return this.automaticDrafts.get(key);return this.getState()?.opinions?.automatic?.policies?.[target?.group||target?.id]||null;}
 consumeAutomatic(key){this.automaticDrafts.delete(key);}
 moveAutomatic(from,to){if(from!==to&&this.automaticDrafts.has(from)){this.automaticDrafts.set(to,this.automaticDrafts.get(from));this.automaticDrafts.delete(from);}}
 automaticSummary() {
  const config = this.automaticSetting();
  return config ? uiText('Revisores: ') + automaticParticipants(config).map(p=>shortNames[p.provider]).join(' + ') : '';
 }
 renderAutomatic() {
  const button = document.getElementById('review-toggle');
  if (!button) return;
  const config = this.automaticSetting();
  button.textContent = config ? uiText('Revisor · ') + ({all:uiText('Todas'),plan:uiText('Plano'),implementation:uiText('Código')}[config.trigger]) : uiText('Revisor');
  button.setAttribute('aria-pressed', String(Boolean(config)));
  button.dataset.tip = config ? `${automaticParticipants(config).map(p=>`${names[p.provider]} · ${p.model} · ${effortLabels[p.effort]||p.effort} · ${p.allowWrite?uiText('escrita ativada'):uiText('Planear / só leitura')}`).join(' + ')} · ${config.scope==='conversation'?uiText('nesta conversa'):uiText('só no próximo pedido')} · ${{always:uiText('pareceres reunidos numa avaliação pelo principal'),necessary:uiText('envia apenas os pareceres que os revisores recomendarem'),manual:uiText('pareceres separados, envio manual')}[automaticReturnMode(config)]}` : uiText('Revisor desligado. Escolher até quatro revisores para o próximo pedido ou esta conversa.');
  const warning = document.getElementById('review-unavailable');
  if (warning && warning.dataset.key !== this.getKey()) warning.hidden = true;
 }
 offerWithoutReview(error) {
  const warning = document.getElementById('review-unavailable'), key = this.getKey();
  warning.dataset.key = key;
  warning.replaceChildren(node('strong','',uiText('O pedido ainda não foi enviado.')),node('p','',error.message));
  warning.append(this.button(uiText('Enviar sem revisão'), () => {
   if (this.getKey() !== key) return this.toast(uiText('A conversa mudou. Revê o pedido antes de enviar.'));
   this.automaticDrafts.set(key, null);
   warning.hidden = true;
   this.renderAutomatic();
   document.getElementById('composer').requestSubmit();
  }, 'primary-button'), this.button(uiText('Configurar revisor'), () => this.configureAutomatic()), this.button(uiText('Fechar'), () => { warning.hidden = true; }));
  warning.hidden = false;
 }
 viewState() {
  const state = this.getState()?.opinions;
  if (!state) return state;
  const target = this.getTarget(), cache = this.archived.get(target?.group||target?.id);
  const combine = (older, recent) => [...new Map([...(older||[]),...recent].map(r => [r.id||r.requestId,r])).values()];
  return {...state, batches:combine(cache?.batches,state.batches), merges:combine(cache?.merges,state.merges),automatic:{...state.automatic,cycles:combine(cache?.cycles,state.automatic?.cycles||[])}};
 }
 mountArchive(parent, conversation) {
  const group = conversation?.group || conversation?.id;
  if (!group || !this.getState()?.opinions?.archivedGroups?.includes(group)) return;
  let cache = this.archived.get(group);
  if (!cache) { cache = {batches:[],cycles:[],merges:[],cursor:'',loaded:false}; this.archived.set(group, cache); }
  const box = node('div','opinion-history');
  const load = async () => {
   if (cache.loading) return;
   cache.loading = true; cache.error = false; button.disabled = true;
   try {
    const page = await this.api('/api/conversations/'+conversation.id+'/opinion-history?cursor='+encodeURIComponent(cache.cursor||''));
    for (const kind of ['batches','cycles','merges']) cache[kind].push(...page[kind]);
    cache.cursor = page.nextCursor; cache.loaded = true; this.archiveRevision++;
   } catch (error) { cache.error = true; button.disabled = false; button.textContent = uiText('Tentar carregar pareceres'); this.toast(uiText('Não foi possível ler os pareceres anteriores: ')+error.message); }
   finally { cache.loading = false; await this.refreshState(); }
  };
  const button = this.button(cache.loading?uiText('A carregar pareceres…'):uiText('Carregar pareceres anteriores'), load);
  button.disabled = Boolean(cache.loading);
  box.append(button,node('small','',uiText('Histórico preservado · carregado por páginas')));
  if (!cache.loaded || cache.cursor) parent.append(box);
  if (!cache.loaded && !cache.loading && !cache.error) void load();
 }
 configureAutomatic(){
  const target=this.getTarget(),key=this.getKey(),current=this.automaticSetting();this.header(uiText('Revisores automáticos'));this.dialog.classList.add('automatic-review-dialog');this.errorBox=null;
  this.dialog.append(node('p','opinion-caption',uiText('Cada modelo revê a resposta ou o código. Por omissão, só o principal pode implementar: os revisores apontam problemas e melhorias em Planear/Só leitura. Podes enviar sempre, deixar cada revisor decidir se vale a pena enviar, ou escolher manualmente. Os pareceres enviados seguem juntos numa única avaliação pelo principal, mantendo as permissões do pedido original. Uma ronda, sem repetição.')));
  const timing=node('div','review-timing');this.dialog.append(timing);
  const trigger=this.field(timing,uiText('Quando rever'));this.options(trigger,[{value:'off',label:uiText('Desligado')},{value:'all',label:uiText('Todas as respostas finais')},{value:'plan',label:uiText('Só ao planear / só leitura')},{value:'implementation',label:uiText('Só após alterações observadas')}],current?.trigger||'off');
  const scope=this.field(timing,uiText('Duração'));this.options(scope,[{value:'request',label:uiText('Só no próximo pedido')},{value:'conversation',label:uiText('Manter nesta conversa')}],current?.scope||'request');
  const rows=node('div','automatic-review-participants'),controls=[];this.dialog.append(rows);
  const add=pref=>{
   if(controls.length>=4)return;
   const fieldset=node('fieldset','automatic-review-member'),legend=node('legend','',uiText('Revisor ')+(controls.length+1)),row=node('div','opinion-participant'),record=this.participant(row,target||{provider:'codex'},pref);
   fieldset.append(legend,row);
   const permission=node('label','review-write'),write=node('input');write.type='checkbox';write.checked=pref?.allowWrite===true;write.setAttribute('aria-label',uiText('Permitir editar ficheiros · ')+legend.textContent);permission.append(write,document.createTextNode(uiText('Permitir editar ficheiros')));permission.dataset.tip=uiText('Desligado por omissão. Ativar dá ao revisor modo de execução com autorizações nativas; nunca ativa aceitação automática. Se algum revisor puder escrever, a equipa trabalha em sequência.');
   const entry={fieldset,record,write};controls.push(entry);fieldset.append(permission,this.button(uiText('Remover revisor'),()=>{controls.splice(controls.indexOf(entry),1);fieldset.remove();renumber();}));rows.append(fieldset);renumber();
  };
  const renumber=()=>{controls.forEach((entry,index)=>{entry.fieldset.querySelector('legend').textContent=uiText('Revisor ')+(index+1);entry.write.setAttribute('aria-label',uiText('Permitir editar ficheiros · Revisor ')+(index+1));});addButton.disabled=controls.length>=4;};
  const addButton=this.button(uiText('＋ Outro revisor'),()=>{const used=new Set(controls.map(entry=>entry.record.p.value));const state=this.getState();const provider=Object.keys(names).find(id=>!used.has(id)&&state.opinions?.capabilities[id]?.available&&state.providers[id]?.models?.length);add(provider?{provider}:undefined);});this.dialog.append(addButton);
  const previous=automaticParticipants(current);for(const pref of previous.length?previous:[this.preferences()[0]])add(pref&&{...pref,allowWrite:current?pref.allowWrite===true:false});
  const focus=this.field(this.dialog,uiText('Instruções adicionais / foco'),'textarea');focus.rows=2;focus.value=current?.focus||'';
  const delivery=this.field(this.dialog,uiText('Enviar pareceres ao principal'));delivery.parentElement.classList.add('review-delivery');this.options(delivery,[{value:'always',label:uiText('Enviar sempre')},{value:'necessary',label:uiText('Enviar apenas se necessário')},{value:'manual',label:uiText('Envio manual')}],automaticReturnMode(current));delivery.dataset.tip=uiText('Se necessário: cada revisor decide com justificação. Só os recomendados seguem automaticamente. Os restantes ficam separados e podem ser enviados manualmente.');
  this.dialog.append(node('p','opinion-caption',uiText('Em «Enviar apenas se necessário», cada revisor indica se encontrou um erro, risco ou melhoria relevante que justifique nova avaliação. Só os pareceres recomendados seguem automaticamente. Os restantes continuam visíveis e enviáveis à mão. Decisões inválidas ou em falta ficam pendentes, sem aprovação implícita. Cada revisor usa a sua conta/quota. A revisão de código exige alterações de ficheiros observadas.')));
  const submit=this.button(uiText('Aplicar'),async()=>{submit.disabled=true;try{if(this.getKey()!==key)throw Error(uiText('A conversa mudou. Abre novamente as opções.'));const participants=controls.map(({record,write})=>({...record.read(),allowWrite:write.checked}));if(trigger.value!=='off'&&!participants.length)throw Error(uiText('Escolhe pelo menos um revisor.'));const config=trigger.value==='off'?null:{trigger:trigger.value,scope:scope.value,participants,returnMode:delivery.value,focus:focus.value};if(target&&(config===null||config.scope==='conversation'))await this.api('/api/conversations/'+target.id+'/review-policy',{config});this.automaticDrafts.set(key,config);this.dialog.close();await this.refreshState();this.renderAutomatic();}catch(e){this.error(e.message);}finally{submit.disabled=false;}},'primary-button');this.dialog.append(submit);this.dialog.showModal();
 }
 incorporate(batch,jobIds){const target=this.getTarget();if(!target||target.group!==batch.groupId&&target.id!==batch.groupId){this.toast(uiText('Abre a conversa de origem para incorporar estes pareceres.'));return;}if(batch.jobs.some(active)){this.toast(uiText('Aguarda os outros pareceres ou interrompe-os antes de enviar.'));return;}
  this.header(uiText('Enviar à conversa'));this.errorBox=null;this.dialog.append(node('p','opinion-caption',uiText`Os ${jobIds.length} resultados selecionados serão enviados ao ${names[target.provider]}, mantendo as escolhas da conversa. O modelo avaliará as sugestões; não há implementação automática.`));const comment=this.field(this.dialog,uiText('Comentário opcional'),'textarea');comment.rows=3;comment.maxLength=4000;comment.placeholder=uiText('Ex.: avalia estes pareceres e melhora o plano.');const requestId=crypto.randomUUID();const submit=this.button(uiText('Enviar ao ')+names[target.provider],async()=>{
   submit.disabled=true;try{const current=this.getTarget();if(current?.id!==target.id)throw Error(uiText('A conversa mudou. Fecha e escolhe novamente.'));const settings=this.getSettings();const result=await this.api('/api/conversations/'+target.id+'/opinion-incorporate',{jobIds,comment:comment.value,requestId,settings});if(!result.accepted)throw Error(uiText('O envio anterior está ')+result.status+uiText('; não foi reenviado.'));this.dialog.close();await this.refreshState();}
   catch(error){this.error(error.message);await this.refreshState().catch(()=>{});}finally{submit.disabled=false;}
  },'primary-button');this.dialog.append(submit);this.dialog.showModal();}
}
