// Correção dos índices de nf_fechamentos criados na 1770000028:
// addIndex assinou a 2ª coluna como cláusula WHERE, deixando o índice único
// apenas em (emissor) — o que impediria o mesmo emissor em meses diferentes.
// Aqui dropa os índices errados e recria o composto correto por SQL direto.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('nf_fechamentos')
    col.removeIndex('idx_nf_fechamentos_org_emissor_comp')
    col.removeIndex('idx_nf_fechamentos_org_emissor_comp_2')
    app.save(col)

    app
      .db()
      .newQuery(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_nf_fechamentos_org_emissor_comp ' +
          'ON nf_fechamentos (organization, emissor, competencia)',
      )
      .execute()
    app
      .db()
      .newQuery(
        'CREATE INDEX IF NOT EXISTS idx_nf_fechamentos_org_comp ' +
          'ON nf_fechamentos (organization, competencia)',
      )
      .execute()
  },
  (app) => {
    app.db().newQuery('DROP INDEX IF EXISTS idx_nf_fechamentos_org_emissor_comp').execute()
    app.db().newQuery('DROP INDEX IF EXISTS idx_nf_fechamentos_org_comp').execute()
  },
)
