import { Client, Policy } from '@/types'

/**
 * Ofertas de cross-sell do sistema (ordem de prioridade definida pelo usuário):
 * Saúde → Consórcio → Equipamentos/celular → Residencial.
 * A MESMA lógica de palavras-chave usada nos hooks de campanha
 * (pocketbase/hooks/campaign_daily_cron.js e campaign_prepare_daily.js).
 */
export const CROSS_SELL_OFERTAS = [
  { chave: 'saude', label: 'Saúde', keywords: ['saúde', 'saude', 'médic', 'medic', 'odonto'] },
  {
    chave: 'consorcio',
    label: 'Consórcio',
    keywords: ['consórcio', 'consorcio', 'cota', 'carta de crédito', 'carta de credito'],
  },
  {
    chave: 'equipamentos',
    label: 'Equipamentos (Celular)',
    keywords: ['equipamento', 'celular', 'smartphone', 'portátil', 'portatil', 'notebook'],
  },
  {
    chave: 'residencial',
    label: 'Residencial',
    keywords: ['residencial', 'casa', 'lar', 'condomínio', 'condominio'],
  },
] as const

export type CrossSellChave = (typeof CROSS_SELL_OFERTAS)[number]['chave']

export interface OportunidadeCarteira {
  totalClientes: number
  clientesComOportunidade: number
  porProduto: { chave: CrossSellChave; label: string; count: number }[]
  clientesDetalhe: { id: string; nome: string; faltando: string[] }[]
}

/** Texto do ramo da apólice já normalizado (sem acento, minúsculo) */
const normalizarTexto = (v?: string | null): string =>
  (v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** A apólice pertence ao ramo da oferta? (mesma heurística de palavras-chave dos hooks) */
export const apoliceEhDaOferta = (p: Policy, ofertaChave: CrossSellChave): boolean => {
  const oferta = CROSS_SELL_OFERTAS.find((o) => o.chave === ofertaChave)
  if (!oferta) return false
  const texto = normalizarTexto(p.tipo_de_seguro || p.coverage_type)
  if (!texto) return false
  return oferta.keywords.some((k) => texto.includes(normalizarTexto(k)))
}

/** O cliente possui apólice ATIVA de pelo menos uma das ofertas? */
export const clientePossuiOferta = (
  clientPolicies: Policy[],
  ofertaChave: CrossSellChave,
): boolean => clientPolicies.some((p) => p.status === 'Ativa' && apoliceEhDaOferta(p, ofertaChave))

/**
 * Clientes que NÃO têm uma das ofertas de cross-sell com apólice ativa.
 * `faltando` lista os ramos que o cliente ainda não possui (na ordem de prioridade).
 */
export const computeOportunidadeCarteira = (
  clients: Client[],
  policies: Policy[],
): OportunidadeCarteira => {
  const policiesByClient = new Map<string, Policy[]>()
  for (const pol of policies) {
    if (!pol.client) continue
    const arr = policiesByClient.get(pol.client) || []
    arr.push(pol)
    policiesByClient.set(pol.client, arr)
  }

  const porProdutoCount: Record<string, number> = {}
  for (const o of CROSS_SELL_OFERTAS) porProdutoCount[o.chave] = 0

  const clientesDetalhe: OportunidadeCarteira['clientesDetalhe'] = []
  const clientesComOpp = new Set<string>()

  for (const client of clients) {
    const cPols = policiesByClient.get(client.id) || []
    const faltando: string[] = []
    for (const o of CROSS_SELL_OFERTAS) {
      if (!clientePossuiOferta(cPols, o.chave)) {
        faltando.push(o.label)
        porProdutoCount[o.chave]++
      }
    }
    if (faltando.length > 0) {
      clientesComOpp.add(client.id)
      clientesDetalhe.push({ id: client.id, nome: client.name, faltando })
    }
  }

  return {
    totalClientes: clients.length,
    clientesComOportunidade: clientesComOpp.size,
    porProduto: CROSS_SELL_OFERTAS.map((o) => ({
      chave: o.chave,
      label: o.label,
      count: porProdutoCount[o.chave],
    })),
    clientesDetalhe,
  }
}
