export const workEnglish=Object.fromEntries(`
Aplica este perfil Multi numa nova conversa com o cliente guardado.|Apply this Multi profile in a new conversation with the saved client.
As cópias locais preservam o histórico integral. A exportação oculta segredos reconhecidos, mas pode conter informação privada das conversas.|Local backups preserve the full history. Exports hide recognized secrets, but may contain private conversation information.
Analisar sem alterar|Analyse without changes
Um agente, só leitura, sem rede nem MCP externos.|One agent, read only, without network or external MCP.
Implementar com revisão|Implement with review
Configura o agente e escolhe os revisores antes de enviar.|Configure the agent and choose reviewers before sending.
Comparar propostas|Compare proposals
Escolhe os participantes do Multi. Nada é enviado ao aplicar.|Choose the Multi participants. Applying does not send a request.
A carregar…|Loading…
Perfis de trabalho|Work profiles
Perfil de trabalho|Work profile
Aplicar perfil|Apply profile
Guardar perfil atual…|Save current profile…
Remover perfil|Remove profile
Guardar perfil de trabalho|Save work profile
Indica um nome para o perfil.|Enter a profile name.
Não foi possível guardar o perfil neste navegador.|Could not save the profile in this browser.
Guarda equipa e permissões. Não guarda mensagens, chaves ou autorizações externas.|Saves team and permissions. Does not save messages, keys or external authorisations.
Autorização|Approval
Pausa ou interrupção|Paused or interrupted
Imagem|Image
Observado|Observed
Alteração registada|Recorded change
Anexada ao pedido|Attached to request
Capturada no teste|Captured in test
Registado|Recorded
Pendências|Needs attention
Entregáveis|Deliverables
Tipo|Type
Não foi possível carregar os detalhes.|Could not load details.
Nenhum registo encontrado.|No records found.
Abrir origem|Open source
{0} registos|{0} records
{0} decisões pendentes|{0} pending decisions
Cópias de segurança|Backups
Guarda histórico, projetos, memórias e equipas. Não inclui ficheiros de credenciais, ficheiros dos projetos, anexos, sessões nativas, rascunhos, preferências deste navegador ou conversas de voz da mascote.|Saves history, projects, memories and teams. Excludes credential files, project files, attachments, native sessions, drafts, browser preferences and mascot voice conversations.
Cópias locais disponíveis|Local backups available
Ainda não há cópias.|No backups yet.
Existem cópias ilegíveis; os originais foram preservados.|Some backups are unreadable; originals were preserved.
Recuperação: |Recovery: 
Cancelar recuperação|Cancel recovery
conversas|conversations
projetos|projects
memórias|memories
Exportar|Export
Pré-visualizar recuperação|Preview recovery
Rever recuperação|Review recovery
Ficheiros internos a substituir|Internal files to replace
A recuperação substitui estes dados no próximo arranque do servidor. Será guardada uma cópia anterior. Se os dados mudarem entretanto, a recuperação é cancelada. Não volta a executar pedidos.|Recovery replaces these records on the next server start. A previous copy is kept. If records change meanwhile, recovery is cancelled. Requests are never replayed.
Confirmo a substituição do histórico e configuração apresentados.|I confirm replacement of the displayed history and configuration.
Agendar recuperação|Schedule recovery
Recuperação agendada. Fecha o servidor e volta a abri-lo para aplicar.|Recovery scheduled. Stop and restart the server to apply it.
A cópia excede 128 MB.|The backup exceeds 128 MB.
Ver cópias|View backups
Criar cópia agora|Create backup now
Importar cópia…|Import backup…
pending|pending
applying|applying
completed|completed
aborted|cancelled
Equipa e local de trabalho|Team and workspace
Opções avançadas|Advanced options
MCP: {0} · {1}|MCP: {0} · {1}
MCP: falta escolher servidores|MCP: choose servers
MCP: falta autorização|MCP: authorisation required
MCP desligado|MCP off
{0} turnos por participante|{0} turns per participant
{0} min ativos|{0} active min
Proteções: {0} · {1}|Limits: {0} · {1}
Implementadores: {0}|Implementers: {0}
Semanal|Weekly
Semanal · Opus|Weekly · Opus
Semanal · Sonnet|Weekly · Sonnet
Semanal · aplicações OAuth|Weekly · OAuth apps
Semanal · modelos incluídos|Weekly · included models
↻ Atualizar|↻ Refresh
A atualizar…|Refreshing…
Atualizar agora|Refresh now
Consulta os grupos em «Todos os clientes e modelos».|See groups under “All clients and models”.
A consultar os limites…|Checking limits…
Limites por confirmar. Atualiza para consultar.|Limits unavailable. Refresh to check.
Cliente desligado|Client disconnected
Consulta falhou · dados anteriores|Refresh failed · previous data
Dados por atualizar|Data needs refreshing
{0} · {1} · {2}: {3} livre|{0} · {1} · {2}: {3} available
Pouca quota|Low quota
Valor anterior|Previous value
predefinido|default
Raciocínio: {0}|Reasoning: {0}
predefinido: {0}|default: {0}
Entrada: {0}|Input: {0}
Contexto: {0} tokens|Context: {0} tokens
Cliente desligado. Os valores anteriores podem estar desatualizados.|Client disconnected. Previous values may be out of date.
Quotas: {0}|Quotas: {0}
valores anteriores|previous values
5 horas|5 hours
{0} minutos|{0} minutes
Limite|Limit
livre|available
imagens|images
texto|text
Pedido concluído|Request completed
Pesquisar em todas as conversas|Search all conversations
Título, projeto ou mensagem|Title, project or message
Termos de pesquisa|Search terms
outro cliente|another client
Aguarda pelo fim do trabalho antes de aplicar um perfil.|Wait for work to finish before applying a profile.
Aplica perfis guardados numa conversa sem Multi ativo.|Apply saved profiles in a conversation without active Multi.
Escolhe Codex, Claude ou Antigravity para aplicar só leitura protegida.|Choose Codex, Claude or Antigravity for protected read-only access.
O cliente ou modelo guardado não está disponível. Revê as opções.|The saved client or model is unavailable. Review the options.
Não é possível mudar de cliente nesta conversa.|Cannot change the client in this conversation.
A equipa guardada está indisponível. Escolhe os participantes novamente.|The saved team is unavailable. Choose participants again.
Perfil preparado. Confirma as opções antes de enviar.|Profile prepared. Check options before sending.
Com revisão|With review
Um agente|One agent
Pasta automática|Automatic folder
Trabalhar com um agente|Work with one agent
Comparar respostas|Compare responses
Pedir uma revisão|Request a review
Construir em equipa|Build as a team
`.trim().split('\n').map(line=>{const at=line.indexOf('|');return [line.slice(0,at),line.slice(at+1)];}));
