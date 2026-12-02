import { NfEmissor, NfFechamento } from '@/types'
import { getOrgId, withOrgFilter } from '@/lib/tenant'
import pb from '@/lib/pocketbase/client'

const COLLECTION = 'nf_fechamentos'

export interface CreateNfFechamentoPayload {
  organization?: string
  emissor: string
  competencia: string
  valor_bruto?: number
  valor_iss?: number
  valor_liquido?: number
  numero_nf?: string
  data_emissao_nf?: string
  saiu_impressao?: boolean
  nf_emitida?: boolean
}

export interface UpdateNfFechamentoPayload {
  valor_bruto?: number
  valor_iss?: number
  valor_liquido?: number
  numero_nf?: string
  data_emissao_nf?: string
  saiu_impressao?: boolean
  nf_emitida?: boolean
}

function toModel(rec: any): NfFechamento {
  return {
    id: rec.id,
    organization: rec.organization || '',
    emissor: rec.emissor || '',
    seguradora: rec.seguradora || '',
    competencia: rec.competencia || '',
    numero_nf: rec.numero_nf || '',
    valor_bruto: rec.valor_bruto ?? 0,
    valor_iss: rec.valor_iss ?? 0,
    valor_liquido: rec.valor_liquido ?? 0,
    saiu_impressao: Boolean(rec.saiu_impressao),
    nf_emitida: Boolean(rec.nf_emitida),
    data_emissao_nf: rec.data_emissao_nf || '',
    created: rec.created,
    updated: rec.updated,
    expand: {
      emissor: rec.expand?.emissor
        ? {
            id: rec.expand.emissor.id,
            organization: rec.expand.emissor.organization || '',
            nome: rec.expand.emissor.nome || '',
            ramo: rec.expand.emissor.ramo || '',
            cnpj: rec.expand.emissor.cnpj || '',
            ativo:
              rec.expand.emissor.ativo === undefined ? true : Boolean(rec.expand.emissor.ativo),
            observacao: rec.expand.emissor.observacao || '',
            created: rec.expand.emissor.created || rec.created,
            updated: rec.expand.emissor.updated || rec.updated,
          }
        : undefined,
      seguradora: rec.expand?.seguradora,
    },
  }
}

function baseNfFilter(): string {
  return withOrgFilter('')
}

/**
 * Lista os fechamentos de NF de uma competência ("MM/YYYY"),
 * com o emissor expandido (nome, ramo, CNPJ, observação).
 */
export async function getNfFechamentos(competencia: string): Promise<NfFechamento[]> {
  if (!competencia) return []
  let filter = `competencia="${competencia}"`
  const org = baseNfFilter()
  if (org) filter = `(${org}) && ${filter}`
  const list = await pb.collection(COLLECTION).getFullList({
    filter,
    sort: '-created',
    expand: 'emissor,seguradora',
  })
  return list.map(toModel)
}

/**
 * Upsert de fechamento de NF por (emissor, competência).
 * Tenta criar; se o índice único de (org, emissor, competência) recusar,
 * busca o registro existente e atualiza (com retry de segurança).
 */
export async function upsertNfFechamento(payload: CreateNfFechamentoPayload): Promise<void> {
  const body = {
    organization: payload.organization || getOrgId() || '',
    emissor: payload.emissor,
    competencia: payload.competencia,
    valor_bruto: payload.valor_bruto ?? 0,
    valor_iss: payload.valor_iss ?? 0,
    valor_liquido: payload.valor_liquido ?? 0,
    numero_nf: payload.numero_nf || '',
    data_emissao_nf: payload.data_emissao_nf || '',
    saiu_impressao: payload.saiu_impressao ?? false,
    nf_emitida: payload.nf_emitida ?? false,
  }

  try {
    await pb.collection(COLLECTION).create(body)
  } catch (createError) {
    // O índice único (organization, emissor, competencia) recusou o create:
    // localiza o registro existente e atualiza.
    try {
      const existing = await pb
        .collection(COLLECTION)
        .getFirstListItem(`emissor="${payload.emissor}" && competencia="${payload.competencia}"`)
      await pb.collection(COLLECTION).update(existing.id, body)
      return
    } catch {
      // Nem o create nem o update: devolve o erro original de create.
      throw createError
    }
  }
}

/** Atualiza campos de um fechamento existente (salvamento no onBlur da grade). */
export async function updateNfFechamento(
  id: string,
  payload: UpdateNfFechamentoPayload,
): Promise<void> {
  await pb.collection(COLLECTION).update(id, payload as Record<string, unknown>)
}

/** Remove um fechamento de NF (linha da grade). */
export async function deleteNfFechamento(id: string): Promise<void> {
  await pb.collection(COLLECTION).delete(id)
}
