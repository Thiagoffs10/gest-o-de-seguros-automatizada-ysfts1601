// Emissores de Nota Fiscal (aba Notas Fiscais do Financeiro).
//
// Cadastro próprio e INDEPENDENTE das seguradoras: nome livre + ramo + CNPJ.
// A grade da aba mostra um emissor por linha, com bruto/ISS/líquido editáveis
// inline e um checkbox "saiu na impressão" por competência.
//
// Regras (mesmo padrão das demais coleções de dados da 1770000020):
// - Usuário SEM organization (admin CRED10MIX): vê e altera tudo.
// - Usuário COM organization: só registros da própria organização.

migrate(
  (app) => {
    if (app.hasTable('nf_emissores')) return

    const orgsCol = app.findCollectionByNameOrId('organizations')

    const strictRead =
      "@request.auth.id != '' && " +
      "(@request.auth.organization = '' || organization = @request.auth.organization)"
    const strictWrite =
      "@request.auth.role = 'Admin' || @request.auth.role = 'Administrador' || " +
      "(@request.auth.organization != '' && organization = @request.auth.organization)"

    const collection = new Collection({
      name: 'nf_emissores',
      type: 'base',
      listRule: strictRead,
      viewRule: strictRead,
      createRule: strictRead,
      updateRule: strictWrite,
      deleteRule: strictWrite,
      fields: [
        {
          name: 'organization',
          type: 'relation',
          collectionId: orgsCol.id,
          maxSelect: 1,
          required: false,
        },
        { name: 'nome', type: 'text', required: true, min: 1, max: 120 },
        { name: 'ramo', type: 'text', max: 120 },
        {
          name: 'cnpj',
          type: 'text',
          pattern: '^[0-9]{2}\\.?[0-9]{3}\\.?[0-9]{3}/?[0-9]{4}-?[0-9]{2}$',
        },
        { name: 'ativo', type: 'bool' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_nf_emissores_org_nome ON nf_emissores (organization, nome)',
      ],
    })

    app.save(collection)
  },
  (app) => {
    try {
      const collection = app.findCollectionByNameOrId('nf_emissores')
      app.delete(collection)
    } catch (_) {}
  },
)
