// BUG "Value must be unique" ao salvar lançamento da grade de Notas Fiscais:
// a coleção nf_fechamentos ainda carregava o índice único LEGADO
// idx_nf_fechamentos_org_seg_comp ON (organization, seguradora, competencia),
// criado quando o fechamento era por seguradora (1770000025). Como os
// lançamentos novos têm organization e seguradora VAZIOS, o SQLite os trata
// como iguais — salvar a linha do BRADESCO SAUDE em 11/2026 colidia com a
// linha já existente (ALLIANZ, mesmos NULLs/'' + competência) e o PocketBase
// reportava "Value must be unique" uma vez por campo do índice (toast
// triplicado: bruto, ISS, líquido — todos falhando).
// A 1770000029 adicionou o índice correto (organization, emissor, competência)
// por SQL direto, mas não removeu o legado — esta migração o substitui por uma
// versão PARCIAL: só se aplica a registros legados que têm seguradora, então
// nunca mais interfere nos lançamentos por emissor.

migrate(
  (app) => {
    // 1. Dropa o índice legado (na coleção, para o save do PocketBase não o
    //    recriar, e no SQLite).
    try {
      const col = app.findCollectionByNameOrId('nf_fechamentos')
      col.removeIndex('idx_nf_fechamentos_org_seg_comp')
      app.save(col)
    } catch (_) {}
    app.db().newQuery('DROP INDEX IF EXISTS idx_nf_fechamentos_org_seg_comp').execute()

    // 2. Recria o índice legado como PARCIAL: restringe-se aos registros que
    //    de fato têm seguradora (dados antigos por seguradora, se houver).
    //    Lançamentos novos (por emissor, seguradora vazia) ficam de fora.
    app
      .db()
      .newQuery(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_nf_fechamentos_org_seg_comp ' +
          'ON nf_fechamentos (organization, seguradora, competencia) ' +
          "WHERE seguradora != ''",
      )
      .execute()
  },
  (app) => {
    // Volta ao índice legado integral (estado pré-correção).
    try {
      const col = app.findCollectionByNameOrId('nf_fechamentos')
      col.removeIndex('idx_nf_fechamentos_org_seg_comp')
      app.save(col)
    } catch (_) {}
    app
      .db()
      .newQuery(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_nf_fechamentos_org_seg_comp ' +
          'ON nf_fechamentos (organization, seguradora, competencia)',
      )
      .execute()
  },
)
