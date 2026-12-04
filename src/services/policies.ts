import pb from '@/lib/pocketbase/client'
import { Policy, ComissaoPrevista, Endorsement } from '@/types'
import { getVeiculoVigente, anexarVeiculoVigente } from '@/services/endorsements'

import { formatDateForInput, todayLocalDate, toLocalDate } from '@/lib/utils'
import { extractDatePart } from '@/lib/date-filter'
import { normalizePolicyPayload } from '@/lib/normalize-text'
import { withOrgFilter } from '@/lib/tenant'

/**
 * Prepara payload para CRIAÇÃO de uma nova apólice.
 * Preenche valores default apenas quando não fornecidos, garantindo consistência inicial.
 */
export function preparePolicyPayload(data: Partial<Policy> & Record<string, any>) {
  const tipoSeguro = data.tipo_de_seguro || data.coverage_type || 'Auto'
  const validCoverageTypes = ['Auto', 'Vida', 'Residencial', 'Empresarial', 'Saúde', 'Outros']
  const coverageType = validCoverageTypes.includes(tipoSeguro) ? tipoSeguro : 'Outros'

  const valorBruto = data.valor_bruto != null ? Number(data.valor_bruto) : 0
  const valorLiquido =
    data.valor_liquido != null
      ? Number(data.valor_liquido)
      : data.premium_amount != null
        ? Number(data.premium_amount)
        : 0
  const premiumAmount =
    data.premium_amount != null ? Number(data.premium_amount) : valorLiquido || valorBruto || 0

  const rawCommPercent = data.commission_percent != null ? Number(data.commission_percent) : 0
  const rawCommission =
    data.commission != null
      ? Number(data.commission)
      : Math.round(((valorLiquido * rawCommPercent) / 100) * 100) / 100
  const rawIss = data.iss != null ? Number(data.iss) : 0
  const rawPercentualRepasse =
    data.percentual_repasse != null ? Number(data.percentual_repasse) : 50
  // CRÍTICO: Se data.valor_repasse for explicitamente informado (inclusive 0), manter o valor exato e NUNCA recalcular automaticamente!
  const rawRepasse =
    data.valor_repasse !== undefined &&
    data.valor_repasse !== null &&
    !isNaN(Number(data.valor_repasse))
      ? Number(data.valor_repasse)
      : Math.round(((valorLiquido * rawPercentualRepasse) / 100) * 100) / 100

  const payload: Record<string, any> = {
    ...data,
    tipo_de_seguro: tipoSeguro,
    coverage_type: coverageType,
    premium_amount: Math.round(premiumAmount * 100) / 100,
    valor_bruto: Math.round(valorBruto * 100) / 100,
    valor_liquido: Math.round(valorLiquido * 100) / 100,
    commission_percent: Math.round(rawCommPercent * 100) / 100,
    commission: Math.round(rawCommission * 100) / 100,
    iss: Math.round(rawIss * 100) / 100,
    percentual_repasse: Math.round(rawPercentualRepasse * 100) / 100,
    valor_repasse: Math.round(rawRepasse * 100) / 100,
  }

  if ('forma_pagamento' in data) {
    payload.forma_pagamento = data.forma_pagamento ? String(data.forma_pagamento).trim() : ''
  }
  if ('parcelas' in data) {
    const rawP = (data as Record<string, any>).parcelas
    const pNum = rawP != null && rawP !== '' ? Math.round(Number(rawP)) : null
    payload.parcelas = pNum && pNum > 0 ? pNum : null
  }

  if ('forma_recebimento' in data) {
    payload.forma_recebimento = data.forma_recebimento ? String(data.forma_recebimento).trim() : ''
  }
  if ('qtde_parcelas_esperadas' in data) {
    const rawQtde = (data as Record<string, any>).qtde_parcelas_esperadas
    const qNum = rawQtde != null && rawQtde !== '' ? Math.round(Number(rawQtde)) : null
    payload.qtde_parcelas_esperadas = qNum && qNum > 0 ? qNum : null
  }
  if ('obs_forma_recebimento' in data) {
    payload.obs_forma_recebimento = data.obs_forma_recebimento
      ? String(data.obs_forma_recebimento).trim()
      : ''
  }

  if ('placa' in data) payload.placa = data.placa ? String(data.placa).trim() : ''
  if ('chassi' in data) payload.chassi = data.chassi ? String(data.chassi).trim() : ''
  if ('modelo_veiculo' in data)
    payload.modelo_veiculo = data.modelo_veiculo ? String(data.modelo_veiculo).trim() : ''

  // Ano fabricação / ano modelo do veículo: inteiros opcionais (1900-2100)
  const normalizeAnoVeiculo = (raw: any): number | null => {
    if (raw === null || raw === undefined || raw === '') return null
    const n = Math.round(Number(raw))
    return Number.isFinite(n) && n >= 1900 && n <= 2100 ? n : null
  }
  if ('ano_fabricacao' in data) payload.ano_fabricacao = normalizeAnoVeiculo(data.ano_fabricacao)
  if ('ano_modelo' in data) payload.ano_modelo = normalizeAnoVeiculo(data.ano_modelo)

  // Relations: PocketBase rejects empty string "" for relation fields
  if ('policy_number' in data) {
    payload.policy_number = data.policy_number ? String(data.policy_number).trim() : ''
  }
  if ('numero_proposta' in data) {
    payload.numero_proposta = data.numero_proposta ? String(data.numero_proposta).trim() : ''
  }

  if (!payload.client || (typeof payload.client === 'string' && payload.client.trim() === '')) {
    delete payload.client
  }
  if (
    !payload.seguradora ||
    (typeof payload.seguradora === 'string' && payload.seguradora.trim() === '')
  ) {
    payload.seguradora = null
  }
  if (
    payload.tipo_de_venda !== 'Parceiro' ||
    !payload.parceiro ||
    (typeof payload.parceiro === 'string' && payload.parceiro.trim() === '')
  ) {
    payload.parceiro = null
    payload.percentual_repasse = 0
    payload.valor_repasse = 0
  }

  // ETAPA 2A: Modelo de comissão e personalização
  if (payload.comissao_personalizada) {
    payload.comissao_personalizada = true
    payload.modelo_comissao = null
  } else if (
    payload.modelo_comissao &&
    typeof payload.modelo_comissao === 'string' &&
    payload.modelo_comissao.trim() !== ''
  ) {
    payload.modelo_comissao = payload.modelo_comissao.trim()
    payload.comissao_personalizada = false
  } else {
    payload.modelo_comissao = null
    payload.comissao_personalizada = false
  }

  // Dates & financial tracking
  if ('data_pagamento_parceiro' in data) {
    if (
      !payload.data_pagamento_parceiro ||
      (typeof payload.data_pagamento_parceiro === 'string' &&
        payload.data_pagamento_parceiro.trim() === '')
    ) {
      payload.data_pagamento_parceiro = null
    } else {
      payload.data_pagamento_parceiro = formatDateForInput(payload.data_pagamento_parceiro)
    }
  } else {
    delete payload.data_pagamento_parceiro
  }

  if ('data_recebimento_comissao' in data) {
    if (
      !payload.data_recebimento_comissao ||
      (typeof payload.data_recebimento_comissao === 'string' &&
        payload.data_recebimento_comissao.trim() === '')
    ) {
      payload.data_recebimento_comissao = null
    } else {
      payload.data_recebimento_comissao = formatDateForInput(payload.data_recebimento_comissao)
    }
  } else {
    delete payload.data_recebimento_comissao
  }

  if ('data_cancelamento' in data) {
    if (
      !payload.data_cancelamento ||
      (typeof payload.data_cancelamento === 'string' && payload.data_cancelamento.trim() === '')
    ) {
      payload.data_cancelamento = null
    } else {
      payload.data_cancelamento = formatDateForInput(payload.data_cancelamento)
    }
  } else {
    delete payload.data_cancelamento
  }

  if ('motivo_cancelamento' in data) {
    payload.motivo_cancelamento = data.motivo_cancelamento
      ? String(data.motivo_cancelamento).trim()
      : ''
  } else {
    delete payload.motivo_cancelamento
  }

  if (!('pago_parceiro' in data)) {
    delete payload.pago_parceiro
  }
  // Bloquear alteração direta de comissao_recebida em updates normais de apólices
  // O status de comissão deve ser gerenciado exclusivamente via createComissaoRecebimento/deleteComissaoRecebimento
  delete payload.comissao_recebida
  delete payload.data_recebimento_comissao

  if (
    !payload.renewal_date ||
    (typeof payload.renewal_date === 'string' && payload.renewal_date.trim() === '')
  ) {
    payload.renewal_date = null
  } else {
    payload.renewal_date = formatDateForInput(payload.renewal_date)
  }

  if (payload.start_date) {
    payload.start_date = formatDateForInput(payload.start_date) || todayLocalDate()
  } else {
    payload.start_date = todayLocalDate()
  }

  // Data fim: quando o ramo é Consórcio (ou a apólice é marcada como não
  // renovável) e a data vier vazia, salvamos SEM data fim — o prazo é o próprio
  // parcelamento e a esteira de renovação não se aplica. NUNCA fabricamos
  // hoje+365d por baixo dos panos. Demais ramos sem data recebem o fallback
  // hoje+1 ano (comportamento mantido).
  const isConsorcio = ['CONSÓRCIO', 'CONSORCIO'].includes(String(tipoSeguro || '').toUpperCase())
  const isNaoRenovavel =
    payload.nao_renovavel === true ||
    ['CONSÓRCIO', 'CONSORCIO', 'VIAGEM', 'SAÚDE', 'SAUDE'].includes(
      String(tipoSeguro || '').toUpperCase(),
    )
  if (payload.end_date) {
    payload.end_date =
      formatDateForInput(payload.end_date) || toLocalDate(new Date(Date.now() + 365 * 86400000))
  } else if (isConsorcio || isNaoRenovavel) {
    payload.end_date = null
  } else {
    payload.end_date = toLocalDate(new Date(Date.now() + 365 * 86400000))
  }

  // Preservar previous_policy explicitamente quando informado
  if ('previous_policy' in data) {
    payload.previous_policy =
      data.previous_policy &&
      typeof data.previous_policy === 'string' &&
      data.previous_policy.trim() !== ''
        ? data.previous_policy.trim()
        : null
  }

  // Remove expand helper property before sending to PocketBase
  delete payload.expand

  // Remove system fields that should never be sent on create or update
  delete payload.id
  delete payload.created
  delete payload.updated
  delete payload.policy_code

  return normalizePolicyPayload(payload)
}

export const sortPoliciesPrioritized = (policies: Policy[]): Policy[] => {
  const getStatusPriority = (status: string) => {
    if (status === 'Ativa') return 1
    if (status === 'Renovação Pendente') return 2
    if (status === 'Vencida' || status === 'Expirada') return 3
    if (status === 'Cancelada') return 4
    return 5
  }

  return [...policies].sort((a, b) => {
    const prioA = getStatusPriority(a.status)
    const prioB = getStatusPriority(b.status)
    if (prioA !== prioB) return prioA - prioB

    // Dentro do mesmo grupo de status, ordenar por código decrescente (mais recente cadastrada primeiro)
    const codeA = Number(a.policy_code) || 0
    const codeB = Number(b.policy_code) || 0
    if (codeA !== codeB) return codeB - codeA

    // Fallback estável por data de início de vigência / criação
    const dateA = a.start_date || a.created || ''
    const dateB = b.start_date || b.created || ''
    if (dateA !== dateB) return dateB.localeCompare(dateA)

    return (b.id || '').localeCompare(a.id || '')
  })
}

export const syncExpiredPolicies = async (policies: Policy[]): Promise<Policy[]> => {
  const today = todayLocalDate()
  const toUpdate: Policy[] = []

  const updatedPolicies = policies.map((p) => {
    const end = p.end_date ? p.end_date.split('T')[0].split(' ')[0] : ''
    if (p.status === 'Ativa' && end && end < today) {
      toUpdate.push(p)
      return { ...p, status: 'Vencida' as const }
    }
    return p
  })

  // Se houver apólices que expiraram, atualiza de forma assíncrona no backend.
  // Cada transição é registrada (id da apólice, de → para) para auditoria.
  if (toUpdate.length > 0) {
    console.info(
      `[syncExpiredPolicies] ${toUpdate.length} apólice(s) Ativa → Vencida em ${today}:`,
      toUpdate.map((p) => ({ id: p.id, de: 'Ativa', para: 'Vencida', end_date: p.end_date })),
    )
    Promise.allSettled(
      toUpdate.map((p) =>
        pb
          .collection('policies')
          .update(p.id, { status: 'Vencida' })
          .then(() => {
            console.info(
              `[syncExpiredPolicies] transição gravada — apólice ${p.id} (${p.policy_number || 'sem número'}): Ativa → Vencida`,
            )
          })
          .catch((err) => {
            console.warn(`[syncExpiredPolicies] falha ao gravar Vencida na apólice ${p.id}:`, err)
          }),
      ),
    ).catch(() => {})
  }

  return updatedPolicies
}

export const getPolicies = async (
  filterString?: string,
  searchQuery?: string,
  nameSearch?: string,
): Promise<Policy[]> => {
  let filter = filterString || ''
  if (nameSearch && nameSearch.trim()) {
    const sanitizedName = nameSearch.trim().replace(/"/g, '')
    const qName = `client.name ~ "${sanitizedName}"`
    filter = filter ? `${filter} && (${qName})` : qName
  }
  filter = withOrgFilter(filter)
  const rawList = await pb.collection('policies').getFullList<Policy>({
    expand: 'client,seguradora,parceiro,modelo_comissao,previous_policy,previous_policy.seguradora',
    filter,
    sort: '-created',
  })

  const syncedList = await syncExpiredPolicies(rawList)
  // Listagem/busca/exportação exibem o veículo VIGENTE (do endosso mais recente, quando houver).
  // Apenas em memória: o registro da apólice mantém o veículo original como histórico.
  return sortPoliciesPrioritized(await anexarVeiculoVigente(syncedList))
}
export const getPolicy = async (id: string) => {
  return pb.collection('policies').getOne<Policy>(id, {
    expand: 'client,seguradora,parceiro,modelo_comissao,previous_policy,previous_policy.seguradora',
  })
}

/**
 * Prepara payload para ATUALIZAÇÃO PARCIAL de apólice existente.
 * REGRA CRÍTICA DE SANEAMENTO:
 * Uma atualização parcial NUNCA pode inventar, zerar ou preencher campos que NÃO foram enviados no payload.
 * Trata zero como número válido (diferenciando de null/undefined).
 */
export function preparePolicyUpdatePayload(data: Partial<Policy> & Record<string, any>) {
  const payload: Record<string, any> = {}

  // Copia estritamente os campos presentes em `data`
  for (const key of Object.keys(data)) {
    if (['id', 'created', 'updated', 'policy_code', 'expand'].includes(key)) continue
    // Não permitir sobrescrita arbitrária de comissão_recebida via update genérico
    if (key === 'comissao_recebida') continue

    const val = (data as Record<string, any>)[key]

    // Formatação de valores numéricos explícitos (zero é preservado!)
    if (
      [
        'valor_bruto',
        'valor_liquido',
        'premium_amount',
        'commission_percent',
        'commission',
        'iss',
        'percentual_repasse',
        'valor_repasse',
      ].includes(key)
    ) {
      if (val !== undefined && val !== null && val !== '') {
        payload[key] = Math.round(Number(val) * 100) / 100
      }
      continue
    }

    if (key === 'parcelas' || key === 'qtde_parcelas_esperadas') {
      if (val !== undefined) {
        payload[key] = val != null && val !== '' ? Math.round(Number(val)) : null
      }
      continue
    }

    // Datas: formatação limpa se enviadas
    if (
      [
        'start_date',
        'end_date',
        'renewal_date',
        'data_pagamento_parceiro',
        'data_recebimento_comissao',
        'data_cancelamento',
      ].includes(key)
    ) {
      if (val !== undefined) {
        payload[key] = val ? formatDateForInput(val) : null
      }
      continue
    }

    // Relacionamentos: evitar string vazia ""
    if (['client', 'seguradora', 'parceiro', 'previous_policy', 'modelo_comissao'].includes(key)) {
      if (val !== undefined) {
        payload[key] = typeof val === 'string' && val.trim() === '' ? null : val
      }
      continue
    }

    // Strings de texto
    if (typeof val === 'string') {
      payload[key] = val.trim()
      continue
    }

    // Outros tipos primitivos (booleanos, objetos, etc.)
    if (val !== undefined) {
      payload[key] = val
    }
  }

  // Se tipo_de_seguro foi enviado, ajustar coverage_type correspondente apenas se não enviado
  if ('tipo_de_seguro' in data && !('coverage_type' in payload)) {
    const validCoverageTypes = ['Auto', 'Vida', 'Residencial', 'Empresarial', 'Saúde', 'Outros']
    payload.coverage_type = validCoverageTypes.includes(data.tipo_de_seguro!)
      ? data.tipo_de_seguro
      : 'Outros'
  }

  return normalizePolicyPayload(payload)
}

export const createPolicy = async (data: Partial<Policy>) => {
  const cleanData = preparePolicyPayload(data)
  const created = await pb.collection('policies').create<Policy>(cleanData)

  // Se houver modelo ou customização de comissão, dispara sync de previsões
  try {
    const { syncPrevisoesForPolicy } = await import('@/services/modelos-comissao')
    await syncPrevisoesForPolicy(created)
  } catch {
    /* intentionally ignored */
  }

  return created
}

export const updatePolicy = async (id: string, data: Partial<Policy>) => {
  const cleanData = preparePolicyUpdatePayload(data)
  const updated = await pb.collection('policies').update<Policy>(id, cleanData)

  // Se houver modelo ou customização de comissão, dispara sync de previsões
  try {
    const { syncPrevisoesForPolicy } = await import('@/services/modelos-comissao')
    await syncPrevisoesForPolicy(updated)
  } catch {
    /* intentionally ignored */
  }

  return updated
}

/**
 * Cancelamento dedicado de apólice.
 * Altera EXCLUSIVAMENTE status, data_cancelamento e motivo_cancelamento.
 * Todo o restante da apólice (valores financeiros, seguradora, parceiro, vigências, ramo) permanece intacto.
 */
export const cancelPolicy = async (
  id: string,
  data: { data_cancelamento: string; motivo_cancelamento: string },
) => {
  const cancelDateFormatted = formatDateForInput(data.data_cancelamento) || todayLocalDate()
  const motivoFormatted = data.motivo_cancelamento ? String(data.motivo_cancelamento).trim() : ''

  // 1. Atualizar a apólice preservando todos os dados financeiros existentes
  const updatedPolicy = await pb.collection('policies').update<Policy>(id, {
    status: 'Cancelada',
    data_cancelamento: cancelDateFormatted,
    motivo_cancelamento: motivoFormatted,
  })

  // 2. ITEM 11: Cancelamento inteligente de previsões futuras pendentes.
  // Previsões futuras estritamente 'Pendente' viram status 'Cancelada' (sem apagar do histórico),
  // deixando de contar como recebível. Recebimentos parciais e recebidos permanecem intactos.
  try {
    const previsoes = await pb.collection('comissoes_previstas').getFullList<ComissaoPrevista>({
      filter: `policy = "${id}"`,
    })

    const recebimentos = await pb.collection('comissao_recebimentos').getFullList({
      filter: `policy = "${id}"`,
    })

    for (const prev of previsoes) {
      const temRecebimento = recebimentos.some((r) => r.comissao_prevista === prev.id)
      if (prev.status === 'Pendente' && !temRecebimento) {
        await pb.collection('comissoes_previstas').update(prev.id, {
          status: 'Cancelada',
          observacao: prev.observacao
            ? `${prev.observacao} [Cancelada junto à apólice em ${cancelDateFormatted}]`
            : `Cancelada junto à apólice em ${cancelDateFormatted}`,
        })
      }
    }
  } catch {
    /* intentionally ignored */
  }

  return updatedPolicy
}

export const updatePolicyFinancial = async (
  id: string,
  data: {
    pago_parceiro?: boolean
    data_pagamento_parceiro?: string | null
    forma_pagamento_repasse?: string | null
    comissao_recebida?: boolean
    data_recebimento_comissao?: string | null
    comissao_alerta_60d_ignorado?: boolean
    comissao_alerta_60d_ignorado_data?: string | null
    comissao_alerta_60d_ignorado_motivo?: string | null
  },
) => {
  if (data.comissao_recebida === true && !data.data_recebimento_comissao) {
    throw new Error('A data de recebimento é obrigatória ao marcar a comissão como recebida.')
  }
  return pb.collection('policies').update<Policy>(id, data)
}

/**
 * Marca uma apólice para ser ignorada do alerta de comissões sem baixa há mais de 60 dias.
 * Não exclui dados financeiros nem altera valores — apenas registra a flag e timestamp.
 */
export const dispensarAlertaComissao60 = async (
  policyId: string,
  motivo = 'Dispensado manualmente pelo usuário',
) => {
  const hoje = todayLocalDate()
  return pb.collection('policies').update<Policy>(policyId, {
    comissao_alerta_60d_ignorado: true,
    comissao_alerta_60d_ignorado_data: hoje,
    comissao_alerta_60d_ignorado_motivo: motivo,
  })
}

/**
 * Marca múltiplas apólices para serem ignoradas do alerta de 60 dias em lote.
 */
export const dispensarAlertaComissao60Batch = async (
  policyIds: string[],
  motivo = 'Dispensado em lote pelo usuário',
) => {
  const hoje = todayLocalDate()
  const results = await Promise.all(
    policyIds.map((id) =>
      pb
        .collection('policies')
        .update<Policy>(id, {
          comissao_alerta_60d_ignorado: true,
          comissao_alerta_60d_ignorado_data: hoje,
          comissao_alerta_60d_ignorado_motivo: motivo,
        })
        .catch(() => null),
    ),
  )
  return results.filter(Boolean).length
}

export const deletePolicy = async (id: string) => {
  return pb.collection('policies').delete(id)
}

export const deletePolicyWithRelations = async (id: string) => {
  try {
    const receipts = await pb
      .collection('comissao_recebimentos')
      .getFullList({ filter: `policy = "${id}"` })
    for (const r of receipts) {
      await pb.collection('comissao_recebimentos').delete(r.id)
    }
  } catch {
    /* intentionally ignored */
  }
  const payments = await pb.collection('payments').getFullList({ filter: `policy = "${id}"` })
  for (const p of payments) {
    await pb.collection('payments').delete(p.id)
  }
  const reminders = await pb.collection('reminders').getFullList({ filter: `policy = "${id}"` })
  for (const r of reminders) {
    await pb.collection('reminders').delete(r.id)
  }
  try {
    const endorsements = await pb
      .collection('endorsements')
      .getFullList({ filter: `policy = "${id}"` })
    for (const e of endorsements) {
      await pb.collection('endorsements').delete(e.id)
    }
  } catch {
    /* intentionally ignored */
  }
  try {
    const prevs = await pb
      .collection('comissoes_previstas')
      .getFullList({ filter: `policy = "${id}"` })
    for (const p of prevs) {
      await pb.collection('comissoes_previstas').delete(p.id)
    }
  } catch {
    /* intentionally ignored */
  }
  await pb.collection('policies').delete(id)
}

export function prepareRenewalData(policy: Policy, endorsements?: Endorsement[]): Partial<Policy> {
  const data: any = { ...policy }
  delete data.id
  delete data.expand
  delete data.created
  delete data.updated
  delete data.policy_code

  // Veículo vigente: se houver endossos, pega do mais recente com dados de veículo
  const veiculo = getVeiculoVigente(policy, endorsements || [])
  data.placa = veiculo.placa || ''
  data.chassi = veiculo.chassi || ''
  data.modelo_veiculo = veiculo.modelo_veiculo || ''
  data.ano_fabricacao = veiculo.ano_fabricacao || null
  data.ano_modelo = veiculo.ano_modelo || null

  // Identificação da anterior para a nota de histórico
  const numAnterior = policy.policy_number || policy.numero_proposta || policy.id
  const notaRenovacao = `Renovação da apólice anterior nº ${numAnterior}.`
  const previousNotes = (policy.notes || '').trim()
  const combinedNotes = previousNotes ? `${notaRenovacao}\n\n${previousNotes}` : notaRenovacao

  // Determinar vigência da renovação:
  // start_date = end_date da anterior (quando a anterior termina)
  // end_date = mesmo dia/mês do ano seguinte (+1 ano, com clamp para 29/02 em ano não bissexto)
  // Se end_date estiver vazia ou inválida, fallback para hoje / hoje+1 ano.
  let startDate = todayLocalDate()
  let endDate = toLocalDate(new Date(Date.now() + 365 * 86400000))

  const rawEndDate = extractDatePart(policy.end_date)
  if (rawEndDate && /^\d{4}-\d{2}-\d{2}$/.test(rawEndDate)) {
    const parts = rawEndDate.split('-')
    const y = parseInt(parts[0], 10)
    const m = parseInt(parts[1], 10)
    const d = parseInt(parts[2], 10)

    if (!isNaN(y) && !isNaN(m) && !isNaN(d) && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      startDate = rawEndDate
      const targetYear = y + 1
      const targetMonthIndex = m - 1
      const daysInTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate()
      const clampedDay = Math.min(d, daysInTargetMonth)
      const mStr = String(m).padStart(2, '0')
      const dStr = String(clampedDay).padStart(2, '0')
      endDate = `${targetYear}-${mStr}-${dStr}`
    }
  }

  return {
    ...data,
    numero_proposta: '',
    policy_number: '',
    start_date: startDate,
    end_date: endDate,
    renewal_date: undefined,
    status: 'Ativa',
    comissao_recebida: false,
    data_recebimento_comissao: null,
    data_cancelamento: null,
    motivo_cancelamento: '',
    pago_parceiro: false,
    data_pagamento_parceiro: null,
    previous_policy: policy.id,
    notes: combinedNotes,
  }
}

export const countActivePolicies = async () => {
  const today = todayLocalDate()
  // Apólices sem data de fim (ex.: consórcio, sem renovação) também são ativas.
  const result = await pb.collection('policies').getList(1, 1, {
    filter: `status = "Ativa" && (end_date >= "${today}" || end_date = "" || end_date = null)`,
  })
  return result.totalItems
}
