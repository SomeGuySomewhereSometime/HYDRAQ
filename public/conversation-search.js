import { t as uiText } from './i18n.js';

export const normalizeSearch = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt');
const dateFor = (m,c) => m.createdAt || m.at || c.updatedAt || '';
const titleFor = c => c.organization?.title || c.title || uiText('Conversa');
const filePaths = c => [
 ...(c.items || []).filter(i=>i.type==='fileChange' && !i.permissionDenied && !i.denied && i.status!=='declined').flatMap(i=>[i.path,...(i.changes||[]).map(change=>change.path)]),
 ...(c.turns || []).filter(t=>!t.internal).flatMap(t=>t.facts?.files || [])
].filter(path=>typeof path==='string');
export function searchConversations(conversations,{query='',provider='',projectId='',since='',file='',projects=[]}={}){
 const words=normalizeSearch(query).trim().split(/\s+/).filter(Boolean), results=[], hits=new Set();
 const matches = body => words.every(word=>body.includes(word));
 const projectNames = new Map(projects.map(p=>[p.id,p.name]));
 const fileQuery=normalizeSearch(file).trim();
 for(const c of conversations){
  if(c.internal || c.visibility==='internal' || (provider&&c.provider!==provider) || (projectId&&(c.organization?.projectId||'loose')!==projectId)) continue;
  if(fileQuery && !filePaths(c).some(path=>normalizeSearch(path).includes(fileQuery))) continue;
  const title=titleFor(c), project=projectNames.get(c.organization?.projectId), date=c.updatedAt || c.createdAt || '';
  const origin={conversationId:c.id,title,provider:c.provider,project};
  const key=c.group || c.id;
  if(words.length && (!since || date.slice(0,10)>=since)) {
   const titleMatch=matches(normalizeSearch(title)), projectMatch=project && matches(normalizeSearch(project));
   if(titleMatch || projectMatch) {
    const hit={...origin,kind:titleMatch?'title':'project',date,excerpt:titleMatch?title:project};
    const old=hits.has(key) && results.findIndex(r=>(r.kind==='title'||r.kind==='project') && r.group===key);
    if(!hits.has(key)) { results.push({...hit,group:key}); hits.add(key); }
    else if(old>=0 && date>results[old].date) results[old]={...hit,group:key};
   }
  }
  for(const m of c.messages || []){
   if(m.internal || typeof m.text!=='string'||!m.text.trim()) continue;
   const date=dateFor(m,c); if(since&&date.slice(0,10)<since) continue;
   const body=normalizeSearch(m.text); if(!matches(body)) continue;
   // Resolve the normalized match back to original offsets for decomposed accents.
   const offset=words.length?body.indexOf(words[0]):0;
   let consumed=0, original=0;
   if(offset>80) for(const character of m.text) {
    if(consumed>=offset-80) break;
    consumed+=normalizeSearch(character).length; original+=character.length;
   }
   const excerpt=(original?'…':'')+m.text.slice(original,original+300)+(m.text.length>original+300?'…':'');
   results.push({...origin,kind:'message',date,excerpt,messageId:m.id,turnId:m.turnId || c.turns?.find(t=>m.requestId && t.requestId===m.requestId)?.id});
  }
 }
 return results.sort((a,b)=>(a.kind==='message')-(b.kind==='message') || b.date.localeCompare(a.date));
}
