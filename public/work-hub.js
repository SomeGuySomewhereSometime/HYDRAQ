import { t as uiText } from './i18n.js';

const problem = {paused:'paused', interrupted:'paused', limited:'paused', uncertain:'uncertain', failed:'failed'};
const label = {
 decision:()=>uiText('Decisão pendente'), approval:()=>uiText('Autorização'), question:()=>uiText('Pergunta'),
 paused:()=>uiText('Pausa ou interrupção'), uncertain:()=>uiText('Por confirmar'), failed:()=>uiText('Falhou'),
 normal:()=>uiText('Normal'), multi:()=> 'Multi', hydra:()=> 'Hydra', collaboration:()=>uiText('Colaboração'),
 file:()=>uiText('Ficheiro'), plan:()=>uiText('Plano'), image:()=>uiText('Imagem'), git:()=> 'Git',
 observed:()=>uiText('Observado'), changed:()=>uiText('Alteração registada'), attached:()=>uiText('Anexada ao pedido'),
 captured:()=>uiText('Capturada no teste'), recorded:()=>uiText('Registado'), checkpoint:()=>uiText('Ponto de segurança Git')
};
const text = key => label[key]?.() || key;
const title = c => c.organization?.title || c.title || uiText('Conversa');
const nativeKey = c => c.organization?.projectId || '';
const sortRows = rows => rows.sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')));
const internalConversation = c => c.internal || c.visibility === 'internal';
const base = (mode, task, projectId, conversationId) => ({
 title: title(task), projectId: projectId || '', date: task.updatedAt || '',
 route: {mode, ...(conversationId ? {conversationId} : {taskId:task.id})}
});

export function collectInbox(state = {}) {
 const conversations = state.conversations || [], rows = [];
 const multi = new Set((state.dual?.records || []).map(r=>r.groupId));
 const hydra = new Map((state.claudex?.records || []).flatMap(r=>Object.values(r.members || {}).map(m=>[m.conversationId,r])));
 const owners = new Map(conversations.map(c=>[c.id,c]));
 const addProblem = (source, status, detail) => {
  if(problem[status]) rows.push({...source, kind:problem[status], status, detail});
 };
 for (const c of conversations) {
  if (internalConversation(c) || hydra.has(c.id)) continue;
  const source = base(multi.has(c.group)?'multi':'normal',c,nativeKey(c),c.id);
  const turn = c.turns?.at(-1);
  addProblem({...source, provider:c.provider, route:{...source.route,turnId:turn?.id}},c.status,c.error);
 }
 for (const request of state.approvals || []) {
  const c = owners.get(request.conversationId), task = hydra.get(request.conversationId);
  if (!c && !task || request.params?.serverName?.startsWith('hydraq_col_')) continue;
  if (!task && internalConversation(c)) continue;
  const source = task ? base('hydra',task,task.projectId) : base(multi.has(c.group)?'multi':'normal',c,nativeKey(c),c.id);
  const question = /ask_question|requestUserInput|elicitation/i.test(request.method || '') || request.params?.toolName === 'AskUserQuestion';
  rows.push({...source, provider:c?.provider, kind:question?'question':'approval', status:'decision',
   date:request.at || source.date, detail:request.params?.title || request.params?.toolCall?.title || request.params?.displayName,
   route:{...source.route, approvalId:request.id, turnId:request.params?.turnId}});
 }
 for (const task of state.claudex?.records || []) {
  const source = base('hydra',task,task.projectId);
  addProblem(source,task.status,task.error || task.pauseReason);
 }
 for (const task of state.collaboration?.sessions || []) {
  const source = base('collaboration',task,task.projectId);
  if (task.pendingDecisions) rows.push({...source, kind:'decision', status:'decision', count:task.pendingDecisions});
  addProblem(source,task.status,task.error);
 }
 return sortRows(rows);
}

export function collectDeliverables(state = {}, scope = {}, detail = null) {
 const conversations = state.conversations || [], rows = [];
 const active = conversations.find(c=>c.id===scope.conversationId);
 const task = scope.hydraId ? state.claudex?.records?.find(r=>r.id===scope.hydraId) :
  scope.collaborationId ? state.collaboration?.sessions?.find(r=>r.id===scope.collaborationId) : null;
 const multi = active && state.dual?.records?.some(r=>r.groupId===active.group);
 const taskSource = task && base(scope.hydraId?'hydra':'collaboration',task,task.projectId);
 const memberIds = new Set(Object.values(task?.members || {}).map(m=>m.conversationId));
 const chosen = taskSource
  ? scope.hydraId ? conversations.filter(c=>memberIds.has(c.id)) : []
  : active ? conversations.filter(c=>!internalConversation(c) && (active.group ? c.group===active.group : c.id===active.id)) : [];
 for (const c of chosen) {
  const source = taskSource || base(multi?'multi':'normal',c,nativeKey(c),c.id);
  const add = (kind,name,status,turn,extra={}) => {
   if (typeof name !== 'string' || !name.trim()) return;
   const {itemId,messageId,date,...metadata}=extra;
   rows.push({...source, ...metadata, kind, name, status, provider:c.provider, date:date || turn?.completedAt || source.date,
    route:{...source.route, turnId:turn?.id, itemId, messageId}});
  };
  const turns = new Map((c.turns || []).map(turn=>[turn.id,turn]));
  const observed = new Map();
  const recordFile = (path,status,turn,item) => {
   if (typeof path !== 'string' || !path.trim()) return;
   const key = JSON.stringify([turn?.id,path]);
   const old = observed.get(key);
   if (!old || old.status !== 'changed' && status==='changed') observed.set(key,{path,status,turn,item});
  };
  for (const item of c.items || []) {
   if (item.type !== 'fileChange' || item.permissionDenied || item.denied || item.status==='declined') continue;
   const turn=turns.get(item.turnId);
   if (turn?.internal && !taskSource) continue;
   for (const change of item.changes || []) recordFile(change.path,item.status==='completed'?'changed':'observed',turn,item);
  }
  for (const turn of turns.values()) {
   if (turn.internal && !taskSource) continue;
   for (const path of turn.facts?.files || []) recordFile(path,'changed',turn);
   for (const fact of Object.values(turn.actionFacts || {})) {
    if (fact.type==='fileChange' && !fact.declined) for (const path of fact.files || []) recordFile(path,fact.status==='completed'?'changed':'observed',turn);
   }
   for (const doc of turn.planDocuments || []) if (doc.id) add('plan',doc.name || text('plan'),doc.fileError?'failed':doc.approvalStatus || doc.status || 'recorded',turn,{documentId:doc.id,documentOwnerId:c.id,date:doc.createdAt});
   if (turn.plan?.length && !turn.planDocuments?.length) add('plan',text('plan'),turn.status || 'recorded',turn);
  }
  for (const {path,status,turn,item} of observed.values()) add('file',path,status,turn,{itemId:item?.id,date:item?.at});
  for (const m of c.messages || []) {
   if (m.internal && !taskSource) continue;
   for (const a of m.attachments || []) if(a.id && a.mimeType?.startsWith('image/')) add('image',a.name,m.role==='user'?'attached':'recorded',turns.get(m.turnId),{messageId:m.id,date:m.at});
  }
 }
 if (taskSource && detail?.id===task.id && scope.hydraId) {
  const add = (kind,name,status,date) => rows.push({...taskSource,kind,name,status,date:date || taskSource.date});
  if (detail.gitCheckpoint?.commit) add('git',detail.gitCheckpoint.commit,'checkpoint');
  for (const test of detail.workflow?.tests || []) for (const a of test.artifacts || []) if (a.id && a.name) add('image',a.name,'captured',test.at);
  for (const file of detail.workspace?.applied?.files || []) if(typeof file==='string') add('file',file,'changed',detail.workspace.applied.at);
  if (detail.workflow?.steps?.length && detail.workflow.authorized) add('plan',text('plan'),'recorded');
 }
 if (taskSource && detail?.id===task.id && scope.collaborationId) {
  for(const job of detail.jobs||[])for(const file of job.facts?.files||[])if(typeof file==='string')rows.push({...taskSource,kind:'file',name:file,status:'changed',date:job.completedAt||taskSource.date});
  for (const cycle of detail.cycles || []) for (const response of cycle.principalResponses || []) {
   if (response.plan?.length) rows.push({...taskSource,kind:'plan',name:text('plan'),status:response.status || 'recorded'});
  }
 }
 return sortRows(rows);
}

const node = (tag,cls,value) => {
 const el=document.createElement(tag);
 if(cls) el.className=cls;
 if(value!==undefined) el.textContent=value;
 return el;
};
const button = (value,action) => {
 const b=node('button','secondary-button',value); b.type='button'; b.addEventListener('click',action); return b;
};
const option = (select,value,name) => {
 const o=node('option','',name); o.value=value; select.append(o);
};

export class WorkHubUI {
 constructor({inboxTrigger,deliverablesTrigger,getState,navigate,openPlan,loadTask}) {
  Object.assign(this,{inboxTrigger,deliverablesTrigger,getState,navigate,openPlan,loadTask});
  this.scope={}; this.version=0; this.visibleCount=50;
  this.dialog=node('dialog','project-dialog work-hub'); this.dialog.setAttribute('aria-labelledby','work-hub-title');
  const heading=node('div','project-dialog-heading');
  this.heading=node('h2'); this.heading.id='work-hub-title';
  heading.append(this.heading,button(uiText('Fechar'),()=>this.dialog.close()));
  this.body=node('div','project-form work-hub-body'); this.filters=node('div','work-hub-filters');
  this.results=node('div','work-hub-results'); this.summary=node('p','work-hub-summary');this.summary.setAttribute('role','status');
  this.body.append(this.filters,this.summary,this.results);this.dialog.append(heading,this.body);
  document.body.append(this.dialog);
  this.dialog.addEventListener('close',()=>{this.version++;this.trigger?.focus();});
  inboxTrigger?.addEventListener('click',()=>this.open('inbox'));
  deliverablesTrigger?.addEventListener('click',()=>this.open('deliverables'));
 }
 update(scope={}) {
  this.scope=scope;
  const state=this.getState() || {};
  const {conversations, approvals, dual, claudex, collaboration}=state;
  const inputs=[conversations,approvals,dual,claudex,collaboration];
  const same=this.inputs?.every((value,i)=>value===inputs[i]);
  this.inputs=inputs;
  if (!same) this.inbox=collectInbox(state);
  if (this.inboxTrigger) {
   const decisions=this.inbox.filter(r=>r.status==='decision').reduce((n,r)=>n+(r.count||1),0);
   this.inboxTrigger.textContent=uiText('Pendências')+(this.inbox.length?' · '+(this.inbox.length+decisions-this.inbox.filter(r=>r.status==='decision').length):'');
   this.inboxTrigger.dataset.decisions=String(decisions);
  }
  if (this.deliverablesTrigger) this.deliverablesTrigger.disabled=!(scope.conversationId || scope.hydraId || scope.collaborationId);
  if(this.dialog.open && !same) this.render();
 }
 async open(view) {
  this.view=view; this.visibleCount=50; this.detail=null; this.detailError='';this.lastRender='';
  this.trigger=view==='inbox'?this.inboxTrigger:this.deliverablesTrigger;
  this.heading.textContent=view==='inbox'?uiText('Pendências'):uiText('Entregáveis');
  this.filters.replaceChildren(); this.controls={};
  const add=(key,label,options)=>{
   const field=node('label','',label),select=node('select');option(select,'',uiText('Todos'));
   for (const [id,name] of options) option(select,id,name);
   select.addEventListener('change',()=>{this.visibleCount=50;this.render();});
   field.append(select);this.filters.append(field);this.controls[key]=select;
  };
  const state=this.getState() || {};
  if(view==='inbox') {
   add('project',uiText('Projeto'),[['loose',uiText('Sem projeto')],...(state.projectCatalog?.projects || []).map(p=>[p.id,p.name])]);
   add('mode',uiText('Modo'),['normal','multi','hydra','collaboration'].map(k=>[k,text(k)]));
   add('kind',uiText('Tipo'),['decision','paused','uncertain','failed'].map(k=>[k,text(k)]));
  } else add('kind',uiText('Tipo'),['file','plan','image','git'].map(k=>[k,text(k)]));
  this.openScope={...this.scope};
  if(!this.dialog.open) this.dialog.showModal();
  this.filters.querySelector('select')?.focus();
  const {hydraId,collaborationId}=this.openScope, version=++this.version;
  this.loading=Boolean(view==='deliverables' && this.loadTask && (hydraId || collaborationId));
  this.render();
  if(this.loading) {
   try {
    const result=await this.loadTask({mode:hydraId?'hydra':'collaboration',taskId:hydraId || collaborationId});
    if(version===this.version && this.dialog.open) this.detail=result;
   } catch(error) {
    if(version===this.version && this.dialog.open) this.detailError=error?.message || uiText('Não foi possível carregar os detalhes.');
   } finally {
    if(version===this.version && this.dialog.open) { this.loading=false; this.render(); }
   }
  }
 }
 render() {
  const state=this.getState() || {}, projects=state.projectCatalog?.projects || [];
  const inbox=this.view==='inbox', query=Object.fromEntries(Object.entries(this.controls).map(([k,v])=>[k,v.value]));
  const rows=(inbox?this.inbox || collectInbox(state):collectDeliverables(state,this.openScope,this.detail)).filter(r=>
   (!query.project || query.project===(r.projectId||'loose')) && (!query.mode || query.mode===r.route.mode) &&
   (!query.kind || query.kind===(inbox?problem[r.status] || r.status:r.kind)));
  const visible=rows.slice(0,this.visibleCount);
  const signature=JSON.stringify([visible,rows.length,this.loading,this.detailError,projects.map(p=>[p.id,p.name])]);
  if(signature===this.lastRender) return;
  this.lastRender=signature;
  this.results.replaceChildren();
  this.summary.textContent=this.loading?uiText('A carregar…'):this.detailError || (rows.length ? uiText`${rows.length} registos` : uiText('Nenhum registo encontrado.'));
  for(const row of visible) {
   const card=node('article','work-hub-row'), project=projects.find(p=>p.id===row.projectId)?.name || uiText('Sem projeto');
   const provenance=[project,text(row.route.mode),row.provider,row.date?.slice(0,10)].filter(Boolean);
   card.append(node('strong','',inbox?row.title:row.name),node('small','',[text(row.kind),row.status!==row.kind && row.status!=='decision'?text(row.status):'',...provenance].filter(Boolean).join(' · ')));
   if(!inbox) card.append(node('p','',row.title));
   if(row.count) card.append(node('p','',uiText`${row.count} decisões pendentes`));
   if(row.detail) card.append(node('p','',row.detail));
   const actions=node('div','work-hub-actions');
   actions.append(button(uiText('Abrir origem'),()=>{this.dialog.close();this.navigate(row.route);}));
   if(row.documentId && this.openPlan) actions.append(button(uiText('Abrir ficheiro do plano'),()=>{this.dialog.close();this.openPlan(row.documentOwnerId,row.documentId);}));
   card.append(actions); this.results.append(card);
  }
  if(rows.length>visible.length) this.results.append(button(uiText('Mostrar mais'),()=>{this.visibleCount+=50;this.render();this.results.children[visible.length]?.querySelector('button')?.focus();}));
 }
}
