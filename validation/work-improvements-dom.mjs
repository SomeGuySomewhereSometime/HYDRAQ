// DOM integration tests only: no browser, layout engine or original agent client.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire,registerHooks} from 'node:module';
registerHooks({resolve(specifier,context,next){if(specifier.endsWith('/work-locks.js'))return {url:new URL('../lib/work-locks.mjs',import.meta.url).href,shortCircuit:true};return next(specifier,context);}});
const require=createRequire(process.env.HYDRAQ_DOM_PACKAGE || '/tmp/hydraq-dom-validation/package.json');const {JSDOM,VirtualConsole}=require('jsdom');
const errors=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));
const url=process.env.HYDRAQ_TEST_URL||'http://127.0.0.1:4327';const nativeFetch=globalThis.fetch;
const initial=await(await nativeFetch(url+'/api/bootstrap',{headers:{'X-HYDRAQ-Bootstrap':'1'}})).json();
const seed=initial.state.conversations.find(c=>c.title==='Revisão de exemplo');assert.ok(seed);
const dom=new JSDOM(await readFile(new URL('../public/index.html',import.meta.url),'utf8'),{url,pretendToBeVisual:true,virtualConsole:vc});const w=dom.window;
w.localStorage.setItem('hydraq.conversation',seed.id);
w.localStorage.setItem('hydraq.work-profiles.v1:entry:multi-regression',JSON.stringify({value:{name:'Multi regression',mode:'dual',provider:'claude',model:'test',effort:'low',plan:true,permissionPolicy:{profile:'read-only',network:false,externalMcp:false},members:[{provider:'codex',model:'test',effort:'low'},{provider:'claude',model:'test',effort:'low'}],principal:'a',principalProvider:'codex'}}));
w.matchMedia=q=>({matches:false,media:q,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLElement.prototype.scrollTo=function(){};
w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
for(const key of ['window','document','localStorage','sessionStorage','navigator','location','history','Event','CustomEvent','Element','HTMLElement','MutationObserver','DOMParser','Node','getComputedStyle'])Object.defineProperty(globalThis,key,{configurable:true,value:key==='window'?w:w[key]});
globalThis.matchMedia=w.matchMedia;globalThis.addEventListener=w.addEventListener.bind(w);globalThis.dispatchEvent=w.dispatchEvent.bind(w);globalThis.innerWidth=1440;globalThis.innerHeight=900;globalThis.requestAnimationFrame=w.requestAnimationFrame.bind(w);globalThis.cancelAnimationFrame=w.cancelAnimationFrame.bind(w);globalThis.CSS={escape:s=>String(s).replace(/["\\]/g,'\\$&')};
globalThis.ResizeObserver=class{observe(){}disconnect(){}};globalThis.IntersectionObserver=class{observe(){}unobserve(){}disconnect(){}};
globalThis.fetch=(route,options)=>nativeFetch(new URL(route,url),options);
class Events extends w.EventTarget{static CLOSED=2;constructor(route){super();Events.latest=this;this.readyState=1;this.controller=new AbortController();this.run(route);}close(){this.readyState=2;this.controller.abort();}async run(route){try{const response=await fetch(route,{signal:this.controller.signal});const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();let buffer='';while(this.readyState!==2){const chunk=await reader.read();if(chunk.done)break;buffer+=chunk.value;let at;while((at=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,at);buffer=buffer.slice(at+2);const event=/event: (.*)/.exec(block)?.[1],data=/data: (.*)/.exec(block)?.[1];if(event)this.dispatchEvent(new w.MessageEvent(event,{data}));}}}catch(e){if(e.name!=='AbortError'){errors.push(e.message);this.onerror?.();}}}}
globalThis.EventSource=Events;
const delay=ms=>new Promise(r=>setTimeout(r,ms));const $=s=>document.querySelector(s);const clickText=(root,text)=>{const b=[...root.querySelectorAll('button')].find(x=>x.textContent===text);assert.ok(b,text);b.click();};
try{
 await import('../public/app.js');await delay(800);assert.deepEqual(errors,[]);
 const streamState=structuredClone(initial.state);const owner=streamState.conversations.find(c=>c.id===seed.id);const answer=owner.messages.at(-1);answer.streaming=true;answer.text='Streaming first';streamState.stateRevision+=100;
 Events.latest.dispatchEvent(new w.MessageEvent('state',{data:JSON.stringify(streamState)}));await delay(160);
 const article=$(`[data-message-id="${answer.id}"]`),userArticle=$('#messages .message.user');assert.ok(article);
 answer.text='Streaming second';streamState.stateRevision++;Events.latest.dispatchEvent(new w.MessageEvent('state',{data:JSON.stringify(streamState)}));await delay(160);
 assert.equal($(`[data-message-id="${answer.id}"]`),article,'streaming keeps the article');assert.equal($('#messages .message.user'),userArticle);assert.ok(article.textContent.includes('Streaming second'));
 let copied;Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});article.querySelector('.copy-message').click();await delay(20);assert.equal(copied,'Streaming second');
 const controls = $('#composer .composer-footer .composer-controls');
 for (const id of ['provider','model','effort','attach-image','dual-targets','dual-toggle','hydra-chip']) {
   assert.ok(controls.querySelector('#' + id), `${id} belongs in the chat bar`);
 }
 assert.equal($('#model').closest('details'), null, 'the chat model picker needs no disclosure');
 assert.ok($('#composer > #agent-dock'));
 assert.ok($('.topbar > #handoff-box'));
 assert.ok($('#inspector #mode-panel #permission-controls'));
 assert.ok($('#inspector #mode-panel #inspector-terminal'));
 assert.equal($('#mode-setup .mode-normal').hidden, false);
 assert.equal($('#inspector #settings-details .next-request').hidden, false);
 assert.ok($('#inspector #settings-details .next-request #work-profiles'));
 assert.equal($('#work-profiles').open, false);
 const changeModel = (selector, value) => {
   const model = $(selector);
   model.value = value;
   model.dispatchEvent(new w.Event('change', {bubbles: true}));
 };
 changeModel('#model', 'test-alternate');
 assert.equal($('#next-model').value, 'test-alternate', 'chat updates the side settings');
 changeModel('#next-model', 'test');
 assert.equal($('#model').value, 'test', 'side settings update the chat bar');
 assert.ok($('#work-inbox').textContent.includes('1'));
 $('#work-inbox').click();assert.ok($('.work-hub').open);assert.ok($('.work-hub-results').textContent.includes('Exemplo por confirmar'));$('.work-hub').close();
 $('#work-deliverables').click();assert.ok($('.work-hub-results').textContent.includes('example.txt'));$('.work-hub').close();
 $('#settings-details').open=true;$('#work-profiles').open=true;clickText($('.work-presets'),'Apply profile');await delay(250);assert.equal($('#permission-controls [data-profile]').value,'read-only');
 clickText($('.work-presets'),'Save current profile…');$('.work-profile-dialog input').value='Local test profile';clickText($('.work-profile-dialog'),'Save');assert.ok([...$('.work-presets select').options].some(o=>o.text==='Local test profile'));
 // Applying a saved profile prepares controls without sending a request.
 clickText($('.work-presets'),'Apply profile');await delay(200);assert.equal($('#permission-controls [data-profile]').value,'read-only');
 $('#prompt').value='Draft kept';$('#prompt').dispatchEvent(new w.Event('input',{bubbles:true}));assert.ok([...Array(localStorage.length)].map((_,i)=>localStorage.key(i)).some(k=>k.startsWith('hydraq.drafts.v1:entry:')));
 $('#project-search').value='Rever';$('#search-content').click();assert.ok($('.conversation-search-results').textContent.includes('Rever o exemplo'));$('.project-dialog[open]')?.close();
 $('#settings-details').open=true;clickText($('#backup-settings'),'Create backup now');await delay(700);assert.ok($('#backup-settings').textContent.includes('Local backups available'),$('#backup-settings').textContent+' / '+$('#toast').textContent);
 clickText($('#backup-settings'),'Preview recovery');await delay(500);assert.ok([...document.querySelectorAll('dialog[open]')].some(d=>d.textContent.includes('Review recovery')));const recovery=[...document.querySelectorAll('dialog[open]')].find(d=>d.textContent.includes('Review recovery'));assert.ok([...recovery.querySelectorAll('button')].find(b=>b.textContent==='Schedule recovery').disabled);recovery.close();
 $('#tab-claudex').click();await delay(200);assert.ok($('.cx-advanced'));assert.equal($('.cx-advanced').open,false);assert.ok($('#cx-externalServers').parentElement.hidden);assert.equal($('.cx-composer').nextSibling,$('.cx-settings'));
 $('#tab-conversations').click();$('#new-chat').click();$('.work-presets select').value='multi-regression';$('.work-presets select').dispatchEvent(new w.Event('change'));clickText($('.work-presets'),'Apply profile');await delay(250);
 assert.equal($('#mode-panel').dataset.mode,'dual',$('#toast').textContent);assert.ok($('#agent-dock [data-agent="codex"] .agent-pill-principal'),'saved principal stays Codex when Claude is shown');
 assert.deepEqual(errors,[]);console.log('PASS: app boot, chat bar and side settings, bidirectional model selection, inbox, deliverables, read-only preset, saved profile, Multi principal, streaming node identity/copy, draft, search, backup create/preview and Hydra disclosure (DOM, not visual).');
 process.exit(0);
}catch(error){console.error(error);console.error('DOM errors',errors);process.exit(1);}
