// Campo "não renovável" na apólice.
// Apólices de ramos sem renovação (consórcio, viagem, saúde) ficam fora da
// esteira de renovação: sem pendência no Dashboard/Pipeline, sem lembrete e
// sem campanha de renovação — mas continuam ativas na carteira, produção,
// comissões e financeiro. Consórcio pode ficar sem end_date (o prazo é o
// parcelamento), então end_date vazia nunca gera pendência de renovação.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('policies')
    if (!col.fields.getByName('nao_renovavel')) {
      col.fields.add(new BoolField({ name: 'nao_renovavel' }))
      app.save(col)
    }

    // Backfill idempotente: ramos sem renovação já cadastrados.
    const termos = ['consorcio', 'consórcio', 'viagem', 'saude', 'saúde']
    const policies = app.findRecordsByFilter('policies', '', '', 0, 0)
    policies.forEach((p) => {
      const tipo = String(p.getString('tipo_de_seguro') || '').toLowerCase()
      const cobertura = String(p.getString('coverage_type') || '').toLowerCase()
      const texto = tipo + ' ' + cobertura
      const deveSer = termos.some((t) => texto.includes(t))
      if (deveSer && !p.getBool('nao_renovavel')) {
        p.set('nao_renovavel', true)
        app.save(p)
      }
    })
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('policies')
      const f = col.fields.getByName('nao_renovavel')
      if (f) {
        col.fields.removeByName('nao_renovavel')
        app.save(col)
      }
    } catch (_) {}
  },
)
