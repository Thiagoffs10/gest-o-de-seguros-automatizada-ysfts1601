// Cron diário de e-mail marketing — MODO AUTOMÁTICO (sem aprovação manual)
// Horário: 09:00 UTC (06:00 BRT) todos os dias
// Fluxo:
//   1. Calcula o lote do dia respeitando os tetos (100 e-mails/dia e 3.000/mês)
//   2. Seleciona APENAS os clientes do lote do dia (nunca a base inteira) — performance
//   3. Prioridade de VENDAS: oferece UM destes 4 produtos que o cliente NÃO possui,
//      nesta ordem: SAÚDE → CONSÓRCIO → EQUIPAMENTOS (celular) → RESIDENCIAL.
//      Educativo só como exceção (cliente que já tem os 4).
//   4. Redige com o agente "redator-campanhas" e grava na fila já como APROVADO
//   5. DISPARA sozinho (Resend) — nada fica parado em AGUARDANDO_APROVACAO.
//      Itens antigos presos em AGUARDANDO_APROVACAO e em ESGOTAMENTO_ESPERA são
//      liberados aqui também (fila de esgotamento vai primeiro).
// Preservado: anti-repetição cliente×campanha (fila + logs + frequencia_dias) e os tetos.

cronAdd('campaign_daily_pipeline', '0 9 * * *', () => {
  var startedAt = Date.now()
  try {
    var nowDate = new Date()
    var nowDateStr = nowDate.toISOString().split('T')[0]
    var currentYearMonth = nowDateStr.substring(0, 7)
    var DAILY_CAP = 100
    var MONTHLY_CAP = 3000

    // ---- 0. Tetos: quanto já foi enviado hoje e neste mês ----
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
      $app
        .logger()
        .info(
          'campaign_daily_pipeline skipped: caps reached',
          'daily',
          dailySentCount,
          'monthly',
          monthlySentCount,
        )
      return
    }

    // ---- 1. Campanhas ativas ----
    var campaigns = $app.findRecordsByFilter(
      'campaign_automations',
      'ativo = true',
      'created',
      10,
      0,
    )
    if (campaigns.length === 0) return

    $app
      .logger()
      .info('campaign_daily_pipeline started (auto)', 'campaigns', campaigns.length, 'lot', lotSize)

    var adminUser = null
    try {
      adminUser = $app.findFirstRecordByFilter('users', "role = 'Admin' || role = 'Administrador'")
    } catch (_) {}

    var allClients = $app.findRecordsByFilter('clients', "email != ''", 'name', 500, 0)
    var allPolicies = $app.findRecordsByFilter('policies', '', '-created', 1000, 0)
    var allEndorsements = []
    try {
      allEndorsements = $app.findRecordsByFilter('endorsements', '', '-created', 500, 0)
    } catch (_) {}

    var queueCol = $app.findCollectionByNameOrId('campaign_queue')

    // ---- 2. Montar o LOTE DO DIA (para no teto — não redige a base inteira) ----
    var lot = []
    var totalPrepared = 0
    var aiCallsUsed = 0

    outer: for (var cIdx = 0; cIdx < campaigns.length; cIdx++) {
      var camp = campaigns[cIdx]
      var campId = camp.id
      var campNome = camp.getString('nome')
      var publicoTipo = camp.getString('tipo_publico')
      var freqDias = camp.getInt('frequencia_dias') || 20
      var cicloPassos = camp.get('ciclo_passos') || []
      if (!Array.isArray(cicloPassos) || cicloPassos.length === 0) continue

      // Passos de referência do ciclo
      var ofertaStep = null
      var educativoStep = null
      for (var csIdx = 0; csIdx < cicloPassos.length; csIdx++) {
        var st = cicloPassos[csIdx]
        if ((st.tipo || 'educativo') === 'oferta' && !ofertaStep) ofertaStep = st
        if ((st.tipo || 'educativo') === 'educativo' && !educativoStep) educativoStep = st
      }

      var campPreparedCount = 0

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
        if (inQueue) continue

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
            if (elapsedDays < freqDias) continue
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
          clientId: clientId,
          passoOrdem: passoOrdem,
          tipoMsg: tipoMsg,
          tema: tema,
          objetivo: objetivo,
          clientName: clientName,
          clientFirstName: clientFirstName,
          produtoFaltante: produtoFaltante,
          snapshot: clientSnapshot,
          campRec: camp,
        })
      }
    }

    // ---- 3. Redigir (IA com fallback) e gravar já APROVADO ----
    for (var lIdx = 0; lIdx < lot.length; lIdx++) {
      var it = lot[lIdx]
      var finalSubject = ''
      var finalBody = ''
      var redigidoPorIA = false

      // Performance: ofertas usam os modelos prontos (instantâneo). A IA só redige
      // a EXCEÇÃO educativa, com orçamento pequeno por rodada — o job volta a rodar
      // em segundos mesmo com lote cheio.
      if (adminUser && it.tipoMsg !== 'oferta' && aiCallsUsed < 5) {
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
            '- Produto a oferecer: ' +
            (it.tipoMsg === 'oferta' ? 'Seguro ' + it.produtoFaltante : 'nenhum (educativo)') +
            '\n' +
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
            'IMPORTANTE: Como é mensagem de VENDAS, apresente claramente os benefícios do produto oferecido, peça para garantir agora com 10% de desconto exclusivo e peça expressamente para solicitar a cotação pelo WhatsApp 81 98865-3534 com Thiago.\n\n' +
            'Gere um JSON estrito com {"assunto": "...", "corpo": "..."}.'

          var agentResult = $ai.agent('redator-campanhas').chat({
            user_id: adminUser.id,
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
        } catch (_) {}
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

      totalPrepared++
      it.campRec.set('total_preparados', (it.campRec.getInt('total_preparados') || 0) + 1)
      $app.save(it.campRec)
    }

    $app
      .logger()
      .info('campaign_daily_pipeline drafted lot', 'drafted', totalPrepared, 'lot_target', lotSize)

    // ---- 4. DISPARO AUTOMÁTICO (inline — nada fica em AGUARDANDO_APROVACAO) ----
    var apiKey = $secrets.get('RESEND_API_KEY') || $os.getenv('RESEND_API_KEY')
    if (!apiKey) {
      $app.logger().error('campaign_daily_pipeline: RESEND_API_KEY ausente — envio não realizado')
      return
    }

    var verifiedEmailSecret =
      $secrets.get('VERIFIED_FROM_EMAIL') ||
      $os.getenv('VERIFIED_FROM_EMAIL') ||
      $secrets.get('SENDER_EMAIL') ||
      $os.getenv('SENDER_EMAIL')
    var rawDefaultSender = verifiedEmailSecret || 'campanhas@cred10mix.com.br'
    var fromEmail = rawDefaultSender
    if (rawDefaultSender.indexOf('<') === -1) {
      fromEmail = 'CRED10MIX <' + rawDefaultSender.trim() + '>'
    }

    var mandatoryFooter =
      '\n\n---\n' +
      'Acesse nosso site: www.cred10mix.com.br\n' +
      'Siga-nos no Instagram: @cred10mix\n' +
      'Qualquer contato deve ser feito via WhatsApp: 81 98865-3534 (Thiago Souza) - https://wa.me/5581988653534\n' +
      'Este é um e-mail automático e não monitorado. Por favor, realize todo contato via WhatsApp.'

    // Quem vai sair agora: fila de esgotamento primeiro, depois liberados/agendados de hoje
    var toSend = []
    try {
      toSend = $app.findRecordsByFilter(
        'campaign_queue',
        "(status = 'ESGOTAMENTO_ESPERA' || status = 'APROVADO' || status = 'AGUARDANDO_APROVACAO')",
        'prioridade',
        300,
        0,
      )
    } catch (qErr) {
      try {
        toSend = $app.findRecordsByFilter(
          'campaign_queue',
          "status = 'ESGOTAMENTO_ESPERA' || status = 'APROVADO' || status = 'AGUARDANDO_APROVACAO'",
          'created',
          300,
          0,
        )
      } catch (_) {}
    }

    // Prioridade: esgotamento primeiro, depois ofertas, depois educativos
    toSend.sort(function (a, b) {
      var rank = function (r) {
        var s = r.getString('status')
        if (s === 'ESGOTAMENTO_ESPERA') return 0
        if (s === 'AGUARDANDO_APROVACAO') return 1
        return 2
      }
      var d = rank(a) - rank(b)
      if (d !== 0) return d
      return b.getInt('prioridade') - a.getInt('prioridade')
    })

    var allowedNow = Math.min(lotSize, toSend.length)
    var batch = toSend.slice(0, allowedNow)
    var overflow = toSend.slice(allowedNow)

    for (var oIdx = 0; oIdx < overflow.length; oIdx++) {
      var overItem = overflow[oIdx]
      if (overItem.getString('status') !== 'ESGOTAMENTO_ESPERA') {
        overItem.set('status', 'ESGOTAMENTO_ESPERA')
        $app.save(overItem)
      }
    }

    var commsCol = $app.findCollectionByNameOrId('communications')
    var logsCol = $app.findCollectionByNameOrId('campaign_send_logs')
    var sentNow = 0
    var failedNow = 0

    for (var sIdx = 0; sIdx < batch.length; sIdx++) {
      var item = batch[sIdx]
      var clientIdS = item.getString('client')
      var campIdS = item.getString('campanha')
      var subject = item.getString('assunto')
      var bodyText = item.getString('corpo')

      var client = null
      try {
        client = $app.findRecordById('clients', clientIdS)
      } catch (_) {}

      if (!client) {
        item.set('status', 'FALHOU')
        item.set('erro_log', 'Cliente não encontrado no banco')
        $app.save(item)
        failedNow++
        continue
      }

      var toEmail = client.getString('email')
      if (!toEmail || !toEmail.trim()) {
        item.set('status', 'FALHOU')
        item.set('erro_log', 'Cliente não possui e-mail válido')
        $app.save(item)
        failedNow++
        continue
      }

      var fullEmailBody = bodyText + mandatoryFooter
      var emailOk = false
      var resendId = ''
      var errMsg = ''

      try {
        var res = $http.send({
          url: 'https://api.resend.com/emails',
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [toEmail],
            subject: subject,
            text: fullEmailBody,
          }),
          timeout: 30,
        })
        if (res.statusCode >= 200 && res.statusCode < 300) {
          emailOk = true
          if (res.json && res.json.id) resendId = res.json.id
        } else {
          errMsg = 'HTTP ' + res.statusCode
          if (res.json && res.json.message) errMsg = res.json.message
        }
      } catch (sendErr) {
        errMsg = String(sendErr)
      }

      if (emailOk) {
        sentNow++
        item.set('status', 'ENVIADO')
        item.set('data_envio', nowDateStr)
        $app.save(item)

        try {
          var logRec = new Record(logsCol)
          logRec.set('campanha', campIdS)
          logRec.set('client', clientIdS)
          logRec.set('passo_ordem', item.getInt('passo_ordem'))
          logRec.set('tipo_mensagem', item.getString('tipo_mensagem'))
          logRec.set('tema', item.getString('tema'))
          logRec.set('assunto', subject)
          logRec.set('recipient_email', toEmail)
          logRec.set('data_envio', nowDateStr)
          logRec.set('status_envio', 'ENVIADO')
          logRec.set('resend_id', resendId)
          $app.save(logRec)
        } catch (lErr) {
          $app.logger().error('failed to save campaign send log', 'err', String(lErr))
        }

        try {
          var comm = new Record(commsCol)
          comm.set('type', 'Email')
          comm.set('client', clientIdS)
          comm.set('subject', subject)
          comm.set('body', fullEmailBody)
          comm.set('recipient_email', toEmail)
          comm.set('status', 'Enviado')
          comm.set('sent_date', nowDateStr)
          $app.save(comm)
        } catch (cErr) {
          $app.logger().error('failed to save communication record', 'err', String(cErr))
        }

        try {
          var campRecord = $app.findRecordById('campaign_automations', campIdS)
          campRecord.set('total_enviados', (campRecord.getInt('total_enviados') || 0) + 1)
          $app.save(campRecord)
        } catch (_) {}
      } else {
        failedNow++
        var attempts = (item.getInt('tentativas') || 0) + 1
        item.set('tentativas', attempts)
        item.set('erro_log', errMsg)
        if (attempts >= 3) {
          item.set('status', 'FALHOU')
        } else {
          item.set('status', 'ESGOTAMENTO_ESPERA')
        }
        $app.save(item)
      }
    }

    var durationMs = Date.now() - startedAt
    $app
      .logger()
      .info(
        'campaign_daily_pipeline finished (auto)',
        'drafted',
        totalPrepared,
        'sent',
        sentNow,
        'failed',
        failedNow,
        'waiting',
        overflow.length,
        'duration_ms',
        durationMs,
      )
  } catch (err) {
    $app.logger().error('campaign_daily_pipeline failed', 'err', String(err))
  }
})
