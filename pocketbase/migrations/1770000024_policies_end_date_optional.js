// Consórcio não tem data de fim (o prazo é o parcelamento):
// end_date deixa de ser obrigatória na coleção policies.
migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('policies')
    const f = col.fields.getByName('end_date')
    if (f) {
      f.required = false
      app.save(col)
    }
  },
  (app) => {
    const col = app.findCollectionByNameOrId('policies')
    const f = col.fields.getByName('end_date')
    if (f) {
      f.required = true
      app.save(col)
    }
  },
)
