# Auditoria completa do sistema (read-only) — 2026-12-04

Varredura somente-leitura. Nenhum comportamento alterado; nenhum arquivo de código modificado.

## Achados (rascunho em progresso)

### Drip de e-mails (pocketbase/hooks/drip_sequences.js)

**A-1 (CRÍTICO — vazamento entre organizações no envio):** o cron `drip_sequences_daily` e a
rota `/backend/v1/drip/run-now` carregam `clients` e `policies` SEM filtro de organização
(linhas ~177/178 e ~530/531) e enviam e-mails para clientes de QUALQUER org usando sequências
de uma org específica. Cenário: com o piloto multi-tenant ativo, a sequência de "Auto" da
organização parceira dispara e-mails de cross-sell para clientes da CRED10MIX (e vice-versa),
com o rodapé de contato da CRED10MIX. Corrigir filtrando clients/policies por
`seq.getString('organization')`.

**A-2 (MÉDIO — teto diário subestimado):** o teto de 100/dia e 3.000/mês só conta envios de
`campaign_send_logs`; os envios do próprio drip (registrados em `email_sequence_logs`) e os de
aniversário não entram na contagem inicial. Se o drip rodar manualmente após o cron (ou junto
com aniversariantes), a rodada começa do zero e pode exceder o teto combinado com a Resend.
Corrigir somando `email_sequence_logs` (data_envio = hoje, status ENVIADO) à contagem.

**A-3 (MÉDIO — clientes além do 1.000º nunca recebem drip):** `findRecordsByFilter('clients',
..., 1000, 0)` e `policies ... 2000` paginam uma única página sem paginação real. Quando a
base passar de 1.000 clientes com e-mail, os demais ficam fora de TODAS as sequências
silenciosamente. Idem: contagem do teto com limit 200/3500 satura.

**A-4 (BAIXO):** communications criadas pelo drip ficam sem `organization` — parceiro não vê o
histórico de envio do próprio drip na aba de comunicações (logs antigos do drip idem, já
conhecido).

### Campanhas (pocketbase/hooks/campaign_prepare_daily.js / campaign_dispatch_queue.js)

**B-1 (CRÍTICO — vazamento entre organizações):** `campaign_prepare_daily.js` carrega
`clients`, `policies` e `endorsements` de TODAS as orgs (linhas 45–50) e a fila gerada mistura
clientes de outra organização na campanha de uma. O dispatch (campaign_dispatch_queue.js) também
não filtra por org — qualquer e-mail aprovado de qualquer org sai com o remetente/rodapé da
CRED10MIX. Cenário: org parceira cria campanha "Mono Auto", clica "Preparar fila" → fila inclui
clientes da CRED10MIX.
Corrigir: filtrar por `camp.getString('organization')` em clients/policies/queue, e conferir
que campaign_queue/campaign_send_logs tenham campo organization gravado.

**B-2 (MÉDIO — reinício silencioso do ciclo):** em `campaign_prepare_daily.js` (linha ~244),
quando o cliente já completou todos os passos do ciclo, `nextPasso` volta ao passo 1 sem
respeitar a regra documentada ("reinicia só após 2× frequência") — o comentário diz uma coisa,
o código faz outra. Cliente pode receber o passo 1 de novo antes da hora. Cenário: campanha
com 3 passos e frequência 20 dias: no 21º dia após o passo 3 o cliente já re-recebe o passo 1.

**B-3 (MÉDIO — contagem do teto mensal ignora falhas do dia anterior?):** na verdade a contagem
usa `status_envio = 'ENVIADO'` com `data_envio >= 'YYYY-MM-01'` — ok. Porém, `campaign_queue`
items em "ESGOTAMENTO_ESPERA" sem data_programada do dia podem ser disparados por outra rota?
(Não — dispatch é a única rota.) Ponto real: o teto diário conta por `data_envio` (string de
data), e `data_envio` é gravada também por outros fluxos? Verificar: `sendMassEmail` (services/
communications.ts) e envio de aniversariantes NÃO passam pelo dispatch — não contam para o teto
de 100/dia nem 3.000/mês. Se o usuário disparar campanha individual + fila no mesmo dia, o teto
combinado pode estourar. Severidade MÉDIO (depende do volume individual).

**B-4 (BAIXO — anti-repetição cliente×campanha×data incompleta):** a regra de não repetir no
mesmo dia usa `findFirstRecordByFilter` na fila por status AGUARDANDO_APROVACAO/APROVADO/
ESGOTAMENTO_ESPERA + logs com status ENVIADO; se um item da fila for marcado FALHOU com 3
tentativas, o cliente volta a entrar na fila no mesmo dia (novo item AGUARDANDO_APROVACAO) e
pode ser reenfileirado imediatamente. Cenário: Resend fora do ar por 1h → 3 tentativas → FALHOU
→ prepare-daily recria o item → nova tentativa no mesmo dia.

### Isolamento multi-tenant no servidor (pocketbase/hooks/tenant_isolation.js)

**C-1 (CRÍTICO — coleções de e-mail marketing/NF fora da lista):** a lista TENANT*COLLECTIONS
inclui campaign*\* e email_templates, mas NÃO inclui `nf_emissores`, `nf_fechamentos`,
`email_sequences`, `email_sequence_logs` nem `email_sequence_state`. Se essas coleções existem
sem regra de API restritiva, um usuário da org parceira pode listar/editar emissores, fechamentos
de NF e sequências de drip da CRED10MIX pela API (a UI esconde, a API não). Confirmar regras por
coleção e adicioná-las ao hook/lista.

**C-2 (MÉDIO — filtro com interpolação direta):** `params['filter'] = clientFilter ? '(' +
clientFilter + ') && organization = "..."'` reusa o filtro do cliente; PocketBase valida a
linguagem de filtro, mas org é interpolada de dentro do token de auth (não do request) — risco
baixo. Ponto de atenção, não exploração.

**C-3 (MÉDIO — estorno/finance sem conferir org):** `/backend/v1/finance/estorno`
(financial_history_guard.js) valida papel, mas não confere se o recebimento original pertence à
organização do usuário. Usuário de org parceira com id de recebimento da CRED10MIX consegue
estornar valor de outra org (o id precisa ser conhecido, mas é um UUID exposto nas telas?).
Corrigir: conferir organization do recebimento vs auth.

**C-4 (BAIXO — backup/restore sem org):** backup_restore.js restaura registros sem preservar/
atribuir organization — restauração produção pode recriar registros sem org (visíveis só ao
admin) ou misturar orgs.

### Confirmação via schema live (db_describe_object)

**C-1 CONFIRMADO (CRÍTICO):** `email_sequences`, `email_sequence_logs` e `campaign_queue` têm
APENAS regra `@request.auth.id != ''` — qualquer usuário autenticado de qualquer org lê/escreve.
`nf_fechamentos` TEM regras por org (correto), mas `email_sequences`/logs/queue não. O hook
tenant_isolation também não cobre essas coleções. Qualquer usuário da org parceira pode ler
(corpos de e-mail, listas de clientes contactados) e ALTERAR/EXCLUIR sequências e fila da
CRED10MIX via API. Mesma verificação pendente para campaign_automations, campaign_send_logs,
nf_emissores, system_backups.

CONFIRMADO também: `campaign_automations`, `campaign_send_logs` e `email_sequence_state` — todas
só com `@request.auth.id != ''` (qualquer autenticado lê/escreve, cross-org). `nf_emissores` TEM
regras por org (correto). `system_backups` restrita a Admin (correto). Total: 5 coleções de
marketing expostas cross-org (email_sequences, email_sequence_logs, email_sequence_state,
campaign_queue, campaign_automations, campaign_send_logs = 6).

**C-5 (MÉDIO — update em nf_fechamentos permite cross-org pelo admin?):** regra update de
nf_fechamentos: role Admin edita QUALQUER org — ok por decisão; parceiro só edita da própria.
Correto. Porém create permite `organization = @request.auth.organization` — mas não obriga
preenchimento: um parceiro poderia criar com organization vazia? A regra exige que a org do
registro = org do usuário quando tem org; registro com org vazia falha na regra (`organization =
@request.auth.organization` com org vazia do registro ≠ org do usuário). OK.

### Notas Fiscais (src/components/financial/NotasFiscaisTab.tsx)

**NF-1 (MÉDIO — trocar o ANO antes do Mês salta a competência p/ Janeiro):** `competencia` é
"MM/YYYY"; ao trocar o ANO com mês indefinido, `setCompetencia(`${mesStr || '01'}/${v}`)` grava
"01/2027" silenciosamente. Cenário: aba Notas Fiscais → clique direto no Ano → a grade e os
lançamentos passam a mostrar/carregar JANEIRO sem aviso. Arquivo: NotasFiscaisTab.tsx ~971.

**NF-2 (MÉDIO — blurs encadeados disparam upserts paralelos na mesma linha):** todo onBlur
chama handleSalvarLinha (Nº NF, Emissão, Bruto, ISS, Líquido ~1134-1182). TAB rápido pela linha
= um upsert por campo, em paralelo, sem debounce nem fila: com rede lenta, o último blur pode
ser respondido antes do primeiro e o payload antigo (last-write-wins) sobrescrever dados novos.
Repro: digitar Nº NF, Tab→Bruto, digitar, Tab→ISS rápido… ver "salvando…" simultâneo em 2+
campos. savingRows só desabilita o CHECKBOX, não os outros inputs da linha.
Arquivo: NotasFiscaisTab.tsx handleSalvarLinha ~658; guard savingRows parcial.

**NF-3 (BAIXO — "Marcar todos" cria lançamentos zerados):** handleMarcarTodos (~769) faz upsert
em TODAS as linhas visíveis, inclusive sem valor → cria nf_fechamentos com bruto/iss/líquido=0
só para marcar impressão; o total "X lançamento(s)" passa a contar lançamentos vazios.
Repro: competência nova, sem valores, "Marcar todos".

**NF-4 (BAIXO — total não inclui rascunho não salvo):** `totais` (~518) soma só o que já está
no banco; valor digitado e ainda não "blurado" não aparece no total até o save automático.
Transitório, mas o usuário vê o total "atrasado" durante a digitação.

**NF-5 (BAIXO — Enter no checkbox da grade alterna a marcação):** onKeyDown do Checkbox (~1099)
trata Enter como toggle (além do espaço nativo). Navegando por Enter, a nota é marcada sem
querer — e o toggle cria lançamento vazio se a linha não tinha.

### Cálculos financeiros (src/lib/financial-calcs.ts)

**CALC-1 (BAIXO — janela de virada: dias de atraso contados com data UTC):** calculateElapsedDays
sem todayStr usa `new Date().toISOString()` (data UTC). No Brasil (UTC−3), entre 21:00 e 23:59
locais a "data de hoje" já é o dia seguinte → o alerta de comissão +60 dias entra/renova uma
noite antes. Impacto mínimo (1 dia). Arquivo: financial-calcs.ts ~453 (calculateElapsedDays).

**CALC-2 (MÉDIO — "Saldo a receber" zera recebido além do previsto):** computePendingCommissions
(~140) usa `Math.max(0, previsto − recebido)` POR APÓLICE. Se um recebimento foi lançado com
valor maior que o previsto (erro de digitação ou comissão paga integralmente com bônus), o
excedente é escondido — a tela mostra saldo 0, mas o total recebido do período (outra função)
continua contando. Nas telas que somam "previsto − recebido" o excedente desaparece do sistema
(não aparece como sobra nem como alerta). Repro: A Receber → lançar baixa com valor acima da
comissão prevista → o card de saldo não mostra nada, sem nenhum aviso de diferença.
Arquivo: financial-calcs.ts ~156.

**CALC-3 (BAIXO — pendências 60d usa só valor BRUTO):** computePendenciasComissao60 abate
recebimentos pelo valor_bruto e compara com valor_previsto bruto — consistente entre si; ok.
MAS o fallback sem previsões (~609) subtrai ISS da apólice do previsto e compara com bruto
recebido — se a seguradora credita líquido na conta, o saldo nunca zera (sobra o ISS). Cenário:
apólice sem comissao_prevista + baixa pelo valor líquido do extrato → alerta 60d fica eterno.
Arquivo: financial-calcs.ts ~609-619.

### Multi-tenancy no frontend (src/lib/tenant.ts + serviços)

**TEN-1 (CRÍTICO — baixa de extrato cria registros sem organização):** withOrgFilter só filtra
leitura; quem GRAVA é o serviço. Verificar cada create/update: ImportarExtratoModal →
executarBaixaEmLote (extrato-service.ts) cria comissao_recebimentos/communications/recebimentos
legado — se o payload não seta `organization`, o registro nasce órfão: o parceiro nunca vê a
baixa que fez, e a CRED10MIX não vê (registro invisível para ambos — visível só Admin).
Arquivo: extrato-service.ts executarBaixaEmLote; conferir payload de cada create.

**TEN-2 (MÉDIO — filtros dependem do cliente lembrar de chamar withOrgFilter):** cada serviço
aplica o filtro manualmente; qualquer serviço novo esquece. Varredura por collection sem
withOrgFilter: clients.ts getClients USA? Confirmar um a um. Risco: qualquer lista sem filtro
mostra dados de outra org na tela do parceiro.
Arquivo: grep comOrgFilter em services/\*.ts vs lista de serviços.

**TEN-3 (BAIXO — getOrgId do admin 'ALL' pode virar filtro vazio):** com filtro 'ALL' o admin
espera ver tudo; se withOrgFilter trata org 'ALL' como filtro vazio ok, mas se algum serviço
compara org === undefined vs 'ALL' de forma diferente, listas divergem entre telas.
Arquivo: tenant.ts + use-org-filter.tsx.

### Baixa de extrato / recebimentos de comissão (extrato-service.ts, comissao-recebimentos.ts)

**EXT-1 (CONFIRMADO CRÍTICO — baixa em lote grava SEM organização):** createComissaoRecebimento
(comissao-recebimentos.ts ~479) monta o payload SEM `organization`. executarBaixaEmLote e
import_lots/import_rows idem (extrato-service.ts ~397, ~454). Também atualiza `policies`
(~423) e cria recebimentos_legados sem org. Se a API de comissao_recebimentos tiver regra por
org (conferir), o parceiro recebe erro ao baixar; se não tiver, o registro nasce órfão e
com withOrgFilter na leitura ele desaparece: a baixa feita pelo parceiro "sumiu" para ele.
Repro: logar como parceiro → Financeiro → Importar extrato → baixar linha aprovada →
recarregar tela: a linha não volta a aparecer na lista do parceiro.
Arquivo: extrato-service.ts executarBaixaEmLote; comissao-recebimentos.ts createComissaoRecebimento.

**EXT-2 (MÉDIO — reconciliarExtratoComBanco ignora o filtro de org na conferência):**
reconciliarExtratoComBanco (~88) carrega policies, comissoes_previstas, comissao_recebimentos e
recebimentos_legados SEM withOrgFilter (getFullList puro). Para o parceiro isso é só perda de
performance, mas para o ADMIN com seletor de org ativo a conferência cruza com apólices de
outra org — a mesma apólice nº existente em duas orgs casa com a linha do extrato da org
errada. Repro: admin com filtro "CRED10MIX" ativo importa extrato de apólice que só existe na
org parceira → linha casa como APROVADO e baixa na apólice da outra org.
Arquivo: extrato-service.ts ~93-101.

**EXT-3 (MÉDIO — casamento por número sem considerar org):** o mapa policyByApolice
(~107-118) é global: se a mesma proposta nº "123" existir em duas organizações (caso real
quando parceiro e matriz atendem o mesmo cliente), a linha do extrato casa com a PRIMEIRA
apólice encontrada — baixa na apólice da org errada. Relacionado a EXT-2; a correção é filtrar
as buscas por organização antes de montar os mapas.

**EXT-4 (BAIXO — atualização de nº de apólice sobrescreve sem conferir dono):** em
executarBaixaEmLote (~420) o nº da apólice é gravado em p.id sem validar organização —
complementa EXT-2/EXT-3.

### Comissões (comissao-recebimentos.ts)

**COM-1 (MÉDIO — status "Recebida" com baixa parcial acima do previsto):** reconciliar
PASSO 1 (~111): o saldo restante usa Math.max(0, ...) — recebido acima do previsto satura.
Aqui ok. Mas recalcularStatusApolice (~319) marca quitada = bruto >= previsto; se a apólice
tem 2 previsões (endosso) e o usuário lança a baixa da 2ª antes da 1ª (fora de ordem), o
PASSO 1 da reconciliação baixa a PREVISÃO 1 (vínculo direto só quando comissao_prevista
preenchido; baixa manual sem vínculo cai no FIFO do PASSO 3 → baixa a mais antiga). Ok por
desenho. Ponto real: status "Recebida" da previsão só é atualizado quando roda
recalcularStatusApolice — se o recebimento for lançado por outra tela (baixa rápida, estorno),
o status da previsão fica stale até a próxima baixa. Repro: lançar baixa via Conciliação →
verificar aba A Receber: status da parcela não muda até outra ação.
Arquivo: comissao-recebimentos.ts ~334-354.

**COM-2 (BAIXO — idempotência frágil por valor):** gerarIdempotencyHash inclui o VALOR na
chave (apolice+parcela+data+valor). Se a seguradora creditar valor diferente do previsto
(extrato divergente aprovado manualmente), a 2ª importação do MESMO arquivo não reconhece a
baixa anterior (chave diferente) → duplicidade. Repro: importar o mesmo extrato duas vezes
tendo aprovado manualmente a linha divergente na 1ª vez → aparece como nova baixa.
Arquivo: extrato-service.ts gerarIdempotencyHash ~77.

### Parsers de extrato (extrato-parsers.ts) — formatos NÃO recentemente corrigidos

**PXT-1 (CRÍTICO — Porto atribui valores às colunas erradas):** parsePortoSeguro (l.244-252)
assume a ordem "moedas[0]=prêmio, penúltimo=bruto, último=líquido" SEM ler os cabeçalhos.
No extrato real da Porto a ordem das colunas muda (comissão bruta, impostos, líquido, prêmio).
Repro: Financeiro → Importar extrato → arquivo Porto com colunas Prêmio após Comissão →
"prêmio" sai com valor de comissão e os IMPOSTOS são recalculados como bruto−líquido
(=0 quando só há bruto+líquido), e o total gravado na baixa sai errado.
Arquivo: extrato-parsers.ts parsePortoSeguro ~235-252.

**PXT-2 (CRÍTICO — impostos deduzidos 2x na baixa):** em parsePortoSeguro/parseBradesco
(~268, ~436) impostos = bruto − líquido, e o serviço depois grava valor_bruto = comissaoBruta,
valor_liquido = liquidoPago. Mas na UI (ImportarExtratoModal) o usuário aprova vendo "comissão
bruta" e "líquido": se editar o líquido para conferir com o banco, a baixa grava
descontos_impostos = bruto−liquido que já estava embutido — conferir também
parseDataFlexivel: dataCredito aceita a PRIMEIRA data da linha (data de movimento, não de
crédito) — baixa pode cair no mês errado. Repro: extrato com data de movimento em 30/11 e
crédito em 02/12 → baixa gravada em novembro; fechamento de competência fica errado.
Arquivo: extrato-parsers.ts (todos os parsers) + ImportarExtratoModal.tsx.

**PXT-3 (MÉDIO — detecção de formato por nome do arquivo):** detectarFormatoExtrato (l.28-93)
usa nomeLower.includes('bra') — QUALQUER arquivo com "bra" no nome (ex: "extrato-bradesco-
novembro" ok, mas "obras-2026.xlsx" também contém "bra"!) é tratado como Bradesco.
Repro: importar arquivo "obras-novembro.xlsx" (extrato genérico) → cai no parser Bradesco e
as linhas saem com proposta/apólice vazias ou erradas.
Arquivo: extrato-parsers.ts l.55.

**PXT-4 (MÉDIO — parser genérico ignora líquido/negativos):** parseGenerico (l.925) filtra
moedas > 0 e pega a ÚLTIMA como valor; extratos com colunas débito/crédito separadas (ou
valores negativos de estorno) são lidos como positivos ou ignorados. Estornos de comissão no
extrato nunca são baixados como negativo.
Arquivo: extrato-parsers.ts parseGenerico ~925.

**PXT-5 (BAIXO — data default "hoje" nos parsers):** Porto/Tokio/Mapfre/Susep/Genérico usam
dataCredito || hoje (l.265, 433, 563, 697, 806, 939). Extrato sem data legível → baixa
gravada com data de HOJE (silenciosa). Melhor seria marcar linha como problemática.
Arquivo: extrato-parsers.ts (todos).

**PXT-6 (BAIXO — segurado pode capturar palavra de produto):** heurística de segurado
(l.224-232, 394-403, 528-535, 653-660) aceita qualquer texto alfabético >5-6 chars que não
contenha o nome da seguradora: nomes como "Frota Empresarial" ou "Auto Frotista" (produtos)
são gravados como nome do segurado. Repro: linha de extrato Tokio com produto "Frota
Empresarial" antes do nome do cliente → cliente exibido como "Frota Empresarial".
Arquivo: extrato-parsers.ts.

**PXT-7 (BAIXO — Tokio nunca grava impostos):** parseTokioMarine l.566 fixa impostos: 0
"Tokio normalmente traz valor líquido direto" — se o extrato vier com imposto na linha,
impostos=0 e bruto=líquido → valor_liquido da baixa sai inflado.
Arquivo: extrato-parsers.ts parseTokioMarine ~566.

**PXT-8 (BAIXO — SUSEP: bruto = última moeda):** parseSusepDetalhado l.788: bruto = última
moeda e liquido = bruto — se o arquivo traz "comissão" + "impostos" + "líquido" separados
(3 moedas), bruto sai com o LÍQUIDO e a comissão fica errada.
Arquivo: extrato-parsers.ts parseSusepDetalhado ~786-793.

**PXT-9 (BAIXO — parcela falsa no Porto):** l.214: qualquer número ≤36 nas 5 primeiras
colunas vira "parcela" — o nº da parcela pode capturar um dia do mês ou sufixo de proposta,
gravando parcela errada (afeta chave de idempotência → duplicidade de baixa).
Arquivo: extrato-parsers.ts parsePortoSeguro ~214.
