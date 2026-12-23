// Limpeza (backfill idempotente): remove alertas de "Possível Proposta Duplicada"
// cuja placa na mensagem é a placa padrão de carro zero-km ("SAC0800" e variações
// de caixa, espaços e hífen). A placa padrão se repete entre vários carros zero
// legítimos — NUNCA é duplicidade (ver src/lib/placa-padrao.ts).
// Placas reais continuam intactas. Em base vazia (ou já limpa) é no-op.

migrate(
  (app) => {
    var alertas = []
    try {
      alertas = app.findRecordsByFilter(
        'sistema_alertas',
        "tipo = 'APOLICE_DUPLICADA'",
        '-created',
        1000,
        0,
      )
    } catch (qErr) {
      // Coleção pode não existir em cópias novas do projeto — no-op.
      app.logger().error('1770000035: falha ao consultar sistema_alertas', 'err', String(qErr))
      return
    }

    var SEM_ACENTO = {
      Á: 'A',
      À: 'A',
      Â: 'A',
      Ã: 'A',
      É: 'E',
      Ê: 'E',
      Í: 'I',
      Ó: 'O',
      Ô: 'O',
      Õ: 'O',
      Ú: 'U',
      Ü: 'U',
      Ç: 'C',
    }

    var removidos = 0
    for (var i = 0; i < alertas.length; i++) {
      var rec = alertas[i]
      // Mesma normalização de src/lib/placa-padrao.ts (normalizarPlaca):
      // caixa, espaços, hífen, underline e ponto + acentos ("Veículo"/"apólice").
      var motivo = String(rec.getString('motivo') || '')
        .toUpperCase()
        .replace(/[ÁÀÂÃÉÊÍÓÔÕÚÜÇ]/g, function (c) {
          return SEM_ACENTO[c] || c
        })
        .replace(/[\s\-_.]/g, '')
      if (motivo.indexOf('VEICULOPLACASAC0800') === 0) {
        try {
          app.delete(rec)
          removidos++
        } catch (dErr) {
          app
            .logger()
            .error('1770000035: falha ao remover alerta', 'id', rec.id, 'err', String(dErr))
        }
      }
    }

    if (removidos > 0) {
      app
        .logger()
        .info(
          '1770000035: alertas de duplicata com placa padrão zero-km removidos',
          'removidos',
          removidos,
        )
    }
  },
  (app) => {
    // Down: no-op. Backfill destrutivo — os alertas removidos não são recriados.
  },
)
