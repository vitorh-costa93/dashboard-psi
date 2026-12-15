# Continuidade — Dashboard Psi

Atualizado: 12/11/2026.

- Objetivo atual: reaplicar ao perfil a resposta cadastral de hoje, já aprovada antes da correção de sincronização. Acesso autenticado obtido e perfil conferido: nome completo e nascimento já coincidem com a resposta; CPF no cadastro vazio e CPF recebido tem apenas 8 dígitos. Reaplicação recusada pela validação, sem gravar identificador incompleto. Falta CPF completo; não afirmar cadastro integral concluído.
- Solução geral publicada anteriormente: aprovação das Informações iniciais atualiza o perfil; identificação no Dashboard usa horário recorrente, sem alterar o histórico das sessões avulsas.
- Complemento: botão “Atualizar perfil” nas respostas cadastrais aprovadas e RPC `reaplicar_cadastro_aprovado`, exclusiva do servidor, valida status/destino/arquivamento e registra autor/data. Campos decifrados somente no servidor; nenhuma credencial ou dado pessoal registrado.
- Arquivos: `api/forms.js`, `index.html`, migration `20261112193332_reapply_approved_registration.sql`, `tests/forms-template.test.js`, `PROJECT_CONTEXT.md`.
- Validação: 162 testes aprovados; scripts da página válidos; migration aplicada; teste SQL transacional com dados fictícios passou (gravação, auditoria e bloqueio de resposta pendente; rollback completo).
- Publicação do complemento: `9438c49` em main e produção READY; botão conferido na página publicada e alias externo confirmado. Tentativa de recuperação por runner foi removida: variáveis sensíveis de produção não são exportáveis; usar o fluxo autenticado da aplicação.
- Próximo passo: perfil aberto no navegador para o usuário informar o CPF completo. Depois conferir/salvar pelo fluxo normal. Os outros campos pessoais equivalentes já conferem. Resposta original preservada; nenhuma alteração aplicada nesta conferência.

## Verificação Vercel e validação de CPF
- Consulta direta confirmou builds READY e nenhum deploy ERROR em 12/11; últimos 30 minutos sem logs/clusters de erro. Build mostrou somente avisos de instalação/configuração. As três execuções antigas de recuperação no GitHub falharam; esse fluxo já foi removido.
- Corrigida a mensagem genérica de aprovação/reaplicação: CPF incompleto agora retorna 422 claro antes de qualquer escrita. Formulário público impede CPF parcial no navegador e na API, sem consumir convite.
- Arquivos adicionais: `api/form.js`, `form.html`, `api/forms.js`, `tests/forms-template.test.js`. Validação: 164 testes aprovados. Publicar e verificar retorno 400 na API pública em produção.

## Fase 1 — Fundação, IA Auto-Atualizável, Sessão/Modais & Formulário Público (23/11/2026)
- **IA auto-atualizável (`lib/ai-models.js`):** Criadas `pickLatestFromList` e `resolveModelFor` (cache 12h via `/v1/models`, escolhendo automaticamente a versão mais nova da família `gpt-*-luna` e `gpt-image-*`, com fallback seguro para `DEFAULT_MODELS` e prioridade para `AI_MODEL_*`). Atualizadas todas as rotas de IA (`api/gemini.js`, `api/post-content.js`, `api/ppt-content.js`, `api/trends.js`, `lib/documents.js`, `lib/aprendizado.js`).
- **Modais próprios e proteção contra perda de texto (`index.html`):** Substituídas todas as 15 chamadas nativas de `alert`/`confirm`/`prompt` por `#app-dialog-overlay` (`appAlert`/`appConfirm`/`appPrompt`). Adicionado `#reauth-modal-overlay` + interceptador de `401` e `encerrarPorInatividade()` sem `location.reload()`, além de rascunho automático do prontuário em `sessionStorage` (`psi_pront_draft`).
- **Formulário público (`form.html`, `api/form.js`):** Adicionado cabeçalho discreto da marca, erro inline no lugar de `alert()` e validação matemática dos dígitos verificadores do CPF antes de consumir o convite.
- **Validação:** `npm test` passou **170/170**. Próximas fases: Fase 2 (Dashboard & CNPJ), Fase 3 (Agenda & Pacientes), Fase 4 (Espaço de criação + correção da logo), Fase 5 (Prontuários & Anamnese PDF), Fase 6 (Documentos PROCV & PSM).

## Fases 2, 3, 4 e 5 — Dashboard, Agenda, Criação, Prontuários & Documentos (23/11/2026)
- **Fase 2 (Dashboard & CNPJ):** Pill de sessão ativa/sincronizado no header (`#header-sync-pill`); tooltips proporcionais nos 5 KPIs; alertas de devedores/renovações clicáveis abrindo o perfil; mapa da agenda clicável para cadastrar paciente no horário (semanal ou quinzenal); filtros *Só em aberto ❌* e *Incluir valores na imagem* + total de `Valor Recebido` no `<tfoot>` e PNG de *Atendimentos — detalhado*; botão *Copiar texto* + coluna *CPF* com cópia rápida em *Notas Fiscais (CNPJ)*.
- **Fase 3 (Agenda & Pacientes):** Migration `20261123150000_pacientes_telefone.sql` aplicada no Supabase remoto (`ALTER TABLE public.pacientes ADD COLUMN IF NOT EXISTS telefone text`); campo Telefone/WhatsApp e botão `💬 WhatsApp` no perfil; CNPJ no modal Novo Paciente; menu `⋯ Mais ações` na toolbar; remarcar (`reschedule_appointment`) e excluir (`delete_appointment`) atendimentos agendados; aviso de alterações não salvas ao sair da aba; coluna Modalidade no histórico de valores.
- **Fase 4 (Espaço de criação):** Correção da logo completa (girassol + nome + CRP) em *Gerar Imagens* via `aplicarLogoAtividade()`; busca por título e paginação (12 em 12) na biblioteca; edição inline de slides em *Gerar Apresentação*; botão *Copiar legenda + hashtags* e reordenação `↑/↓` de fotos em *Posts & Tendências*.
- **Fase 5 (Prontuários & Documentos):** Busca por palavra-chave, paginação (15 em 15) e cards mobile em *Prontuário*; exportação PDF (`export_anamnesis_pdf` / `renderAnamnesePdf`) e comparação entre versões em *Anamnese*; lista de links pendentes (`?include_invites=1`) e botão WhatsApp em *Informações iniciais* / *Anamnese online*; PROCV automático de sessões em *Recibo* e *Declaração de frequência* (`puxarSessoesDocumento`), botão *Duplicar* em *Documentos* e *Visualizar PDF* em *PSM*.
- **Validação:** `npx supabase db push --yes` OK; `npm test` passou **172/172** testes. Publicado em `origin/main`.

## Dashboard Simplificado (26/11/2026)
- **Layout simplificado (`index.html`):** Topo reorganizado em 3 KPIs principais (`Valor Recebido`, `Pacientes (Horas)`, `% Faltas`), seguido dos alertas (`#dashboard-alerts`), linha intermediária com `Histórico | ano atual × ano anterior` (`#chart-hist`) e `Mapa da agenda` (`#agenda-map`), e tabela `Atendimentos — detalhado` / `Notas Fiscais (CNPJ)`.
- **Accordion de análises extras (`#dash-more-analytics`):** Os 2 KPIs secundários (`Ticket médio`, `Retenção 90 dias`) e os 6 painéis extras (`Receita acumulada`, `Sessões Restantes | Pacote`, `Origem da receita`, `Pacientes por...`, `Pacientes em atenção`, `Tempo de acompanhamento`) foram movidos para um `<details>` recolhido abaixo da tabela com re-renderização dos gráficos via `ontoggle`.
- **Validação:** `npm test` passou **173/173** testes (incluindo `tests/agenda-patient-management.test.js`). Publicado em `origin/main`.

## Revisão visual — 01/12/2026
- Ajustados index.html e form.html: tokens, contraste, ícones SVG, áreas de toque, tipografia, movimento reduzido e gráficos. Sem alteração de APIs ou PSM.
- Validação: 173 testes aprovados; inspeção local em 1280 px e 390 px, modal em velocidade reduzida e preferência de movimento reduzido, sem dados privados.
- Publicação: verificar deploy de produção e alias de formulários após o push.
- Próximo passo: acompanhar o uso em produção; planos de React e Google Calendar são assuntos separados.

## Agenda — vigências e recesso (02/12/2026)
- Geração e leitura consideram vigências encerradas que abrangem o mês. Em 15/12/2026, ajuste em `lib/agenda.js` para recesso de 19/12/2026 a 03/01/2027, com atendimento em 18/12 e retorno em 04/01. Testes de limites e ciclo quinzenal em `tests/agenda.test.js`.
- Validação em 15/12: 178 testes passaram. Na base, cinco horários agendados e sem sessão vinculada em cada uma das datas de atendimento e nenhum agendado no recesso.
- Próximo passo: validar estimativa financeira e integração separadamente; valores de cobranças indefinidas precisam de confirmação.

## Dashboard — mapa e saldos (07/12/2026)
- O painel principal alterna entre mapa da agenda e a tabela única de sessões restantes, preservando ordenação e cálculos.
- Validação: 175 testes aprovados; alternância e layout verificados localmente em 1280 e 390 px com dados de exemplo.
- Próximo passo: conferir deploy e alias de produção após o push.

## Dashboard — alinhamento dos painéis (07/12/2026)
- Seletores do histórico e da agenda com a mesma altura; gráfico de histórico ocupa a altura disponível do painel.
- Validação: 175 testes aprovados; layout local em desktop e mobile e expansão do gráfico com painel vizinho preenchido.
- Próximo passo: conferir deploy e alias após publicação.

## Dashboard — altura dos painéis (07/12/2026)
- Painéis principais mantêm altura consistente ao alternar mapa/saldos; tabela rola dentro da área disponível e mapa cabe no mobile.
- Validação: 175 testes aprovados; alternância e rolagem conferidas localmente em 1440, 1024 e 390 px.
- Próximo passo: verificar deploy e alias de produção.

## Mapa da agenda — recorrências vigentes (09/12/2026)
- Mapa e contagem de horários usam apenas a vigência da data atual; cache local da agenda é limpo ao atualizar o dashboard após edição.
- Validação: npm.cmd test, 176 testes aprovados, incluindo mudança de horário no mesmo mês e recorrência futura.
- Próximo passo: verificar deploy e alias.

## Mapa da agenda — acesso a perfis (09/12/2026)
- Horários ocupados abrem o cadastro por ID; compartilhados permitem navegação com confirmação para descartar edição. Vaga quinzenal continua disponível no perfil.
- Validação: 177 testes aprovados; teste específico cobre navegação, cancelamento e vaga.
- Próximo passo: verificar deploy e alias.
