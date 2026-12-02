// Local disposable review instance. No original clients or credentials are used.
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Providers} from '../lib/providers.mjs';
import {OpinionClient} from '../test/fixtures/opinion-client.mjs';
import {createHttpServer} from '../lib/http.mjs';
const directory=await mkdtemp(path.join(tmpdir(),'hydraq-ui-review-'));
class Client extends OpinionClient {
 async persist(){await writeFile(this.dataDir+'/state.json',JSON.stringify({version:1,conversations:this.conversations}));}
 async send(...args){const result=await super.send(...args);return result;}
}
const names=['codex','claude','antigravity','cursor','opencode'];
const clients=Object.fromEntries(names.map(id=>[id,new Client(id,id==='codex'?directory:path.join(directory,id))]));
clients.codex.models.push({id:'test-alternate',name:'Modelo alternativo',efforts:['low','high'],defaultEffort:'low',free:true});
const collab=Object.fromEntries([['principal','codex'],['executor','cursor'],['reviewer','claude']].map(([role,id])=>[role,new Client(id,path.join(directory,'collaboration',role))]));
const hub=new Providers({dataDir:directory,defaultCwd:directory,clients,collaborationClients:collab,git:async()=>[]});
await hub.load();await hub.connectAll();
const a=await hub.create({provider:'codex',cwd:directory,model:'test',effort:'low',sandbox:'read-only'});
await hub.send(a.id,'Rever o exemplo sem alterar ficheiros','review-seed');await new Promise(r=>setTimeout(r,120));
const c=clients.codex.conversation(a.id);c.title='Revisão de exemplo';c.turns[0].facts={files:['example.txt']};c.messages.at(-1).text='## Resultado\nA análise está concluída.\n\n- Ficheiro observado: example.txt\n- Nenhuma alteração necessária.';
const b=await hub.create({provider:'claude',cwd:directory+'/second',model:'test',effort:'low',sandbox:'plan'});const other=clients.claude.conversation(b.id);other.title='Exemplo por confirmar';other.status='uncertain';other.error='Resultado de teste por confirmar.';
await hub.clients.codex.persist();await hub.clients.claude.persist();
const server=createHttpServer({hydraq:hub,publicDir:path.resolve('public')});await new Promise(r=>server.listen(4327,'127.0.0.1',r));
console.log(JSON.stringify({url:'http://127.0.0.1:4327',pid:process.pid,directory}));
let closing=false;async function close(){if(closing)return;closing=true;server.closeStreams();server.closeAllConnections();server.close();await hub.close();process.exit();}process.on('SIGINT',close);process.on('SIGTERM',close);
