# Antigravity: acesso, ACP e diagnóstico

Verificado em 2026-12-02 (`agy 1.5.22`). O adaptador usa o CLI oficial `agy` sem alterar a conta nem a configuração global (`~/.gemini/antigravity-cli/settings.json`):

- **Chat Normal:** usa `agy acp` (JSON-RPC por stdio) com aprovações nativas na própria conversa (`/api/respond`), alternância de modelo/raciocínio/modo via `session/set_config_option` e retoma direta do mesmo ID nativo (`session/resume` / `session/load`).
- **Multi, Hydra e pareceres internos:** mantêm `agy --input-format stream-json --output-format stream-json --disable-slash-commands` com `--settings` por processo (nunca escrito na configuração global).

## Condições publicadas (Cláusula 6 dos Termos Google)

Revisto em 2026-12-02 nos [Termos do Antigravity](https://antigravity.google/terms) e na [FAQ oficial](https://www.antigravity.google/docs/faq/):

- A atualização da Cláusula 6 passou a autorizar expressamente a utilização da CLI oficial não modificada (`agy`) em modo headless (`agy -p`) e através das interfaces suportadas pelo próprio CLI (como `agy acp` e `stream-json`) a partir de outro orquestrador, usando a autenticação gerida pelo próprio `agy`.
- Continuam proibidos a extração ou reutilização de tokens OAuth fora do CLI oficial, proxies de credenciais, agregação de contas (pooling) e contornar limites de utilização. Em caso de violação, as medidas aplicam-se ao acesso Antigravity/Gemini CLI, sem afetar o resto da conta Google.
- O HYDRAQ continua a não ler nem copiar credenciais Google, recusa arrancar com `useG1Credits: true` ou modelos personalizados fora do catálogo nativo e não configura API paga.

## Continuidade entre headless, ACP e terminal

Confirmado empiricamente com `agy 1.5.22` (e na suíte simulada):

- Uma sessão criada em `stream-json` (por exemplo em Multi) é retomada com o **mesmo ID nativo** em `agy acp` no chat Normal, mantém memória entre trocas de modelo (incluindo entre Gemini e Claude) e volta a `stream-json` ou ao terminal original (`agy --conversation <ID>`) com os turnos decodificáveis na base SQLite da conversa.
- Se um ID nativo não existir (`-32002` em ACP ou `conversation "..." not found` em `stream-json`), o HYDRAQ falha de imediato, preserva o ID e nunca cria uma conversa substituta em silêncio.
- Se uma retoma ACP falhar por incompatibilidade de transporte **antes de enviar o pedido**, o HYDRAQ preserva o mesmo ID nativo em `stream-json` com diagnóstico explícito (`acp-fallback`). Depois de iniciada a entrega (`delivery: 'sending'`), um turno sem confirmação fica `uncertain` e nunca é reenviado automaticamente.
- Se o modelo guardado na conversa deixar de existir no catálogo atual de `agy models`, o envio é recusado antes de lançar o processo e pede nova seleção (sem substituição silenciosa).

## Aprovações nativas em ACP e isolamento `bwrap`

- `agy acp` não aceita a flag `--settings`. Se a configuração global do utilizador tiver `toolPermission: "always-proceed"`, o `agy acp` aprovaria ferramentas sem perguntar.
- Para garantir aprovações interativas sem alterar `~/.gemini/antigravity-cli/settings.json`, a HYDRAQ aplica no seu hook `PreToolUse` por conversa (`acpInteractivePolicy`) a decisão `force_ask` às ações que escrevem, correm comandos ou acedem fora do projeto. O `agy acp` emite então `session/request_permission`, apresentado na interface de aprovações já existente do HYDRAQ.
- O adaptador expõe apenas opções pontuais (`allow_once` e `reject_once`), filtrando aprovações persistentes (`allow_always`): permitir uma ação vale apenas para essa execução e não altera a configuração global.
- **AppArmor vs `bwrap` (Ubuntu):** `agy --sandbox` / `proceed-in-sandbox` falha em kernels com `kernel.apparmor_restrict_unprivileged_userns = 1`, degradando para execução sem sandbox. O isolamento verificado da HYDRAQ usa `/usr/bin/bwrap --unshare-all` dentro do hook `PreToolUse` (com a flag `--sandbox` omitida nos turnos protegidos para evitar userns aninhados).
- Para **Só leitura** (`read-only`) e **Projeto confinado** (`project`), o adaptador executa uma verificação prévia de isolamento (`commandSandboxProblem`) antes de enviar; se `bwrap` não estiver disponível, recusa o turno protegido antes de mutar o histórico. Em `stream-json`, envia também `--settings` por processo (`toolPermission: "request-review"`, `allowNonWorkspaceAccess: false`, `permissions.allow: ["command(/usr/bin/bwrap)", ...]`).

## O que os avisos significam

| Aviso | Evidência utilizada | Comportamento |
|---|---|---|
| Ferramenta recusada | Resultado nativo de ferramenta, factos de recusa ou diagnóstico explícito em stderr | Distingue recusa pela política/hook (`policy-denied`) de indisponibilidade de aprovação em headless (`approval-unavailable`). A ação não é apresentada como executada; uma resposta válida mantém-se com aviso. |
| Quota ou limite | Código de quota/limite ou mensagem explícita no erro nativo ou stderr | Mostra a evidência e qualquer prazo nela comunicado. Não calcula quota restante nem assume que um erro de capacidade é quota. |
| Sem resposta | Pedido terminado sem texto de resposta | Um resultado nativo SUCCESS vazio passa a falhado. Recusas observadas continuam identificadas à parte, sem afirmar que causaram a ausência de resposta. |
| Sem atividade | Silêncio prolongado sem eventos do processo | Respeita ferramentas em curso (`inProgress`) e aprovações pendentes (`waiting`); só sinaliza/termina como `uncertain` sem reenvio quando o processo fica totalmente mudo. |
| Fallback de transporte | Retoma ACP rejeitada antes do envio | Indica que a mesma conversa seguiu em `stream-json` preservando o ID nativo. |

Na conversa, o diagnóstico acompanha a última mensagem do pedido; se não houver resposta, aparece junto da pergunta. Nos pareceres, os tipos de aviso são visíveis mesmo com o cartão fechado. Os detalhes podem ser expandidos; segredos conhecidos são filtrados e a evidência pode ser abreviada com indicação.

Em processos reutilizados, os diagnósticos de stderr são separados por pedido; os avisos anteriores não são atribuídos ao pedido seguinte. No regresso do terminal, erros do fornecedor (`step_type 17`), checkpoints conhecidos (`23`, `90`, `98`, `101`) e passos desconhecidos continuam a ser tratados de forma conservadora, sem inventar conclusões nem descartar texto.
