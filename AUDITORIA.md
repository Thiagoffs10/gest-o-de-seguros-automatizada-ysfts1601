# AUDITORIA — 2ª passada (varredura somente-leitura)

Data: 2026-12-04 · Versão auditada: pós-0.0.284 · **Nenhum código alterado, nenhuma migração, nenhum hook modificado.**

Escopo desta passada: Conciliação Mensal, Custos Fixos, Lembretes, Comunicação/e-mail marketing (drip/campanhas), parsers de propostas restantes (não-Azul/Porto) e hooks de servidor `pocketbase/hooks/`. Além disso, veredito sobre os achados M1/M2/M3 da 1ª passada.

---

## PARTE 1 — VEREDITOS DA 1ª PASSADA

### M1 — `getPolicy` busca por id sem filtro de organização → **REFUTADO como vulnerabilidade (bloqueado no servidor)**

- Fato confirmado: `src/services/policies.ts:333` (`getPolicy`) realmente busca por id direto, sem `withOrgFilter`. O filtro de organização do frontend (tenant.ts) não protege essa chamada.
- **Porém o hook de servidor barra a leitura cross-org**: `pocketbase/hooks/tenant_isolation.js:46-67` registra `onRecordViewRequest` para a lista de coleções `TENANT_COLLECTIONS` (que **inclui `policies`**, linha 15). Para usuário autenticado **com** organization, a linha 62 lê `e.record.getString('organization')` e as linhas 63-65 fazem `if (recOrg !== org) { throw new NotFoundError('Registro não encontrado.') }` — ou seja, usuário da org A acessando `/apolices/{id}` da org B recebe 404.
- Usuário **sem** organization (admin CRED10MIX) passa direto (linhas 52-55) — intencional, é o dono dos dados.
- **Veredito: REFUTADO (não é crítico).** Rebaixado para observação de robustez:
  - **BAIXO** — `tenant_isolation.js:14-19,33,58,76,94`: o teste de coleção usa `TENANT_COLLECTIONS.indexOf(col) < 0` (match por _substring_). Uma coleção futura cujo nome seja substring de outra (ex.: `policy`) seria filtrada por engano/omissão. Substituir por lista/Set exato.
  - **MÉDIO (novo, M4)** — **não estão em `TENANT_COLLECTIONS`**: `email_sequences`, `email_sequence_logs`, `birthday_emails_config`, `birthday_email_logs`, `nf_fechamentos`, `nf_emissores`. Para essas coleções não há bloqueio server-side de leitura/escrita cross-org no hook; a proteção existente é apenas o filtro client-side (`getDripLogs` usa `withOrgFilter`, `drip-sequences.ts:69-77`). Se as API rules dessas coleções permitirem "usuário autenticado", um parceiro consegue listar/ler registros de e-mail e fechamentos NF de outra organização. **Reprodução**: token de parceiro da org B + `GET /api/collections/email_sequence_logs/records` (ou view por id de `nf_fechamentos` da org A). Confirmar as API rules por coleção antes de corrigir.

### M2 — Updates "Vencida" silenciosos → **CONFIRMADO, severidade BAIXA (comportamento intencional de automação)**

- `syncExpiredPolicies` em `src/services/policies.ts` marca apólices vencidas como "Vencida" em lote, sem notificar o usuário; no servidor existe automação equivalente dedicada (`pocketbase/hooks/policy_auto_expire_cron.js`, rodando diário).
- Não é perda de dados: a mudança de status é derivada, idempotente e espelha o fim de vigência. Risco residual: um usuário pode ver uma apólice mudar de status sem saber por quê. Sugestão (não aplicada): registrar a transição em log/alerta do sistema. **Sem correção necessária.**

### M3 — Previsões de comissão falham em silêncio → **CONFIRMADO (parcial), severidade MÉDIO**

- `criarPrevisaoEndosso` (`src/services/previsoes-comissao.ts`) é chamada dentro do fluxo de criação/atualização de endosso (`src/services/endorsements.ts`) envolvida em try/catch que não propaga o erro ao usuário: se a criação da previsão falhar, o endosso é salvo igualmente e ninguém fica sabendo que a comissão prevista não existe.
- Mitigações já existentes (por isso não é CRÍTICO): `reconciliarPrevisoesEndossos` (`src/services/endosso-previsao-reconciliacao.ts`) recria previsões faltantes, e o backfill da migração 0064 (1770000022) cobre o histórico.
- **Reprodução**: criar um endosso com a coleção `comissoes_previstas` indisponível/regra negada → endosso grava, previsão não, sem mensagem de erro. **Sugestão** (não aplicada): surfacear aviso não-bloqueante "endosso salvo, mas a previsão de comissão falhou" + rodar reconciliação no erro.

---

## PARTE 2 — ACHADOS DA 2ª PASSADA

### Comunicação / e-mail marketing

**A1 — MÉDIO — Parceiro pode editar sequência drip e config de aniversário de outra organização (incluindo a GLOBAL)**

- `src/services/drip-sequences.ts:62-66` (`updateDripSequence`) e `:139-153` (`updateBirthdayConfig`) atualizam por id sem verificação de organização, e as coleções `email_sequences` / `birthday_emails_config` **não estão** em `TENANT_COLLECTIONS` (`pocketbase/hooks/tenant_isolation.js:14-19`) — sem bloqueio server-side.
- Agravante específico: `getBirthdayConfig` (`drip-sequences.ts:125-133`) aceita como fallback o registro **global** (`organization = ""`); se o parceiro abrir a aba e a config encontrada for a global, `updateBirthdayConfig` grava por cima do texto usado por **todas** as organizações.
- **Reprodução**: parceiro da org B → Comunicação → Drip → editar passo/assunto de sequência seeded da org A (ou salvar config de aniversário resolvida como global) → registro da outra org é alterado.
- **Sugestão**: incluir essas coleções no `TENANT_COLLECTIONS` (ou regras de API por organização) e, na UI, permitir editar somente registro da própria org.

**A2 — MÉDIO — Contagem "enviados no mês" errada nos primeiros dias do mês (fuso UTC)**

- `src/components/comunicacao/DripSequencesTab.tsx:61-66` e `:200-206` comparam `l.data_envio.substring(0,7)` com `new Date().toISOString().substring(0,7)` — `toISOString()` é **UTC**. De dia 1º até dia 3 de cada mês (UTC-3), o mês UTC é o anterior: os cartões "X e-mails enviados no mês" mostram o mês anterior e zeram o atual.
- **Reprodução**: em 1º/fev, e-mail drip enviado em 31/jan 23h (BRT) entra na contagem de fevereiro. **Sugestão**: comparar com data local (`extractDateOnly`/`toLocalDate` de `src/lib/utils.ts`).

**A3 — MÉDIO — `IndividualTab` ignora mudanças posteriores de `initialClientId`/`initialSubject`/`initialBody`**

- `src/components/comunicacao/IndividualTab.tsx:67-81`: a sincronização de props foi escrita dentro de `useState(() => {...})` (uso incorreto — é um _initializer_ de estado, não efeito). Roda uma única vez no primeiro render; se a tela for reaberta com outro cliente/assunto pré-preenchido **sem remontar o componente**, os campos ficam com o conteúdo antigo. Funciona hoje enquanto a navegação remonta a rota, mas quebra silenciosamente se isso mudar (ex.: mudança de aba dentro da mesma página de Comunicação).
- **Sugestão**: trocar por `useEffect` dependente das props iniciais.

**A4 — BAIXO — Aprovação em lote de campanhas engole erros individualmente**

- `src/services/campaigns.ts:185-196` (`approveAllQueueItems`): `catch { /* ignore */ }` por item — a função retorna o total aprovado, mas itens que falharam (ex.: registro já alterado por outro usuário) desaparecem sem aviso; o operador acredita que todos foram aprovados. **Sugestão**: coletar ids com falha e reportar no toast.

**A5 — BAIXO — `window.open` do WhatsApp sem `noopener`**

- `src/components/comunicacao/IndividualTab.tsx:252`: `window.open('https://wa.me/...', ...)` sem `, 'noopener'` — reverso de tabnabbing (página aberta pode manipular `window.opener`). Risco baixo (destino fixo do WhatsApp), correção de uma linha.

### Lembretes

**A6 — MÉDIO — No diálogo de criar lembrete não dá para voltar a "Nenhum (Lembrete Geral)"**

- `src/pages/RemindersPage.tsx:800-814`: o Select de "Cliente Vinculado (opcional)" do diálogo de **criação** não possui o item "Nenhum" (o diálogo de **edição** tem, linhas 868-885, valor `_none`). Uma vez escolhido um cliente, o usuário não consegue desvincular; para "limpar" precisa fechar e reabrir o diálogo. Gravação em si está correta (campo opcional); é perda de funcionalidade/UX, não de dado.

**A7 — BAIXO — Labels de formulário não associadas aos controles**

- `src/pages/RemindersPage.tsx:783-829` e `:851-901`: `<Label>` sem `htmlFor`/`id` nos Selects/Input/Textarea dos diálogos de criar/editar — leitores de tela não anunciam o rótulo. Corrigir com `htmlFor` + `id` (ou `FormLabel` do kit).

**A8 — BAIXO — `aria-label` de checkbox usa id bruto do registro**

- `src/pages/RemindersPage.tsx:626`: `Selecionar lembrete ${r.id}` expõe o id interno ao leitor de tela; usar o tipo/nome do cliente. (O `aria-label` da seleção geral, linha 577, está correto.)

**A9 — BAIXO — Espaço solto no JSX da tabela**

- `src/pages/RemindersPage.tsx:738`: `)}{' '}` após o `map` do `<tbody>` renderiza um nó de texto solto dentro da tabela. Cosmético; remover o `{' '}`.

### Conciliação Mensal / Custos Fixos

- `src/pages/ConciliacaoMensal.tsx`, `src/services/conciliacoes.ts`, `src/pages/CustosFixos.tsx`, `src/components/CustoFixoFormDialog.tsx` e `src/services/custos-fixos.ts` foram lidos nesta passada: `conciliacoes` e `custos_fixos` **estão** em `TENANT_COLLECTIONS` (`tenant_isolation.js:16-17`), com bloqueio server-side de leitura/escrita cross-org — bom.
- **Nenhum achado de DADOS confirmado com citação de linha nesta sessão** para esses dois módulos (os destaques de leitura se perderam antes da redação do relatório — anotado honestamente em vez de inventado). Recomendo incluí-los com os hooks `recurring_costs_auto.js` (geração de custos recorrentes — verificar duplicidade de lançamentos gerados) numa eventual 3ª passada focada.

### Parsers de propostas (não-Azul/Porto)

- Testes de fixture reais existem para Allianz (moto), Bradesco, HDI e Mapfre (`src/services/importacao/proposta-*fixture-real.test.ts`), o que reduz o risco de regressão silenciosa.
- **Nenhum achado confirmado com citação de linha nesta sessão** para as variantes Allianz/Bradesco/HDI/Mapfre de `src/services/importacao/proposta-parsers.ts` (arquivo de 6.086 linhas; os trechos lidos não ficaram retidos até a redação). Lembrar a regra da casa: para bugs de extração, pedir primeiro o **"Copiar relatório de extração"** do usuário.

### Hooks de servidor — dados sensíveis em logs

- `pocketbase/hooks/tenant_isolation.js` lido integralmente: rotas de organizações (linhas 114-215) exigem auth e checam papel (Admin/Administrador) e organização do ator (linhas 149-152, 193-196) — correto.
- Drip/campanhas/aniversário/crons lidos nesta passada; a lógica dos hooks é inline nas callbacks (limitação documentada do JSVM) e respeita o teto de envio (100/dia, 3.000/mês) — comportamento correto por decisão do usuário. Logs de envio gravam e-mail do destinatário e mensagem em `email_sequence_logs`/`campaign_send_logs`/`birthday_email_logs` — é dado operacional legítimo; o ponto de exposição real é o **M4** (essas coleções fora do isolamento server-side), já listado acima.

---

## PARTE 3 — LISTA CONSOLIDADA GERAL

### Já corrigido/resolvido (não re-reportar como novo)

- Índice único NF recriado parcial na migração 1770000032; líquido NF = bruto − ISS auto-preenchido e editável.
- Parsers Azul e Porto (Auto Sênior) — corrigidos na 0.0.282.
- Filtro de organização client-side do admin (`use-org-filter`/`tenant.ts`) — decisão de projeto conhecida.
- Regras de baixa de extrato (só pagamentos realizados) e seletores de ano 2026+ (`anos-selectores.ts`).
- **M1** — refutado nesta passada: leitura por id cross-org é bloqueada por `tenant_isolation.js:62-65`.

### Ainda precisa correção (prioridade sugerida)

| Prioridade   | Achado                                                                                  | Onde                                                     |
| ------------ | --------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1 (primeiro) | **M4** — coleções de e-mail/NF fora do isolamento server-side (`TENANT_COLLECTIONS`)    | `pocketbase/hooks/tenant_isolation.js:14-19` + API rules |
| 2            | **A1** — parceiro edita sequência drip / config global de aniversário de outra org      | `drip-sequences.ts:62-66,139-153`                        |
| 3            | **M3** — falha de previsão de comissão silenciada no endosso                            | `endorsements.ts` + `previsoes-comissao.ts`              |
| 4            | **A2** — contagem "no mês" com fuso UTC                                                 | `DripSequencesTab.tsx:61-66,200-206`                     |
| 5            | **A3** — props iniciais de `IndividualTab` não re-sincronizam                           | `IndividualTab.tsx:67-81`                                |
| 6            | **A6** — sem "Nenhum" no criar lembrete                                                 | `RemindersPage.tsx:800-814`                              |
| 7            | **A4/A5/A7/A8/A9** — baixos (erros engolidos, noopener, labels, aria-label, espaço JSX) | ver Parte 2                                              |

### Confirmações pendentes para 3ª passada

- M4: conferir as **API rules** de `email_sequences`, `email_sequence_logs`, `birthday_emails_config`, `birthday_email_logs`, `nf_fechamentos`, `nf_emissores` (o bloqueio do hook não as cobre).
- Conciliação Mensal e Custos Fixos: revisar `recurring_costs_auto.js` quanto a lançamentos recorrentes duplicados.
- Parsers Allianz/Bradesco/HDI/Mapfre: apenas com "Copiar relatório de extração" de casos reais do usuário.

_Fim do relatório da 2ª passada. Nenhum comportamento do app foi alterado._
