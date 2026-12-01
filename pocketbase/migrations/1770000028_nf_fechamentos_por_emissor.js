// nf_fechamentos passa a ser POR EMISSOR de NF (coleção nf_emissores), e não
// mais por seguradora. O campo antigo `seguradora` vira opcional (dados legados,
// se houver, mantêm a referência), o novo `emissor` é relation obrigatória e o
// checkbox "saiu na impressão" (imprimir no PDF da competência) é novo.
// O índice único por (organization, seguradora, competencia) é substituído por
// (organization, emissor, competencia).

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('nf_fechamentos')
    const emissoresCol = app.findCollectionByNameOrId('nf_emissores')

    if (!col.fields.getByName('emissor')) {
      col.fields.add(
        new RelationField({
          name: 'emissor',
          collectionId: emissoresCol.id,
          maxSelect: 1,
          required: true,
        }),
      )
    }
    if (!col.fields.getByName('saiu_impressao')) {
      col.fields.add(new BoolField({ name: 'saiu_impressao' }))
    }

    // `seguradora` deixa de ser obrigatória (legado). Se o campo existir,
    // apenas relaxa a exigência sem mudar o tipo.
    const segField = col.fields.getByName('seguradora')
    if (segField) segField.required = false

    // Novo índice único por emissor + competência (o antigo continua válido
    // para os registros legados, onde emissor não existia).
    col.addIndex('idx_nf_fechamentos_org_emissor_comp', true, 'emissor', 'competencia')
    col.addIndex('idx_nf_fechamentos_org_emissor_comp_2', false, 'organization', 'competencia')

    app.save(col)
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('nf_fechamentos')
      const f = col.fields.getByName('emissor')
      if (f) col.fields.removeByName('emissor')
      const f2 = col.fields.getByName('saiu_impressao')
      if (f2) col.fields.removeByName('saiu_impressao')
      col.removeIndex('idx_nf_fechamentos_org_emissor_comp')
      col.removeIndex('idx_nf_fechamentos_org_emissor_comp_2')
      app.save(col)
    } catch (_) {}
  },
)
