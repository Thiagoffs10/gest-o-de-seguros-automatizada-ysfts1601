import pb from '@/lib/pocketbase/client'
import { getOrgId, withOrgFilter } from '@/lib/tenant'
import { NfFechamento } from '@/types'

const COLLECTION = 'nf_fechamentos'

export interface CreateNfFechamentoPayload {
  organization?: string
  emissor: string
  competencia: string // "MM/YYYY"
  numero_nf?: string
  valor_bruto: number
  valor_iss: number
  valor_liquido: number
  saiu_impressao?: boolean
  nf_emitida?: boolean
  data_emissao_nf?: string | null
  observacao?: string
}

export interface UpdateNfFechamentoPayload {
  numero_nf?: string
  valor_bruto?: number
  valor_iss?: number
  valor_liquido?: number
  saiu_impressao?: boolean
  nf_emitida?: boolean
  data_emissao_nf?: string | null
  observacao?: string
}

function toModel(rec: any): NfFechamento {
  return {
    id: rec.id,
    organization: rec.organization || '',
    emissor: rec.emissor || '',
    seguradora: rec.seguradora || '',
    competencia: rec.competencia || '',
    numero_nf: rec.numero_nf || undefined,
    valor_bruto: Number(rec.valor_bruto) || 0,
    valor_iss: Number(rec.valor_iss) || 0,
    valor_liquido: Number(rec.valor_liquido) || 0,
    saiu_impressao: Boolean(rec.saiu_impressao),
    nf_emitida: Boolean(rec.nf_emitida),
    data_emissao_nf: rec.data_emissao_nf ? String(rec.data_emissao_nf).slice(0, 10) : undefined,
    observacao: rec.observacao || undefined,
    created: rec.created,
    updated: rec.updated,
    expand: rec.expand
      ? {
          emissor: rec.expand.emissor,
          seguradora: rec.expand.seguradora,
        }
      : undefined,
  }
}

/**
 * Lista os lançamentos da organização. Sem competência, traz TODAS as
 * competências (a aba filtra/agrupa no cliente conforme os filtros).
 */
export async function getNfFechamentos(competencia?: string): Promise<NfFechamento[]> {
  let filter = withOrgFilter('')
  if (competencia) {
    const escaped = competencia.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    filter = filter ? `(${filter}) && competencia="${escaped}"` : `competencia="${escaped}"`
  }
  const list = await pb.collection(COLLECTION).getFullList({
    filter,
    sort: '-updated',
    expand: 'emissor,seguradora',
  })
  return list.map(toModel)
}

/** Cria (ou preenche, se já existir) o lançamento de um emissor numa competência. */
export async function upsertNfFechamento(
  payload: CreateNfFechamentoPayload,
): Promise<NfFechamento> {
  const orgId = payload.organization || getOrgId() || ''
  const data: Record<string, unknown> = {
    organization: orgId,
    emissor: payload.emissor,
    competencia: payload.competencia,
    numero_nf: payload.numero_nf || '',
    valor_bruto: payload.valor_bruto,
    valor_iss: payload.valor_iss,
    valor_liquido: payload.valor_liquido,
    saiu_impressao: payload.saiu_impressao ?? false,
    nf_emitida: payload.nf_emitida ?? false,
    data_emissao_nf: payload.data_emissao_nf || null,
    observacao: payload.observacao || '',
  }

  // Uma linha por emissor por competência: se já existir, atualiza.
  // A criação tem retry update: se outro save (ou o mesmo onBlur em dobrado)
  // criar o lançamento entre a consulta e o create, o índice único
  // (organization, emissor, competencia) nega o create — em vez de estourar
  // "Value must be unique" para o usuário, refaz a busca e atualiza.
  const escapedComp = payload.competencia.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const inner = `emissor="${payload.emissor}" && competencia="${escapedComp}"`
  const filter = withOrgFilter(inner)
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const existing = await pb.collection(COLLECTION).getList(1, 1, { filter })
    if (existing.items.length > 0) {
      const rec = await pb.collection(COLLECTION).update(existing.items[0].id, data)
      return toModel(rec)
    }
    try {
      const rec = await pb.collection(COLLECTION).create(data)
      return toModel(rec)
    } catch (err: any) {
      const msg = typeof err?.response === 'object' ? JSON.stringify(err.response) : String(err)
      const unica = err?.status === 400 && /must be unique|unique/i.test(msg)
      if (!unica || tentativa > 0) throw err
    }
  }
  // Inalcançável (o loop sempre retorna ou lança), mas o TypeScript exige.
  throw new Error('Falha ao salvar lançamento de nota fiscal')
}

export async function updateNfFechamento(
  id: string,
  payload: UpdateNfFechamentoPayload,
): Promise<NfFechamento> {
  const rec = await pb.collection(COLLECTION).update(id, payload as Record<string, unknown>)
  return toModel(rec)
}

export async function deleteNfFechamento(id: string): Promise<void> {
  await pb.collection(COLLECTION).delete(id)
}
