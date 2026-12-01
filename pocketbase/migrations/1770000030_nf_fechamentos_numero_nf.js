// Adiciona numero_nf (texto) ao nf_fechamentos — registro manual do número da nota.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('nf_fechamentos')
    if (!col.fields.getByName('numero_nf')) {
      col.fields.add(new TextField({ name: 'numero_nf', max: 40 }))
    }
    app.save(col)
  },
  (app) => {
    const col = app.findCollectionByNameOrId('nf_fechamentos')
    const f = col.fields.getByName('numero_nf')
    if (f) col.fields.removeByName('numero_nf')
    app.save(col)
  },
)
