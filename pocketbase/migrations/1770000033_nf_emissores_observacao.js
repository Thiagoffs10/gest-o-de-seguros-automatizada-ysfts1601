/// <reference lib="dom" />
migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId('nf_emissores')
    collection.fields.add(
      new TextField({
        name: 'observacao',
        max: 2000,
      }),
    )
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('nf_emissores')
    collection.fields.removeByName('observacao')
    app.save(collection)
  },
)
