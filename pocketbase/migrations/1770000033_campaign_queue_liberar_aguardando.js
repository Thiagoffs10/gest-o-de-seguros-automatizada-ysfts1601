// Libera a fila presa do modo SEMIAUTOMÁTICO antigo.
// O disparo automático (0.0.298) grava itens já APROVADO e nunca cria
// AGUARDANDO_APROVACAO, mas os itens antigos continuaram presos nesse status:
// o dispatcher (campaign_dispatch_queue.js e o cron) só envia
// APROVADO / ESGOTAMENTO_ESPERA, então nada saía da fila.
// Esta migração converte TODOS os itens AGUARDANDO_APROVACAO para
// ESGOTAMENTO_ESPERA — pela regra existente de esgotamento, eles vão em
// PRIMEIRO lugar no próximo disparo. A anti-repetição cliente×campanha×data
// é preservada (nenhum campo de identificação é alterado).
// Idempotente: em base sem itens presos, é no-op.

migrate(
  (app) => {
    var presos = []
    try {
      presos = app.findRecordsByFilter(
        'campaign_queue',
        "status = 'AGUARDANDO_APROVACAO'",
        '-created',
        1000,
        0,
      )
    } catch (qErr) {
      app.logger().error('1770000033: falha ao consultar campaign_queue', 'err', String(qErr))
      return
    }

    if (presos.length === 0) return

    var convertidos = 0
    for (var i = 0; i < presos.length; i++) {
      var rec = presos[i]
      rec.set('status', 'ESGOTAMENTO_ESPERA')
      try {
        app.save(rec)
        convertidos++
      } catch (sErr) {
        app
          .logger()
          .error('1770000033: falha ao converter item da fila', 'id', rec.id, 'err', String(sErr))
      }
    }

    app
      .logger()
      .info('1770000033: fila liberada do modo semiautomático', 'convertidos', convertidos)
  },
  (app) => {
    // Down: no-op. Não há volta para AGUARDANDO_APROVACAO — o modo
    // semiautomático foi descontinuado de propósito.
  },
)
