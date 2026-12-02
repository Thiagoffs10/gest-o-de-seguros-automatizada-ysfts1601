/// <reference lib="dom" />
import { NfEmissor, NfFechamento } from '@/types'
import { getOrgId, withOrgFilter } from '@/lib/tenant'
import pb from '@/lib/pocketbase/client'

const COLLECTION = 'nf_emissores'

export interface CreateNfEmissorPayload {
  organization?: string
  nome: string
  ramo?: string
  cnpj?: string
  ativo?: boolean
  observacao?: string
}

export interface UpdateNfEmissorPayload {
  nome?: string
  ramo?: string
  cnpj?: string
  ativo?: boolean
  observacao?: string
}

function toModel(rec: any): NfEmissor {
  return {
    id: rec.id,
    organization: rec.organization || '',
    nome: rec.nome || '',
    ramo: rec.ramo || '',
    cnpj: rec.cnpj || '',
    ativo: rec.ativo === undefined ? true : Boolean(rec.ativo),
    observacao: rec.observacao || '',
    created: rec.created,
    updated: rec.updated,
  }
}

/** Lista os emissores de NF da organização (com filtro opcional por busca). */
export async function getNfEmissores(busca?: string): Promise<NfEmissor[]> {
  let filter = withOrgFilter('')
  if (busca && busca.trim()) {
    const escaped = busca.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    const buscaFilter = `(nome~"${escaped}" || ramo~"${escaped}" || cnpj~"${escaped}")`
    filter = filter ? `(${filter}) && ${buscaFilter}` : buscaFilter
  }
  const list = await pb.collection(COLLECTION).getFullList({
    filter,
    sort: 'nome',
  })
  return list.map(toModel)
}

export async function createNfEmissor(payload: CreateNfEmissorPayload): Promise<NfEmissor> {
  const rec = await pb.collection(COLLECTION).create({
    organization: payload.organization || getOrgId() || '',
    nome: payload.nome,
    ramo: payload.ramo || '',
    cnpj: payload.cnpj || '',
    ativo: payload.ativo ?? true,
    observacao: payload.observacao || '',
  })
  return toModel(rec)
}

export async function updateNfEmissor(
  id: string,
  payload: UpdateNfEmissorPayload,
): Promise<NfEmissor> {
  const rec = await pb.collection(COLLECTION).update(id, payload as Record<string, unknown>)
  return toModel(rec)
}

export async function deleteNfEmissor(id: string): Promise<void> {
  await pb.collection(COLLECTION).delete(id)
}
