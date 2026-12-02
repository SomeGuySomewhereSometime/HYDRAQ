import { locale } from './i18n.js';
export function mountBackups(host,{api,toast,t}) {
  const el=(tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;return e;};
  const button=(text,action)=>{const e=el('button',text);e.type='button';e.className='secondary-button';e.onclick=()=>Promise.resolve().then(action).catch(error=>toast(error.message));return e;};
  host.append(el('h3',t('Cópias de segurança')),el('p',t('Guarda histórico, projetos, memórias e equipas. Não inclui ficheiros de credenciais, ficheiros dos projetos, anexos, sessões nativas, rascunhos, preferências deste navegador ou conversas de voz da mascote.')));
  host.append(el('p',t('As cópias locais preservam o histórico integral. A exportação oculta segredos reconhecidos, mas pode conter informação privada das conversas.')));
  const status=el('p'),list=el('div'),actions=el('div');status.setAttribute('role','status');actions.className='backup-actions';host.append(actions,status,list);
  let loading=false;
  async function refresh(){if(loading)return;loading=true;status.textContent=t('A carregar…');try{const data=await api('/api/backups');list.replaceChildren();status.textContent=data.backups.length?t('Cópias locais disponíveis'):t('Ainda não há cópias.');
    if(data.unavailable.length)status.textContent+=' '+t('Existem cópias ilegíveis; os originais foram preservados.');
    if(data.recovery){const p=el('p',t('Recuperação: ')+t(data.recovery.phase));list.append(p);if(data.recovery.phase==='pending')list.append(button(t('Cancelar recuperação'),async()=>{await api('/api/backups/restore',{cancel:true});await refresh();}));}
    for(const b of data.backups){const row=el('div');row.className='backup-row';row.append(el('strong',new Date(b.createdAt).toLocaleString(locale())),el('p',`${b.conversations} ${t('conversas')} · ${b.projects} ${t('projetos')} · ${b.memories} ${t('memórias')}`),button(t('Exportar'),async()=>download(await api('/api/backups/'+b.id))),button(t('Pré-visualizar recuperação'),()=>preview({id:b.id})));list.append(row);}
  }catch(error){status.textContent=error.message;}finally{loading=false;}}
  function download(data){const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='hydraq-backup-'+data.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  async function preview(input){const result=await api('/api/backups/preview',input);const dialog=el('dialog');dialog.className='project-dialog';dialog.setAttribute('aria-label',t('Rever recuperação'));
    const form=el('div');form.className='project-form';dialog.append(form);
    form.append(el('h2',t('Rever recuperação')),el('p',`${result.conversations} ${t('conversas')} · ${result.projects} ${t('projetos')} · ${result.memories} ${t('memórias')}`),el('p',`${t('Ficheiros internos a substituir')}: ${result.replacing} · ${t('Adicionar')}: ${result.adding} · ${t('Remover')}: ${result.removing}`),el('p',t('A recuperação substitui estes dados no próximo arranque do servidor. Será guardada uma cópia anterior. Se os dados mudarem entretanto, a recuperação é cancelada. Não volta a executar pedidos.')));
    const confirmation=el('label'),check=el('input');check.type='checkbox';confirmation.append(check,document.createTextNode(t('Confirmo a substituição do histórico e configuração apresentados.')));const err=el('p');err.setAttribute('role','alert');
    const restore=button(t('Agendar recuperação'),async()=>{restore.disabled=true;try{await api('/api/backups/restore',{...input,confirmation:result.confirmation});dialog.close();await refresh();toast(t('Recuperação agendada. Fecha o servidor e volta a abri-lo para aplicar.'));}catch(e){err.textContent=e.message;restore.disabled=!check.checked;}});restore.disabled=true;check.onchange=()=>restore.disabled=!check.checked;
    form.append(confirmation,err,restore,button(t('Cancelar'),()=>dialog.close()));dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
  }
  const input=el('input');input.type='file';input.accept='.json,application/json';input.hidden=true;input.onchange=async()=>{try{const file=input.files[0];if(!file)return;if(file.size>128*1024*1024)throw Error(t('A cópia excede 128 MB.'));await preview({backup:JSON.parse(await file.text())});}catch(e){toast(e.message);}finally{input.value='';}};
  actions.append(button(t('Ver cópias'),refresh),button(t('Criar cópia agora'),async()=>{await api('/api/backups',{});await refresh();}),button(t('Importar cópia…'),()=>input.click()),input);
  // Listing is explicit; opening settings never writes backup metadata.
  return {refresh};
}
