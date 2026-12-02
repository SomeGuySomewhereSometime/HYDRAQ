import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,rm,symlink,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ComposerDrafts,PersistentDraftMap} from '../public/drafts.js';
import {HydraqBackups} from '../lib/backups.mjs';
import {collectInbox,collectDeliverables} from '../public/work-hub.js';
const storage=()=>{const data=new Map();return {get length(){return data.size;},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v))};};
test('concurrent tabs keep independent drafts, guarded clears and legacy tombstones',()=>{
 const s=storage();s.setItem('hydraq.drafts.v1',JSON.stringify({version:1,entries:[['chat:legacy',{text:'legacy'}]]}));
 const a=new ComposerDrafts(s),b=new ComposerDrafts(s);a.save('chat:a','A',{kind:'send'},'/a');b.save('chat:b','B',null,'/b');
 const fresh=new ComposerDrafts(s);assert.equal(fresh.get('chat:a').text,'A');assert.equal(fresh.get('chat:b').text,'B');
 a.clear('chat:legacy','legacy');assert.equal(b.get('chat:legacy').text,'');assert.equal(new ComposerDrafts(s).get('chat:legacy').text,'');
 a.save('chat:a','A revised',null,'/a');b.clear('chat:a','A');assert.equal(a.get('chat:a').text,'A revised');
 const x=new PersistentDraftMap('settings',s),y=new PersistentDraftMap('settings',s);x.set('one',{model:'a'});y.set('two',{model:'b'});assert.equal(new PersistentDraftMap('settings',s).size,2);
});
async function fixture(t){const dir=await mkdtemp(path.join(tmpdir(),'hydraq-backup-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));const value={version:1,conversations:[{id:randomUUID(),updatedAt:new Date().toISOString(),messages:[{text:'Original'}]}]};await writeFile(path.join(dir,'state.json'),JSON.stringify(value));return {dir,value,backups:new HydraqBackups(dir)};}
test('backup preview requires exact confirmation, restores once and preserves previous snapshot',async t=>{
 const {dir,value,backups}=await fixture(t);const original=await backups.create();assert.equal((await stat(path.join(dir,'backups',original.id+'.json'))).mode&0o777,0o600);
 const newer=structuredClone(value);newer.conversations[0].messages[0].text='Newer';await writeFile(path.join(dir,'state.json'),JSON.stringify(newer));
 const preview=await backups.preview({id:original.id});assert.equal(preview.replacing,1);
 await assert.rejects(backups.restore({id:original.id,confirmation:'wrong'}),/mudaram/);
 await backups.restore({id:original.id,confirmation:preview.confirmation});const applied=await backups.applyPending();assert.equal(applied.restored,true);
 assert.deepEqual(JSON.parse(await readFile(path.join(dir,'state.json'))),value);assert.deepEqual((await backups.export(applied.safetyId)).files['state.json'],newer);assert.equal(await backups.applyPending(),null);
});
test('backup refuses path traversal, symlinks, active work and changed preview state',async t=>{
 const {dir,value,backups}=await fixture(t);const saved=await backups.create();const blob=await backups.export(saved.id);blob.files['../bad.json']=value;await assert.rejects(backups.preview({backup:blob}),/âmbito/);
 const preview=await backups.preview({id:saved.id});await backups.restore({id:saved.id,confirmation:preview.confirmation});value.conversations[0].messages.push({text:'later'});await writeFile(path.join(dir,'state.json'),JSON.stringify(value));assert.deepEqual(await backups.applyPending(),{aborted:true});
 await mkdir(path.join(dir,'other'));await symlink(path.join(dir,'other'),path.join(dir,'project-memory'));await assert.rejects(backups.create(),/inválida/);
 const busy=new HydraqBackups(dir,{hub:{workScopes:()=>[{}]}});await assert.rejects(busy.create(),/trabalho/);
});
test('inbox and deliverables use observed provenance, never filenames invented in prose',()=>{
 const c={id:'c',title:'Task',provider:'codex',status:'uncertain',messages:[{id:'m',role:'assistant',text:'created fake.txt'}],turns:[{id:'t',status:'uncertain',facts:{files:['real.txt']}}],items:[]};
 const state={conversations:[c],approvals:[{id:'a',conversationId:'c',method:'tool/requestUserInput'}]};
 assert.equal(collectInbox(state).length,2);const out=collectDeliverables(state,{conversationId:'c'});assert.equal(out.length,1);assert.equal(out[0].name,'real.txt');
});

test('local backup preserves original history while export hides recognized credentials',async t=>{
 const {dir,value,backups}=await fixture(t);value.conversations[0].apiKey='synthetic-private-key';await writeFile(path.join(dir,'state.json'),JSON.stringify(value));
 const saved=await backups.create();assert.equal((await backups.export(saved.id)).files['state.json'].conversations[0].apiKey,'synthetic-private-key');
 assert.equal((await backups.exportDownload(saved.id)).files['state.json'].conversations[0].apiKey,undefined);
});
test('backup HTTP endpoints require local authentication and preview confirmation',async t=>{
 const {EventEmitter}=await import('node:events');const {createHttpServer}=await import('../lib/http.mjs');const {dir}=await fixture(t);
 const hub=Object.assign(new EventEmitter(),{projects:{directory:dir},snapshot:()=>({}),workScopes:()=>[],context:{queues:new Map()},clients:{},providerSettings:{},claudex:{endpoint(){}},collaboration:{clients:{},endpoint(){}},dual:{}});
 const server=createHttpServer({hydraq:hub,publicDir:path.resolve('public')});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeStreams();server.closeAllConnections();server.close();});
 const base='http://127.0.0.1:'+server.address().port;
 assert.equal((await fetch(base+'/api/backups')).status,403);
 const {token}=await(await fetch(base+'/api/bootstrap',{headers:{'X-HYDRAQ-Bootstrap':'1'}})).json();const headers={'X-HYDRAQ-Token':token,'Content-Type':'application/json'};
 const post=(route,body,extra={})=>fetch(base+route,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
 assert.equal((await post('/api/backups',{}, {Origin:'https://foreign.example'})).status,403);
 const created=await post('/api/backups',{});assert.equal(created.status,200);const saved=await created.json();
 const exported=await fetch(base+'/api/backups/'+saved.id,{headers});assert.equal(exported.status,200);
 const preview=await(await post('/api/backups/preview',{id:saved.id})).json();
 assert.equal((await post('/api/backups/restore',{id:saved.id,confirmation:'wrong'})).status,409);
 assert.equal((await post('/api/backups/restore',{id:saved.id,confirmation:preview.confirmation})).status,200);
 assert.equal((await post('/api/backups/restore',{cancel:true})).status,200);
 for(const module of ['request-options.js','work-hub.js','backups.js','i18n-work-en.js'])assert.equal((await fetch(base+'/'+module)).status,200,module);
});

test('backup restores archived opinions and receipts with the main history',async t=>{
 const {dir,backups}=await fixture(t);const group=randomUUID(),id=randomUUID();const folder=path.join(dir,'opinions/archive/batches',group);await mkdir(folder,{recursive:true});
 const name='20261111000000000-'+id+'.json',record={version:1,kind:'batches',groupId:group,record:{id,jobs:[]}};await writeFile(path.join(folder,name),JSON.stringify(record));
 await mkdir(path.join(dir,'opinions/archive/receipts/jobs'),{recursive:true});const receipt='a'.repeat(64)+'.json';const ref={kind:'batches',groupId:group,name};await writeFile(path.join(dir,'opinions/archive/receipts/jobs',receipt),JSON.stringify(ref));
 const saved=await backups.create();await rm(path.join(folder,name));const preview=await backups.preview({id:saved.id});await backups.restore({id:saved.id,confirmation:preview.confirmation});await backups.applyPending();
 assert.deepEqual(JSON.parse(await readFile(path.join(folder,name))),record);assert.deepEqual((await backups.export(saved.id)).files['opinions/archive/receipts/jobs/'+receipt],ref);
});
