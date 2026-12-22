// Endpoint manual de campanhas — MODO AUTOMÁTICO (mesmo fluxo do cron diário)
// Roda pelo usuário (Admin/Gerente) ou pela rotina:
// 1. Localiza campanhas ativas (ou uma específica via campaign_id)
// 2. Monta o LOTE DO DIA respeitando os tetos (100 e-mails/dia e 3.000/mês) — nunca a base inteira
//   3. Prioriza VENDAS: oferece UM destes 4 produtos que o cliente NÃO possui,
//      nesta ordem: SAÚDE → CONSÓRCIO → EQUIPAMENTOS (celular) → RESIDENCIAL.
//      Educativo só como exceção (cliente que já tem os 4).
// 4. Redige com o agente nativo "redator-campanhas" e grava na fila JÁ COMO APROVADO
// 5. DISPARA sozinho via Resend — nada fica parado em AGUARDANDO_APROVACAO.
//    Excedente vai para ESGOTAMENTO_ESPERA (vai primeiro amanhã).
// Preservado: anti-repetição cliente×campanha (fila + logs + frequencia_dias).

routerAdd(
  'POST',
  '/backend/v1/campaigns/prepare-daily',
  (e) => {
    var auth = e.auth
    if (!auth) return e.unauthorizedError('Autenticação necessária.')

    var userRole = auth.getString('role')
    if (userRole !== 'Admin' && userRole !== 'Administrador' && userRole !== 'Gerente') {
      return e.forbiddenError('Apenas administradores e gerentes podem preparar campanhas.')
    }

    var body = e.requestInfo().body || {}
    var targetCampaignId = body.campaign_id || null

    var campaignsFilter = 'ativo = true'
    if (targetCampaignId) {
      campaignsFilter += " && id = '" + targetCampaignId + "'"
    }

    var campaigns = $app.findRecordsByFilter(
      'campaign_automations',
      campaignsFilter,
      'created',
      10,
      0,
    )
    if (campaigns.length === 0) {
      return e.json(200, {
        success: true,
        message: 'Nenhuma campanha ativa encontrada para processamento.',
        prepared_count: 0,
        sent_count: 0,
        skipped_count: 0,
      })
    }

    var nowDate = new Date()
    var nowDateStr = nowDate.toISOString().split('T')[0]
    var currentYearMonth = nowDateStr.substring(0, 7)

    // ---- Tetos ----
    var DAILY_CAP = 100
    var MONTHLY_CAP = 3000

    var dailySentCount = 0
    try {
      dailySentCount = $app.findRecordsByFilter(
        'campaign_send_logs',
        "data_envio >= '" + nowDateStr + "' && status_envio = 'ENVIADO'",
        'created',
        500,
        0,
      ).length
    } catch (_) {}

    var monthlySentCount = 0
    try {
      monthlySentCount = $app.findRecordsByFilter(
        'campaign_send_logs',
        "data_envio >= '" + currentYearMonth + "-01' && status_envio = 'ENVIADO'",
        'created',
        3500,
        0,
      ).length
    } catch (_) {}

    var dailyRemaining = Math.max(0, DAILY_CAP - dailySentCount)
    var monthlyRemaining = Math.max(0, MONTHLY_CAP - monthlySentCount)
    var lotSize = Math.min(dailyRemaining, monthlyRemaining)
    if (lotSize <= 0) {
      return e.json(200, {
        success: true,
        message: 'Teto de envios atingido (100/dia ou 3.000/mês). Fila segue para amanhã.',
        prepared_count: 0,
        sent_count: 0,
        skipped_count: 0,
      })
    }

    var allClients = $app.findRecordsByFilter('clients', "email != ''", 'name', 500, 0)
    var allPolicies = $app.findRecordsByFilter('policies', '', '-created', 1000, 0)
    var allEndorsements = []
    try {
      allEndorsements = $app.findRecordsByFilter('endorsements', '', '-created', 500, 0)
    } catch (_) {}

    var queueCol = $app.findCollectionByNameOrId('campaign_queue')

    // ---- Montar o LOTE DO DIA (para no teto — não redige a base inteira) ----
    var lot = []
    var skippedCount = 0

    outer: for (var cIdx = 0; cIdx < campaigns.length; cIdx++) {
      var camp = campaigns[cIdx]
      var campId = camp.id
      var campNome = camp.getString('nome')
      var publicoTipo = camp.getString('tipo_publico')
      var freqDias = camp.getInt('frequencia_dias') || 20
      var cicloPassos = camp.get('ciclo_passos') || []
      if (!Array.isArray(cicloPassos) || cicloPassos.length === 0) continue

      var ofertaStep = null
      for (var csIdx = 0; csIdx < cicloPassos.length; csIdx++) {
        var st = cicloPassos[csIdx]
        if ((st.tipo || 'educativo') === 'oferta' && !ofertaStep) ofertaStep = st
      }

      for (var clIdx = 0; clIdx < allClients.length; clIdx++) {
        if (lot.length >= lotSize) break outer

        var client = allClients[clIdx]
        var clientId = client.id
        var clientEmail = (client.getString('email') || '').trim()
        var clientName = (client.getString('name') || '').trim()
        if (!clientEmail) continue

        var clientPolicies = []
        for (var pIdx = 0; pIdx < allPolicies.length; pIdx++) {
          if (allPolicies[pIdx].getString('client') === clientId) {
            clientPolicies.push(allPolicies[pIdx])
          }
        }

        var isEligible = false
        var activePolicies = []
        var hasAuto = false
        var hasResidencial = false
        var hasVida = false
        var hasSaude = false
        var hasConsortio = false
        var hasEquipamentos = false
        var upcomingRenewals = []

        for (var apIdx = 0; apIdx < clientPolicies.length; apIdx++) {
          var p = clientPolicies[apIdx]
          var pStatus = p.getString('status')
          var ramo = (
            p.getString('tipo_de_seguro') ||
            p.getString('coverage_type') ||
            ''
          ).toLowerCase()
          var isAtiva = pStatus === 'Ativa'

          if (isAtiva) activePolicies.push(p)
          if (
            isAtiva &&
            (ramo.indexOf('auto') !== -1 ||
              ramo.indexOf('carro') !== -1 ||
              ramo.indexOf('veic') !== -1)
          )
            hasAuto = true
          if (
            isAtiva &&
            (ramo.indexOf('residenc') !== -1 ||
              ramo.indexOf('casa') !== -1 ||
              ramo.indexOf('lar') !== -1)
          )
            hasResidencial = true
          if (isAtiva && ramo.indexOf('vida') !== -1) hasVida = true
          if (
            isAtiva &&
            (ramo.indexOf('saúde') !== -1 ||
              ramo.indexOf('saude') !== -1 ||
              ramo.indexOf('médic') !== -1 ||
              ramo.indexOf('medic') !== -1 ||
              ramo.indexOf('odonto') !== -1)
          )
            hasSaude = true
          if (isAtiva && (ramo.indexOf('consórcio') !== -1 || ramo.indexOf('consorcio') !== -1))
            hasConsortio = true
          if (
            isAtiva &&
            (ramo.indexOf('celular') !== -1 ||
              ramo.indexOf('equipament') !== -1 ||
              ramo.indexOf('portátil') !== -1 ||
              ramo.indexOf('portatil') !== -1 ||
              ramo.indexOf('notebook') !== -1)
          )
            hasEquipamentos = true

          if (p.getBool('nao_renovavel')) continue

          var endDateStr = p.getString('end_date') || p.getString('renewal_date') || ''
          if (endDateStr) {
            var rawDate = endDateStr.split('T')[0].split(' ')[0]
            if (rawDate >= nowDateStr) {
              var endD = new Date(rawDate + 'T00:00:00')
              var diffDays = Math.ceil((endD.getTime() - nowDate.getTime()) / (1000 * 60 * 60 * 24))
              if (diffDays <= 45 && diffDays >= 0) {
                upcomingRenewals.push({ policy: p, diffDays: diffDays })
              }
            }
          }
        }

        if (publicoTipo === 'MONO_AUTO') {
          isEligible = hasAuto && !hasResidencial
        } else if (publicoTipo === 'RENOVACOES_PROXIMAS') {
          isEligible = upcomingRenewals.length > 0
        } else if (publicoTipo === 'ENDOSSOS_RECENTES') {
          for (var edIdx = 0; edIdx < allEndorsements.length; edIdx++) {
            var edPolId = allEndorsements[edIdx].getString('policy')
            for (var cpIdx = 0; cpIdx < clientPolicies.length; cpIdx++) {
              if (clientPolicies[cpIdx].id === edPolId) {
                isEligible = true
                break
              }
            }
            if (isEligible) break
          }
        } else if (publicoTipo === 'SEM_APOLICE_ATIVA') {
          isEligible = activePolicies.length === 0
        } else if (publicoTipo === 'GERAL_CARTEIRA') {
          isEligible = true
        }
        if (!isEligible) continue

        // Anti-repetição: já existe item ativo na fila para este cliente×campanha?
        var inQueue = null
        try {
          inQueue = $app.findFirstRecordByFilter(
            'campaign_queue',
            "campanha = '" +
              campId +
              "' && client = '" +
              clientId +
              "' && (status = 'AGUARDANDO_APROVACAO' || status = 'APROVADO' || status = 'ESGOTAMENTO_ESPERA')",
          )
        } catch (_) {}
        if (inQueue) {
          skippedCount++
          continue
        }

        // Anti-repetição: frequência mínima desde o último envio
        var previousLogs = []
        try {
          previousLogs = $app.findRecordsByFilter(
            'campaign_send_logs',
            "campanha = '" +
              campId +
              "' && client = '" +
              clientId +
              "' && status_envio = 'ENVIADO'",
            '-data_envio',
            50,
            0,
          )
        } catch (_) {}

        if (previousLogs.length > 0) {
          var lastDateStr = (previousLogs[0].getString('data_envio') || '').split('T')[0]
          if (lastDateStr) {
            var lastD = new Date(lastDateStr + 'T00:00:00')
            var elapsedDays = Math.floor(
              (nowDate.getTime() - lastD.getTime()) / (1000 * 60 * 60 * 24),
            )
            if (elapsedDays < freqDias) {
              skippedCount++
              continue
            }
          }
        }

        // ---- FOCO EM VENDAS: produto que o cliente NÃO possui (prioridade fixa) ----
        // Consórcio e Equipamentos são ramos não renováveis (end_date pode ser null):
        // basta a apólice ATIVA existir para contar como "contratado".
        var produtoFaltante = ''
        if (!hasSaude) produtoFaltante = 'Saúde'
        else if (!hasConsortio) produtoFaltante = 'Consórcio'
        else if (!hasEquipamentos) produtoFaltante = 'Equipamentos'
        else if (!hasResidencial) produtoFaltante = 'Residencial'

        var nextPasso = null
        var sentPassos = []
        for (var plIdx = 0; plIdx < previousLogs.length; plIdx++) {
          sentPassos.push(previousLogs[plIdx].getInt('passo_ordem'))
        }
        for (var psIdx = 0; psIdx < cicloPassos.length; psIdx++) {
          var stepX = cicloPassos[psIdx]
          if (sentPassos.indexOf(stepX.ordem || psIdx + 1) === -1) {
            nextPasso = stepX
            break
          }
        }
        if (!nextPasso) nextPasso = cicloPassos[0]

        var tipoMsg = nextPasso.tipo || 'educativo'
        var tema = nextPasso.tema || 'Dica exclusiva CRED10MIX'
        var objetivo = nextPasso.objetivo || ''
        var passoOrdem = nextPasso.ordem || 1

        // Educativo vira EXCEÇÃO: se há produto a oferecer e a campanha tem passo de oferta,
        // a mensagem é sempre OFERTA do produto faltante.
        if (produtoFaltante && ofertaStep) {
          tipoMsg = 'oferta'
          tema = 'Oferta Seguro ' + produtoFaltante + ' com condição especial'
          objetivo =
            'Vender o Seguro ' +
            produtoFaltante +
            ' para o cliente, destacando benefícios, 10% de desconto exclusivo e cotação pelo WhatsApp 81 98865-3534 com Thiago.'
          passoOrdem = ofertaStep.ordem || passoOrdem
        }

        var clientFirstName = clientName.split(' ')[0] || 'Cliente'
        var clientSnapshot = {
          nome: clientName,
          primeiro_nome: clientFirstName,
          email: clientEmail,
          possui_auto: hasAuto,
          possui_residencial: hasResidencial,
          possui_vida: hasVida,
          possui_saude: hasSaude,
          possui_consortio: hasConsortio,
          possui_equipamentos: hasEquipamentos,
          total_apolices: clientPolicies.length,
          renovacoes_proximas: upcomingRenewals.length,
          produto_ofertado: tipoMsg === 'oferta' ? produtoFaltante : '',
        }

        lot.push({
          campId: campId,
          campNome: campNome,
          campRec: camp,
          clientId: clientId,
          passoOrdem: passoOrdem,
          tipoMsg: tipoMsg,
          tema: tema,
          objetivo: objetivo,
          clientName: clientName,
          clientFirstName: clientFirstName,
          produtoFaltante: produtoFaltante,
          snapshot: clientSnapshot,
        })
      }
    }

    // ---- Redigir (modelos prontos; IA só como exceção) e gravar já APROVADO ----
    var preparedCount = 0
    var aiCallsUsed = 0
    for (var lIdx = 0; lIdx < lot.length; lIdx++) {
      var it = lot[lIdx]
      var finalSubject = ''
      var finalBody = ''
      var redigidoPorIA = false

      // Performance: ofertas usam os modelos prontos (instantâneo). A IA só redige
      // a EXCEÇÃO educativa, com orçamento pequeno por rodada — o job volta a rodar
      // em segundos mesmo com lote cheio.
      if (it.tipoMsg !== 'oferta' && aiCallsUsed < 5) {
        try {
          aiCallsUsed++
          var tipoDesc = 'Conteúdo Educativo'
          var prompt =
            'Redija um e-mail de seguros para o cliente:\n' +
            '- Nome: ' +
            it.clientName +
            ' (Primeiro nome: ' +
            it.clientFirstName +
            ')\n' +
            '- Possui seguro auto: ' +
            (it.snapshot.possui_auto ? 'Sim' : 'Não') +
            '\n' +
            '- Possui seguro residencial: ' +
            (it.snapshot.possui_residencial ? 'Sim' : 'Não') +
            '\n' +
            '- Possui seguro de vida: ' +
            (it.snapshot.possui_vida ? 'Sim' : 'Não') +
            '\n' +
            '- Possui seguro saúde: ' +
            (it.snapshot.possui_saude ? 'Sim' : 'Não') +
            '\n' +
            '- Possui consórcio: ' +
            (it.snapshot.possui_consortio ? 'Sim' : 'Não') +
            '\n' +
            '- Possui seguro de celular/equipamentos: ' +
            (it.snapshot.possui_equipamentos ? 'Sim' : 'Não') +
            '\n' +
            '- Tipo de mensagem: ' +
            tipoDesc +
            '\n' +
            '- Produto a oferecer: nenhum (educativo)\n' +
            '- Tema: ' +
            it.tema +
            '\n' +
            '- Objetivo do e-mail: ' +
            it.objetivo +
            '\n' +
            '- Campanha: ' +
            it.campNome +
            '\n\n' +
            'REGRA CRÍTICA: NÃO cite marca, modelo ou placa de veículo em hipótese alguma. Use apenas termos genéricos como "seu seguro de automóvel" ou "sua proteção veicular".\n\n' +
            'Gere um JSON estrito com {"assunto": "...", "corpo": "..."}.'

          var agentResult = $ai.agent('redator-campanhas').chat({
            user_id: auth.id,
            message: prompt,
          })

          if (agentResult && agentResult.content) {
            var cleanJson = agentResult.content.trim()
            if (cleanJson.indexOf('```json') !== -1) {
              cleanJson = cleanJson.split('```json')[1].split('```')[0].trim()
            } else if (cleanJson.indexOf('```') !== -1) {
              cleanJson = cleanJson.split('```')[1].split('```')[0].trim()
            }
            var parsed = JSON.parse(cleanJson)
            if (parsed.assunto && parsed.corpo) {
              finalSubject = parsed.assunto.trim()
              finalBody = parsed.corpo.trim()
              redigidoPorIA = true
            }
          }
        } catch (aiErr) {
          $app.logger().warn('redator-campanhas agent fallback to template', 'err', String(aiErr))
        }
      }

      if (!finalSubject || !finalBody) {
        // Modelos prontos de VENDA direta (oferta + benefício + chamada para contato)
        // para os 4 produtos-alvo do cross-sell.
        var ofertasModelo = {
          Saúde: {
            assunto:
              '{{primeiro_nome}}, cuide da sua saúde sem peso no bolso — Seguro Saúde com 10% de desconto',
            corpo:
              'Olá, {{primeiro_nome}}!\n\n' +
              'Que tal garantir consultas, exames, internações e uma ampla rede credenciada sem surpresas no orçamento? O Seguro Saúde CRED10MIX foi pensado para você e a sua família.\n\n' +
              '✔ Cobertura para consultas e exames\n✔ Internação hospitalar e emergências\n✔ Rede credenciada ampla (hospitais e laboratórios)\n✔ Planos que cabem no seu bolso\n\n' +
              'Como você já é nosso cliente, você garante a contratação agora com 10% de desconto especial exclusivo!\n\n' +
              'Para receber a sua cotação rápida, chame AGORA no WhatsApp 81 98865-3534 com Thiago.\n\n' +
              'Atenciosamente,\nEquipe CRED10MIX Corretora de Seguros\nWhatsApp: 81 98865-3534 (Thiago)',
          },
          Consórcio: {
            assunto:
              '{{primeiro_nome}}, compre seu carro, moto ou imóvel planejado — Consórcio com condição especial',
            corpo:
              'Olá, {{primeiro_nome}}!\n\n' +
              'Quer realizar o sonho do carro novo, da moto ou da casa própria sem pagar juros abusivos? O Consórcio CRED10MIX é o caminho mais inteligente.\n\n' +
              '✔ Sem juros — só a taxa de administração\n✔ Parcelas planejadas que cabem no seu orçamento\n✔ Contemplação por sorteio ou lance\n✔ Liberdade para escolher veículo ou imóvel\n\n' +
              'Como você já é nosso cliente, você garante a contratação agora com 10% de desconto especial exclusivo na taxa!\n\n' +
              'Para simular o seu consórcio, chame AGORA no WhatsApp 81 98865-3534 com Thiago.\n\n' +
              'Atenciosamente,\nEquipe CRED10MIX Corretora de Seguros\nWhatsApp: 81 98865-3534 (Thiago)',
          },
          Equipamentos: {
            assunto:
              '{{primeiro_nome}}, proteja seu celular e seus equipamentos — 10% de desconto exclusivo',
            corpo:
              'Olá, {{primeiro_nome}}!\n\n' +
              'Seu celular é indispensável no dia a dia — e é justamente o que mais sofre com roubo, furto e quebras acidentais. O Seguro de Equipamentos Portáteis CRED10MIX protege exatamente isso.\n\n' +
              '✔ Roubo e furto qualificado\n✔ Quebra acidental (tela e queda)\n✔ Assistência técnica especializada\n✔ Contratação rápida, sem burocracia\n\n' +
              'Como você já é nosso cliente, você garante a contratação agora com 10% de desconto especial exclusivo!\n\n' +
              'Para garantir a proteção do seu aparelho, chame AGORA no WhatsApp 81 98865-3534 com Thiago.\n\n' +
              'Atenciosamente,\nEquipe CRED10MIX Corretora de Seguros\nWhatsApp: 81 98865-3534 (Thiago)',
          },
          Residencial: {
            assunto:
              '{{primeiro_nome}}, garanta a proteção da sua casa com 10% de desconto exclusivo',
            corpo:
              'Olá, {{primeiro_nome}}!\n\n' +
              'Que tal proteger o seu lar com um custo mínimo por dia? O Seguro Residencial CRED10MIX cobre o que mais importa para você e a sua família.\n\n' +
              '✔ Cobertura contra incêndio, roubo e furto\n✔ Assistências 24h: chaveiro, eletricista, encanador\n✔ Conserto de eletrodomésticos\n✔ Tranquilidade para toda a família\n\n' +
              'Como você já é nosso cliente, você pode garantir a contratação agora com 10% de desconto especial exclusivo!\n\n' +
              'Para aproveitar a condição e solicitar a sua cotação rápida, chame AGORA no WhatsApp 81 98865-3534 com Thiago.\n\n' +
              'Atenciosamente,\nEquipe CRED10MIX Corretora de Seguros\nWhatsApp: 81 98865-3534 (Thiago)',
          },
        }
        var ofertaModelo = ofertasModelo[it.produtoFaltante]
        if (it.tipoMsg === 'oferta' && ofertaModelo) {
          finalSubject = ofertaModelo.assunto.split('{{primeiro_nome}}').join(it.clientFirstName)
          finalBody = ofertaModelo.corpo.split('{{primeiro_nome}}').join(it.clientFirstName)
        } else {
          finalSubject = it.clientFirstName + ': ' + it.tema
          finalBody =
            'Olá, ' +
            it.clientFirstName +
            '!\n\n' +
            'Na CRED10MIX, nosso compromisso é garantir sua máxima tranquilidade. Por isso, preparamos uma orientação rápida e muito importante sobre o seu seguro:\n\n' +
            '📌 ' +
            it.tema +
            '\n\n' +
            (it.objetivo ||
              'Mantenha os canais de socorro salvos no seu telefone e conte sempre conosco em qualquer emergência.') +
            '\n\n' +
            'Qualquer dúvida sobre as coberturas da sua proteção veicular, estamos sempre ao seu lado! WhatsApp: 81 98865-3534 (Thiago)\n\n' +
            'Atenciosamente,\nEquipe CRED10MIX Corretora de Seguros'
        }
      }

      var queueItem = new Record(queueCol)
      queueItem.set('campanha', it.campId)
      queueItem.set('client', it.clientId)
      queueItem.set('passo_ordem', it.passoOrdem)
      queueItem.set('tipo_mensagem', it.tipoMsg)
      queueItem.set('tema', it.tema)
      queueItem.set('assunto', finalSubject)
      queueItem.set('corpo', finalBody)
      queueItem.set('status', 'APROVADO')
      queueItem.set('data_programada', nowDateStr)
      queueItem.set('prioridade', it.tipoMsg === 'oferta' ? 2 : 1)
      queueItem.set('tentativas', 0)
      queueItem.set('dados_cliente_snapshot', it.snapshot)
      queueItem.set('redigido_por_ia', redigidoPorIA)
      $app.save(queueItem)

      preparedCount++
      it.campRec.set('total_preparados', (it.campRec.getInt('total_preparados') || 0) + 1)
      $app.save(it.campRec)
    }

    // ---- DISPARO AUTOMÁTICO via campaign-dispatch-queue ----
    var sentCount = 0
    try {
      var dispatchRes = $http.send({
        url: $app.settings().meta.appUrl + '/backend/v1/campaigns/dispatch-queue',
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + auth.getToken(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
        timeout: 60,
      })
      if (dispatchRes.json && typeof dispatchRes.json.sent === 'number') {
        sentCount = dispatchRes.json.sent
      } else if (dispatchRes.json && typeof dispatchRes.json.sent_count === 'number') {
        sentCount = dispatchRes.json.sent_count
      }
    } catch (dErr) {
      $app.logger().warn('dispatch-queue call after prepare failed', 'err', String(dErr))
    }

    return e.json(200, {
      success: true,
      message: 'Fila do dia preparada e disparada automaticamente (modo automático).',
      prepared_count: preparedCount,
      sent_count: sentCount,
      skipped_count: skippedCount,
    })
  },
  $apis.requireAuth(),
)
