// Campo CNPJ na seguradora: usado na aba Notas Fiscais (Financeiro) para
// emitir a NF com o CNPJ do cadastro. Texto livre com validação leve de
// formato — nunca bloqueia cadastro/edição por CNPJ vazio.

migrate(
  (app) => {
    const col = app.findCollectionByNameOrId('seguradoras')
    if (!col.fields.getByName('cnpj')) {
      col.fields.add(
        new TextField({
          name: 'cnpj',
          pattern: '^[0-9]{2}\\.?[0-9]{3}\\.?[0-9]{3}/?[0-9]{4}-?[0-9]{2}$',
        }),
      )
    }
    app.save(col)
  },
  (app) => {
    try {
      const col = app.findCollectionByNameOrId('seguradoras')
      if (col.fields.getByName('cnpj')) {
        col.fields.removeByName('cnpj')
        app.save(col)
      }
    } catch (_) {}
  },
)
