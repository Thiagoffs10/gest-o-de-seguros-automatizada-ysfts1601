// Coleção nf_fechamentos: fechamento manual para emissão de Nota Fiscal.
//
// Os valores (bruto, ISS, líquido) são LANÇADOS MANUALMENTE pelo usuário
// (o que o portal da seguradora informa) — NÃO são derivados das comissões
// do sistema, pois existem comissões antigas fora do sistema.
// Uma linha por seguradora por competência.
//
// Regras (mesmo padrão das demais coleções de dados da 1770000020):
// - Usuário SEM organization (admin CRED10MIX): vê e altera tudo.
// - Usuário COM organization: só registros da própria organização.

migrate(
  (app) => {
    if (app.hasTable('nf_fechamentos')) return

    const seguradorasCol = app.findCollectionByNameOrId('seguradoras')
    const orgsCol = app.findCollectionByNameOrId('organizations')

    const strictRead =
      "@request.auth.id != '' && " +
      "(@request.auth.organization = '' || organization = @request.auth.organization)"
    const strictWrite =
      "@request.auth.role = 'Admin' || @request.auth.role = 'Administrador' || " +
      "(@request.auth.organization != '' && organization = @request.auth.organization)"

    const collection = new Collection({
      name: 'nf_fechamentos',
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
        {
          name: 'seguradora',
          type: 'relation',
          collectionId: seguradorasCol.id,
          maxSelect: 1,
          required: true,
        },
        { name: 'competencia', type: 'text', required: true },
        { name: 'valor_bruto', type: 'number' },
        { name: 'valor_iss', type: 'number' },
        { name: 'valor_liquido', type: 'number' },
        { name: 'data_emissao_nf', type: 'date' },
        { name: 'nf_emitida', type: 'bool' },
        { name: 'observacao', type: 'text' },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
        { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
      ],
      indexes: [
        'CREATE UNIQUE INDEX idx_nf_fechamentos_org_seg_comp ON nf_fechamentos (organization, seguradora, competencia)',
      ],
    })

    app.save(collection)
  },
  (app) => {
    try {
      const collection = app.findCollectionByNameOrId('nf_fechamentos')
      app.delete(collection)
    } catch (_) {}
  },
)
