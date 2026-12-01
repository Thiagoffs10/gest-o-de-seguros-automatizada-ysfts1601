// O índice único de nf_emissores era (organization, nome), o que impedia
// cadastrar emissores com o MESMO nome e ramo diferente (ex.: BRADESCO AUTO e
// BRADESCO VIDA — CNPJs diferentes, o caso de uso central da feature).
// O índice passa a cobrir (organization, nome, ramo): mesmo nome é permitido
// quando o ramo difere; nome + ramo iguais na mesma organização continuam
// bloqueados. Emissores existentes (ALLIANZ, BRADESCO, PORTO SEGURO) não têm
// duplicidade de nome+ramo, então a troca do índice é segura.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('nf_emissores')

    // Remove o índice antigo (só nome + organization) se existir.
    try {
      col.removeIndex('idx_nf_emissores_org_nome')
      app.save(col)
    } catch (_) {}

    // Recria o índice único composto por SQL direto (padrão da 1770000029:
    // addIndex trata a 2ª coluna como cláusula WHERE, o que produziria um
    // índice único apenas em (organization, nome) de novo).
    app
      .db()
      .newQuery(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_nf_emissores_org_nome_ramo ' +
          'ON nf_emissores (organization, nome, ramo)',
      )
      .execute()
    app
      .db()
      .newQuery(
        'CREATE INDEX IF NOT EXISTS idx_nf_emissores_org_nome_busca ' +
          'ON nf_emissores (organization, nome)',
      )
      .execute()

    app.save(col)
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('nf_emissores')
      col.removeIndex('idx_nf_emissores_org_nome_ramo')
      col.removeIndex('idx_nf_emissores_org_nome_busca')
      app.save(col)
      app
        .db()
        .newQuery(
          'CREATE UNIQUE INDEX IF NOT EXISTS idx_nf_emissores_org_nome ' +
            'ON nf_emissores (organization, nome)',
        )
        .execute()
    } catch (_) {}
  },
)
