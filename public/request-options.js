import { t } from './i18n.js';
import { PersistentDraftMap } from './drafts.js';
const node = (tag, text, cls) => { const e=document.createElement(tag); if(text)e.textContent=text;if(cls)e.className=cls;return e; };
export const builtInProfiles = () => [
  {id:'analyse',name:t('Analisar sem alterar'),description:t('Um agente, só leitura, sem rede nem MCP externos.'),mode:'normal',permissionPolicy:{profile:'read-only',network:false,externalMcp:false},plan:true},
  {id:'review',name:t('Implementar com revisão'),description:t('Configura o agente e escolhe os revisores antes de enviar.'),mode:'review',permissionPolicy:{profile:'project',network:false,externalMcp:false},plan:false},
  {id:'compare',name:t('Comparar propostas'),description:t('Escolhe os participantes do Multi. Nada é enviado ao aplicar.'),mode:'dual',plan:true},
];
export class WorkProfiles {
  constructor({host,capture,apply,summary,busy,toast}) {
    Object.assign(this,{capture,apply,summary,busy,toast});
    this.saved=new PersistentDraftMap('hydraq.work-profiles.v1');
    const details = node('details', null, 'work-profiles');
    details.id = 'work-profiles';
    details.append(node('summary', t('Perfis de trabalho')));
    const profiles=node('div',null,'work-presets');
    const label=node('label',t('Perfil de trabalho'));this.select=node('select');this.select.setAttribute('aria-label',t('Perfil de trabalho'));label.append(this.select);
    this.description=node('p');this.description.setAttribute('aria-live','polite');
    this.applyButton=this.button(t('Aplicar perfil'),async()=>{const profile=this.profiles.find(p=>p.id===this.select.value);if(!profile)return;this.applyButton.disabled=true;try{await apply(structuredClone(profile));this.update();}catch(e){toast(e.message);}finally{this.applyButton.disabled=busy();}});
    this.saveButton=this.button(t('Guardar perfil atual…'),()=>this.saveDialog());
    this.removeButton=this.button(t('Remover perfil'),()=>{this.saved.delete(this.select.value);this.refreshProfiles();});
    profiles.append(label,this.applyButton,this.saveButton,this.removeButton,this.description);
    this.select.addEventListener('change',()=>this.preview());
    details.append(profiles);
    host.append(details);
    this.refreshProfiles();
  }
  button(text,fn){const b=node('button',text,'secondary-button');b.type='button';b.addEventListener('click',fn);return b;}
  refreshProfiles(){this.profiles=[...builtInProfiles(),...[...this.saved].map(([id,p])=>({...p,id,custom:true}))];this.select.replaceChildren(...this.profiles.map(p=>{const o=node('option',p.name);o.value=p.id;return o;}));this.preview();}
  preview(){const p=this.profiles.find(p=>p.id===this.select.value);this.description.textContent=p?.description||'';this.removeButton.hidden=!p?.custom;}
  update(){this.applyButton.disabled=this.saveButton.disabled=this.busy();}
  saveDialog(){
    if(this.busy())return;
    const dialog=node('dialog',null,'work-profile-dialog');dialog.setAttribute('aria-label',t('Guardar perfil de trabalho'));
    const title=node('h2',t('Guardar perfil de trabalho')),label=node('label',t('Nome')),input=node('input');input.maxLength=80;input.required=true;label.append(input);
    const preview=node('p',this.summary()),error=node('p');error.setAttribute('role','alert');
    const capture=this.capture();
    const save=this.button(t('Guardar'),()=>{const name=input.value.trim();if(!name){error.textContent=t('Indica um nome para o perfil.');return;}const id=crypto.randomUUID();this.saved.set(id,{...capture,name,description:preview.textContent});if(this.saved.failed){error.textContent=t('Não foi possível guardar o perfil neste navegador.');return;}this.refreshProfiles();this.select.value=id;this.preview();dialog.close();});
    dialog.append(title,label,preview,node('p',t('Guarda equipa e permissões. Não guarda mensagens, chaves ou autorizações externas.')),error,save,this.button(t('Cancelar'),()=>dialog.close()));
    dialog.addEventListener('close',()=>{dialog.remove();this.saveButton.focus();});document.body.append(dialog);dialog.showModal();input.focus();
  }
}
