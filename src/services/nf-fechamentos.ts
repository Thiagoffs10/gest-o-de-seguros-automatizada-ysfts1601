import pb from '@/lib/pocketbase/client'
import { getOrgId, withOrgFilter } from '@/lib/tenant'
import { NfFechamento } from '@/types'

const COLLECTION = 'nf_fechamentos'

export interface CreateNfFechamentoPayload {
  organization?: string
  seguradora: string
  competencia: string // "MM/YYYY"
  valor_bruto: number
  valor_iss: number
  valor_liquido: number
  nf_emitida?: boolean
  data_emissao_nf?: string | null
  observacao?: string
}

export interface UpdateNfFechamentoPayload {
  valor_bruto?: number
  valor_iss?: number
  valor_liquido?: number
  nf_emitida?: boolean
  data_emissao_nf?: string | null
  observacao?: string
}

function toModel(rec: any): NfFechamento {
  return {
    id: rec.id,
    organization: rec.organization || '',
    seguradora: rec.seguradora || '',
    competencia: rec.competencia || '',
    valor_bruto: Number(rec.valor_bruto) || 0,
    valor_iss: Number(rec.valor_iss) || 0,
    valor_liquido: Number(rec.valor_liquido) || 0,
    nf_emitida: Boolean(rec.nf_emitida),
    data_emissao_nf: rec.data_emissao_nf ? String(rec.data_emissao_nf).slice(0, 10) : undefined,
    observacao: rec.observacao || undefined,
    created: rec.created,
    updated: rec.updated,
    expand: rec.expand
      ? {
          seguradora: rec.expand.seguradora,
        }
      : undefined,
  }
}

/** Lista os lançamentos de uma competência ("MM/YYYY"), isolados por organização. */
export async function getNfFechamentos(competencia?: string): Promise<NfFechamento[]> {
  let filter = withOrgFilter('')
  if (competencia) {
    const escaped = competencia.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    filter = filter ? `(${filter}) && competencia="${escaped}"` : `competencia="${escaped}"`
  }
  const list = await pb.collection(COLLECTION).getFullList({
    filter,
    sort: '-updated',
    expand: 'seguradora',
  })
  return list.map(toModel)
}

/** Cria (ou preenche, se já existir) o lançamento de uma seguradora numa competência. */
export async function upsertNfFechamento(
  payload: CreateNfFechamentoPayload,
): Promise<NfFechamento> {
  const orgId = payload.organization || getOrgId() || ''
  const data: Record<string, unknown> = {
    organization: orgId,
    seguradora: payload.seguradora,
    competencia: payload.competencia,
    valor_bruto: payload.valor_bruto,
    valor_iss: payload.valor_iss,
    valor_liquido: payload.valor_liquido,
    nf_emitida: payload.nf_emitida ?? false,
    data_emissao_nf: payload.data_emissao_nf || null,
    observacao: payload.observacao || '',
  }

  // Uma linha por seguradora por competência: se já existir, atualiza.
  const escapedComp = payload.competencia.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const filter = withOrgFilter(`seguradora="${payload.seguradora}" && competencia="${escapedComp}"`)
  const existing = await pb.collection(COLLECTION).getList(1, 1, { filter })
  if (existing.items.length > 0) {
    const rec = await pb.collection(COLLECTION).update(existing.items[0].id, data)
    return toModel(rec)
  }
  const rec = await pb.collection(COLLECTION).create(data)
  return toModel(rec)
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
