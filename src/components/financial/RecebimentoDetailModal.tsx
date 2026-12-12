import React, { useMemo, useState } from 'react'
import { useDebounce } from '@/hooks/use-debounce'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Policy, ComissaoRecebimento, ComissaoPrevista, Seguradora } from '@/types'
import { formatCurrency, formatDateDisplay } from '@/lib/utils'
import {
  inferirCompetenciaRecebimento,
  reconciliarRecebimentosComPrevisoes,
} from '@/services/comissao-recebimentos'
import { DatePeriod, isCompetenciaInPeriod } from '@/lib/date-filter'
import { aplicarImpostoSeguradora, getSeguradoraImpostoPct } from '@/lib/comissao-bruto-liquido'
import {
  CheckCircle2,
  Clock,
  AlertCircle,
  Search,
  ChevronLeft,
  ChevronRight,
  TrendingDown,
  Download,
  Loader2,
} from 'lucide-react'
import { exportFinancialListingPDF, slugifyFilename } from '@/lib/financial-pdf'

export type RecebimentoDetailType =
  | 'recebida'
  | 'parcial'
  | 'nao_recebida'
  | 'saldo_total'
  | 'sem_previsao'
  | 'total_acumulado'

export interface CompetenciaGroupData<T> {
  key: string // chave de agrupamento, ex: "09/2026" ou "SEM_PREVISAO"
  label: string // rótulo legível, ex: "SET/26" ou "Sem Previsão"
  rows: T[]
  subtotalPrevisto: number
  subtotalRecebido: number
  subtotalSaldo: number
  subtotalPrevistoLiquido?: number
  subtotalSaldoLiquido?: number
  count: number
}

// Meses em português para rótulos legíveis
const MESES_ABREV = [
  'JAN',
  'FEV',
  'MAR',
  'ABR',
  'MAI',
  'JUN',
  'JUL',
  'AGO',
  'SET',
  'OUT',
  'NOV',
  'DEZ',
]

/**
 * Converte chave de competência "MM/YYYY" para rótulo legível "MMM/YY" (ex: "09/2026" -> "SET/26").
 * Retorna fallback se não tiver formato MM/YYYY.
 */
export function formatCompetenciaGroupLabel(comp?: string | null): string {
  if (!comp || comp === 'SEM_PREVISAO' || comp === 'Sem Data' || comp === '-') {
    return 'Sem Previsão'
  }
  if (comp.includes('/')) {
    const [mStr, yStr] = comp.trim().split('/')
    const mNum = parseInt(mStr, 10)
    if (mNum >= 1 && mNum <= 12) {
      const shortYear = yStr ? yStr.slice(-2) : ''
      return `${MESES_ABREV[mNum - 1]}/${shortYear}`
    }
  }
  return comp
}

/**
 * Ordena chaves de competência em ordem cronológica (MM/YYYY), com 'SEM_PREVISAO'/'Sem Previsão' por último.
 */
export function compareCompetencias(aKey: string, bKey: string): number {
  const isASemPrevisao = aKey === 'SEM_PREVISAO' || aKey === 'Sem Previsão' || !aKey.includes('/')
  const isBSemPrevisao = bKey === 'SEM_PREVISAO' || bKey === 'Sem Previsão' || !bKey.includes('/')

  if (isASemPrevisao && isBSemPrevisao) return 0
  if (isASemPrevisao) return 1
  if (isBSemPrevisao) return -1

  const [ma, ya] = aKey.split('/').map(Number)
  const [mb, yb] = bKey.split('/').map(Number)
  if (ya !== yb) return ya - yb
  return ma - mb
}

/** Valor em destaque na base BRUTO (bate com o mapa da seguradora) com o líquido rotulado ao lado. */
function ValorDuplo({
  bruto,
  liquido,
  baseLiquida = false,
  corBruto = 'text-slate-900',
  corLiquido = 'text-slate-500',
}: {
  bruto?: number
  liquido: number
  baseLiquida?: boolean
  corBruto?: string
  corLiquido?: string
}) {
  if (baseLiquida) {
    return (
      <span className="inline-flex flex-col items-end leading-tight">
        <span className={`font-bold ${corBruto}`}>R$ {formatCurrency(bruto ?? liquido)}</span>
        <span className="text-[10px] text-slate-400 font-normal">(base líquida)</span>
      </span>
    )
  }
  const b = Math.round((bruto ?? 0) * 100) / 100
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span className={`font-bold ${corBruto}`}>R$ {formatCurrency(b)}</span>
      {Math.round(liquido * 100) / 100 !== b && (
        <span className={`text-[10px] font-normal ${corLiquido}`}>
          Líq: R$ {formatCurrency(liquido)}
        </span>
      )}
    </span>
  )
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  type: RecebimentoDetailType | null
  periodLabel: string
  // Dados de recebimentos do período (para tipo 'recebida')
  recsInPeriod: ComissaoRecebimento[]
  allPolicies: Policy[]
  // Dados das vendas do período para saldo parcial, pendente e saldo total
  periodStartPolicies: Policy[]
  receivedGrossByPolicy: Map<string, number>
  lastReceiptDateByPolicy: Map<string, string>
  // Breakdown oficial do card recebida
  systemReceivedCommissions: number
  legacyReceivedCommissions: number
  allComissoesPrevistasList?: ComissaoPrevista[]
  recebimentos?: ComissaoRecebimento[]
  receivedNetByPolicy?: Map<string, number>
  period?: DatePeriod
  seguradoras?: Seguradora[]
}

const PAGE_SIZE = 10

export function RecebimentoDetailModal({
  open,
  onOpenChange,
  type,
  periodLabel,
  recsInPeriod,
  allPolicies,
  periodStartPolicies,
  receivedGrossByPolicy,
  lastReceiptDateByPolicy,
  systemReceivedCommissions,
  legacyReceivedCommissions,
  allComissoesPrevistasList = [],
  recebimentos = [],
  receivedNetByPolicy = new Map(),
  period,
  seguradoras = [],
}: Props) {
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 300)

  // Resolve a seguradora (por id ou nome) para aplicar o imposto % (bruto -> líquido)
  const resolverSeguradora = useMemo(() => {
    const byId = new Map<string, Seguradora>()
    const byNome = new Map<string, Seguradora>()
    for (const s of seguradoras) {
      byId.set(s.id, s)
      byNome.set((s.nome || '').trim().toUpperCase(), s)
    }
    return (id?: string | null, nome?: string | null): Seguradora | undefined =>
      (id ? byId.get(id) : undefined) || (nome ? byNome.get(nome.trim().toUpperCase()) : undefined)
  }, [seguradoras])
  const [page, setPage] = useState(1)
  const [isExporting, setIsExporting] = useState(false)

  const meta = useMemo(() => {
    switch (type) {
      case 'recebida':
        return {
          title: 'Detalhamento: Comissão Recebida no Período',
          subtitle: `Movimentações e recebimentos com data de baixa em ${periodLabel}`,
          mode: 'movimentos' as const,
        }
      case 'parcial':
        return {
          title: 'Detalhamento: Saldo de Comissões Parcialmente Recebidas',
          subtitle: `Vendas de ${periodLabel} com baixa parcial e saldo residual a receber`,
          mode: 'propostas' as const,
        }
      case 'nao_recebida':
        return {
          title: 'Detalhamento: Comissões Ainda Não Recebidas (Pendentes)',
          subtitle: `Vendas de ${periodLabel} para as quais ainda não ocorreu nenhum recebimento`,
          mode: 'propostas' as const,
        }
      case 'sem_previsao':
        return {
          title: 'Detalhamento: Saldo Sem Previsão Definida',
          subtitle: `Vendas de ${periodLabel} com saldo residual sem parcelas de comissão previstas`,
          mode: 'propostas' as const,
        }
      case 'total_acumulado':
        return {
          title: 'Detalhamento: Total Acumulado de Comissões a Receber',
          subtitle:
            'Acumulado de todas as competências (inclui Sem Previsão) — independe do período filtrado',
          mode: 'propostas' as const,
        }
      case 'saldo_total':
      default:
        return {
          title: 'Detalhamento: Saldo Total de Comissões a Receber',
          subtitle: `Total pendente das vendas de ${periodLabel} (Resíduos parciais + Pendentes integrais)`,
          mode: 'propostas' as const,
        }
    }
  }, [type, periodLabel])

  // Normalização para o modo MOVIMENTOS (Comissão Recebida)
  // Ordem de colunas requerida: Proposta | Cliente | Seguradora | Produção | Data do Recebimento | Valor Recebido | Saldo
  const movimentosRows = useMemo(() => {
    if (type !== 'recebida') return []
    const policyMap = new Map<string, Policy>()
    allPolicies.forEach((p) => policyMap.set(p.id, p))

    return recsInPeriod.map((r) => {
      const policy = policyMap.get(r.policy)
      const proposta = policy?.numero_proposta || policy?.policy_number || '-'
      const apolice = policy?.policy_number || ''
      const clienteNome = policy?.expand?.client?.name || 'Cliente Não Informado'
      const seguradoraNome = policy?.expand?.seguradora?.nome || policy?.insurance_company || '-'
      const valorBruto = Number(r.valor_bruto || 0)
      const deducoes = Number(r.descontos_impostos || 0)
      const valorLiquido = r.valor_liquido != null ? Number(r.valor_liquido) : valorBruto - deducoes

      // Produção da venda = mês/ano de início da vigência (start_date)
      let producaoLabel = '-'
      if (policy?.start_date) {
        const parts = policy.start_date.split('T')[0].split('-')
        if (parts.length >= 2) {
          const m = parseInt(parts[1], 10)
          const y = parts[0].slice(-2)
          const months = [
            'Jan',
            'Fev',
            'Mar',
            'Abr',
            'Mai',
            'Jun',
            'Jul',
            'Ago',
            'Set',
            'Out',
            'Nov',
            'Dez',
          ]
          producaoLabel = `${months[m - 1]}/${y}`
        }
      }

      // Saldo da apólice
      const previsto = policy
        ? policy.commission != null
          ? Number(policy.commission)
          : Math.round(
              (((policy.valor_liquido || policy.premium_amount || 0) *
                (policy.commission_percent || 0)) /
                100) *
                100,
            ) / 100
        : 0
      const recAcumulado = policy
        ? (receivedGrossByPolicy.get(policy.id) ?? (policy.comissao_recebida ? previsto : 0))
        : 0
      const saldoApolice = Math.max(0, Math.round((previsto - recAcumulado) * 100) / 100)
      const segMov = resolverSeguradora(policy?.seguradora, seguradoraNome)
      const saldoLiquido = aplicarImpostoSeguradora(saldoApolice, segMov)
      const temImposto = getSeguradoraImpostoPct(segMov) > 0

      return {
        id: r.id,
        proposta,
        apolice,
        clienteNome,
        seguradoraNome,
        producaoLabel,
        dataRecebimento: r.data_recebimento,
        competencia: r.competencia || '-',
        origem: r.origem || 'Sistema',
        isEstorno: Boolean(r.is_estorno),
        isEndorsement: Boolean(r.endorsement),
        valorBruto,
        deducoes,
        valorLiquido,
        saldoApolice,
        saldoLiquido,
        temImposto,
        observacao: r.observacao || '',
      }
    })
  }, [type, recsInPeriod, allPolicies, receivedGrossByPolicy, resolverSeguradora])

  // Reconciliação e mapas para cálculo líquido nas propostas
  const reconciliacaoMap = useMemo(() => {
    if (!allComissoesPrevistasList || allComissoesPrevistasList.length === 0) {
      return new Map()
    }
    return reconciliarRecebimentosComPrevisoes(allComissoesPrevistasList, recebimentos)
  }, [allComissoesPrevistasList, recebimentos])

  const prevsByPolicyMap = useMemo(() => {
    const map = new Map<string, ComissaoPrevista[]>()
    for (const prev of allComissoesPrevistasList) {
      if (prev.status === 'Cancelada') continue
      if (!map.has(prev.policy)) {
        map.set(prev.policy, [])
      }
      map.get(prev.policy)!.push(prev)
    }
    return map
  }, [allComissoesPrevistasList])

  // Normalização para o modo PROPOSTAS (Parciais, Não Recebidas, Saldo Total, Sem Previsão, Total Acumulado)
  const propostasRows = useMemo(() => {
    if (type === 'recebida') return []

    const isTotalAcumulado = type === 'total_acumulado'
    const sourcePolicies = isTotalAcumulado ? allPolicies : periodStartPolicies

    const policyRows = sourcePolicies
      .filter((p) => p.status !== 'Cancelada')
      .map((p) => {
        const polPrevs = prevsByPolicyMap.get(p.id) || []
        const hasPrevisao = polPrevs.length > 0

        let previsto = 0
        let rec = 0
        let saldo = 0

        if (hasPrevisao) {
          polPrevs.forEach((prev) => {
            // Previsões de endosso têm seu próprio ciclo de competência e linhas dedicadas
            if (prev.endorsement) return
            const recRes = reconciliacaoMap.get(prev.id)
            const pPrev = Number(prev.valor_previsto) || 0
            const pRec = recRes ? recRes.valorRecebidoBruto : 0
            const pSaldo = recRes
              ? recRes.saldo
              : Math.max(0, Math.round((pPrev - pRec) * 100) / 100)
            previsto = Math.round((previsto + pPrev) * 100) / 100
            rec = Math.round((rec + pRec) * 100) / 100
            saldo = Math.round((saldo + pSaldo) * 100) / 100
          })
        } else {
          const commBruta =
            p.commission != null
              ? Number(p.commission)
              : Math.round(
                  (((p.valor_liquido || p.premium_amount || 0) * (p.commission_percent || 0)) /
                    100) *
                    100,
                ) / 100
          const iss = Number(p.iss || 0)
          previsto = Math.max(0, Math.round((commBruta - iss) * 100) / 100)
          rec = receivedNetByPolicy.get(p.id) ?? (p.comissao_recebida ? previsto : 0)
          saldo = Math.max(0, Math.round((previsto - rec) * 100) / 100)
        }

        const isSettled = saldo <= 0.009
        const isPartial = !isSettled && rec > 0.009
        const isPending = !isSettled && rec <= 0.009

        const proposta = p.numero_proposta || p.policy_number || '-'
        const apolice = p.policy_number || ''
        const clienteNome = p.expand?.client?.name || 'Cliente Não Informado'
        const seguradoraNome = p.expand?.seguradora?.nome || p.insurance_company || '-'
        const seg = resolverSeguradora(p.seguradora, seguradoraNome)
        const ultimoRecebimento = lastReceiptDateByPolicy.get(p.id) || p.data_recebimento_comissao

        let statusText: 'Pendente' | 'Parcial' | 'Recebida' = 'Pendente'
        if (isSettled) statusText = 'Recebida'
        else if (isPartial) statusText = 'Parcial'

        // Determina competência de recebimento para agrupamento cronológico
        let competenciaKey = 'SEM_PREVISAO'
        if (hasPrevisao) {
          // Previsão com saldo pendente (ou primeira previsão não endosso)
          const activePrev =
            polPrevs.find((prev) => {
              if (prev.endorsement) return false
              const recRes = reconciliacaoMap.get(prev.id)
              const pSaldo = recRes
                ? recRes.saldo
                : Math.max(
                    0,
                    (Number(prev.valor_previsto) || 0) - (recRes?.valorRecebidoBruto || 0),
                  )
              return pSaldo > 0.009
            }) || polPrevs.find((prev) => !prev.endorsement)

          if (activePrev) {
            competenciaKey =
              activePrev.competencia?.trim() ||
              inferirCompetenciaRecebimento(activePrev.data_prevista) ||
              'SEM_PREVISAO'
          }
        }

        return {
          id: p.id,
          tipo: 'Apolice' as 'Apolice' | 'Endosso',
          isEndorsement: false,
          proposta,
          apolice,
          clienteNome,
          seguradoraNome,
          previsto,
          rec,
          saldo,
          previstoBruto: hasPrevisao ? previsto : undefined,
          previstoLiquido: hasPrevisao ? aplicarImpostoSeguradora(previsto, seg) : previsto,
          saldoBruto: hasPrevisao ? saldo : undefined,
          saldoLiquido: hasPrevisao ? aplicarImpostoSeguradora(saldo, seg) : saldo,
          baseLiquida: !hasPrevisao,
          statusText,
          isSettled,
          isPartial,
          isPending,
          hasPrevisao,
          ultimoRecebimento,
          competenciaKey,
        }
      })

    // Linhas de previsões ativas de endossos vinculadas
    // No modo total_acumulado inclui TODAS as competências (sem recorte de período).
    // Nos demais modos, apenas as cuja competência caia no período.
    const endorsementRows: typeof policyRows = []
    if (isTotalAcumulado || period) {
      for (const prev of allComissoesPrevistasList) {
        if (!prev.endorsement || prev.status === 'Cancelada') continue
        if (
          !isTotalAcumulado &&
          period &&
          !isCompetenciaInPeriod(period, prev.competencia, prev.data_prevista)
        )
          continue

        const parentPol = allPolicies.find((p) => p.id === prev.policy)
        if (parentPol && parentPol.status === 'Cancelada') continue

        const recRes = reconciliacaoMap.get(prev.id)
        const pPrev = Number(prev.valor_previsto) || 0
        const pRec = recRes ? recRes.valorRecebidoBruto : 0
        const pSaldo = recRes ? recRes.saldo : Math.max(0, Math.round((pPrev - pRec) * 100) / 100)

        const isSettled = pSaldo <= 0.009
        const isPartial = !isSettled && pRec > 0.009
        const isPending = !isSettled && pRec <= 0.009

        const proposta =
          parentPol?.numero_proposta ||
          (prev as any).expand?.policy?.numero_proposta ||
          parentPol?.policy_number ||
          '-'
        const apolice =
          parentPol?.policy_number || (prev as any).expand?.policy?.policy_number || ''
        const clienteNome =
          parentPol?.expand?.client?.name ||
          (prev as any).expand?.policy?.expand?.client?.name ||
          'Cliente Não Informado'
        const seguradoraNome =
          parentPol?.expand?.seguradora?.nome ||
          (prev as any).expand?.policy?.expand?.seguradora?.nome ||
          parentPol?.insurance_company ||
          '-'
        const seg = resolverSeguradora(parentPol?.seguradora, seguradoraNome)
        const ultimoRecebimento = recRes?.ultimoRecebimento || undefined

        let statusText: 'Pendente' | 'Parcial' | 'Recebida' = 'Pendente'
        if (isSettled) statusText = 'Recebida'
        else if (isPartial) statusText = 'Parcial'

        const endorsementCompKey =
          prev.competencia?.trim() ||
          inferirCompetenciaRecebimento(prev.data_prevista) ||
          'SEM_PREVISAO'

        endorsementRows.push({
          id: prev.id,
          tipo: 'Endosso' as const,
          isEndorsement: true,
          proposta,
          apolice,
          clienteNome,
          seguradoraNome,
          previsto: pPrev,
          rec: pRec,
          saldo: pSaldo,
          previstoBruto: pPrev,
          previstoLiquido: aplicarImpostoSeguradora(pPrev, seg),
          saldoBruto: pSaldo,
          saldoLiquido: aplicarImpostoSeguradora(pSaldo, seg),
          baseLiquida: false,
          statusText,
          isSettled,
          isPartial,
          isPending,
          hasPrevisao: true,
          ultimoRecebimento,
          competenciaKey: endorsementCompKey,
        })
      }
    }

    const allRows = [...policyRows, ...endorsementRows]

    return allRows.filter((row) => {
      if (type === 'parcial') return row.isPartial
      if (type === 'nao_recebida') return row.isPending
      if (type === 'saldo_total' || type === 'total_acumulado') return row.saldo > 0.009
      if (type === 'sem_previsao') return row.saldo > 0.009 && !row.hasPrevisao
      return true
    })
  }, [
    type,
    allPolicies,
    periodStartPolicies,
    allComissoesPrevistasList,
    period,
    prevsByPolicyMap,
    reconciliacaoMap,
    receivedNetByPolicy,
    lastReceiptDateByPolicy,
    resolverSeguradora,
  ])

  // Totais do modo Movimentos
  const totalMovimentos = useMemo(() => {
    const totalLiquido =
      Math.round(movimentosRows.reduce((sum, r) => sum + r.valorLiquido, 0) * 100) / 100
    const totalBruto =
      Math.round(movimentosRows.reduce((sum, r) => sum + r.valorBruto, 0) * 100) / 100
    return { totalLiquido, totalBruto }
  }, [movimentosRows])

  // Totais do modo Propostas
  const totalPropostas = useMemo(() => {
    const totalPrevisto =
      Math.round(propostasRows.reduce((sum, r) => sum + r.previsto, 0) * 100) / 100
    const totalRecebido = Math.round(propostasRows.reduce((sum, r) => sum + r.rec, 0) * 100) / 100
    const totalSaldo = Math.round(propostasRows.reduce((sum, r) => sum + r.saldo, 0) * 100) / 100
    const totalPrevistoLiquido =
      Math.round(
        propostasRows.reduce((sum, r) => sum + (r.previstoLiquido ?? r.previsto), 0) * 100,
      ) / 100
    const totalSaldoLiquido =
      Math.round(propostasRows.reduce((sum, r) => sum + (r.saldoLiquido ?? r.saldo), 0) * 100) / 100
    return { totalPrevisto, totalRecebido, totalSaldo, totalPrevistoLiquido, totalSaldoLiquido }
  }, [propostasRows])

  // Filtro de busca local com debounce
  const filteredMovimentos = useMemo(() => {
    if (!debouncedSearch.trim()) return movimentosRows
    const q = debouncedSearch.trim().toLowerCase()
    return movimentosRows.filter(
      (r) =>
        r.proposta.toLowerCase().includes(q) ||
        r.apolice.toLowerCase().includes(q) ||
        r.clienteNome.toLowerCase().includes(q) ||
        r.seguradoraNome.toLowerCase().includes(q) ||
        r.origem.toLowerCase().includes(q),
    )
  }, [movimentosRows, debouncedSearch])

  const filteredPropostas = useMemo(() => {
    if (!debouncedSearch.trim()) return propostasRows
    const q = debouncedSearch.trim().toLowerCase()
    return propostasRows.filter(
      (r) =>
        r.proposta.toLowerCase().includes(q) ||
        r.apolice.toLowerCase().includes(q) ||
        r.clienteNome.toLowerCase().includes(q) ||
        r.seguradoraNome.toLowerCase().includes(q),
    )
  }, [propostasRows, debouncedSearch])

  // Agrupamento por competência no modo 'total_acumulado'
  const isTotalAcumuladoMode = type === 'total_acumulado'

  const groupedPropostas = useMemo<CompetenciaGroupData<(typeof propostasRows)[number]>[]>(() => {
    if (!isTotalAcumuladoMode) return []

    const map = new Map<string, (typeof propostasRows)[number][]>()
    filteredPropostas.forEach((row) => {
      const cKey = row.competenciaKey || 'SEM_PREVISAO'
      if (!map.has(cKey)) {
        map.set(cKey, [])
      }
      map.get(cKey)!.push(row)
    })

    const sortedKeys = Array.from(map.keys()).sort(compareCompetencias)

    return sortedKeys.map((key) => {
      const rows = map.get(key) || []
      const subtotalPrevisto = Math.round(rows.reduce((sum, r) => sum + r.previsto, 0) * 100) / 100
      const subtotalRecebido = Math.round(rows.reduce((sum, r) => sum + r.rec, 0) * 100) / 100
      const subtotalSaldo = Math.round(rows.reduce((sum, r) => sum + r.saldo, 0) * 100) / 100
      const subtotalPrevistoLiquido =
        Math.round(rows.reduce((sum, r) => sum + (r.previstoLiquido ?? r.previsto), 0) * 100) / 100
      const subtotalSaldoLiquido =
        Math.round(rows.reduce((sum, r) => sum + (r.saldoLiquido ?? r.saldo), 0) * 100) / 100

      return {
        key,
        label: formatCompetenciaGroupLabel(key),
        rows,
        subtotalPrevisto,
        subtotalRecebido,
        subtotalSaldo,
        subtotalPrevistoLiquido,
        subtotalSaldoLiquido,
        count: rows.length,
      }
    })
  }, [isTotalAcumuladoMode, filteredPropostas])

  const activeRowsCount =
    meta.mode === 'movimentos' ? filteredMovimentos.length : filteredPropostas.length
  // No modo total_acumulado agrupado, exibimos todas as competências organizadas em uma única visualização com scroll
  const totalPages = isTotalAcumuladoMode ? 1 : Math.max(1, Math.ceil(activeRowsCount / PAGE_SIZE))

  const paginatedMovimentos = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE
    return filteredMovimentos.slice(start, start + PAGE_SIZE)
  }, [filteredMovimentos, page])

  const paginatedPropostas = useMemo(() => {
    if (isTotalAcumuladoMode) return filteredPropostas
    const start = (page - 1) * PAGE_SIZE
    return filteredPropostas.slice(start, start + PAGE_SIZE)
  }, [filteredPropostas, page, isTotalAcumuladoMode])

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSearch('')
      setPage(1)
    }
    onOpenChange(nextOpen)
  }

  // Totais das listas filtradas pela busca ativa (para refletir busca no PDF e no consolidado)
  const filteredMovimentosTotals = useMemo(() => {
    const totalLiquido =
      Math.round(filteredMovimentos.reduce((sum, r) => sum + r.valorLiquido, 0) * 100) / 100
    const totalBruto =
      Math.round(filteredMovimentos.reduce((sum, r) => sum + r.valorBruto, 0) * 100) / 100
    return { totalLiquido, totalBruto }
  }, [filteredMovimentos])

  const filteredPropostasTotals = useMemo(() => {
    const totalPrevisto =
      Math.round(filteredPropostas.reduce((sum, r) => sum + r.previsto, 0) * 100) / 100
    const totalRecebido =
      Math.round(filteredPropostas.reduce((sum, r) => sum + r.rec, 0) * 100) / 100
    const totalSaldo =
      Math.round(filteredPropostas.reduce((sum, r) => sum + r.saldo, 0) * 100) / 100
    const totalPrevistoLiquido =
      Math.round(
        filteredPropostas.reduce((sum, r) => sum + (r.previstoLiquido ?? r.previsto), 0) * 100,
      ) / 100
    const totalSaldoLiquido =
      Math.round(filteredPropostas.reduce((sum, r) => sum + (r.saldoLiquido ?? r.saldo), 0) * 100) /
      100
    return { totalPrevisto, totalRecebido, totalSaldo, totalPrevistoLiquido, totalSaldoLiquido }
  }, [filteredPropostas])

  const handleExportPDF = async () => {
    try {
      setIsExporting(true)
      const isFiltered = Boolean(search.trim())

      if (meta.mode === 'movimentos') {
        const baseTotals = isFiltered ? filteredMovimentosTotals : totalMovimentos
        const totalRecebidoMes =
          Math.round((systemReceivedCommissions + legacyReceivedCommissions) * 100) / 100

        await exportFinancialListingPDF({
          title: meta.title,
          subtitle: meta.subtitle,
          periodLabel,
          orientation: 'landscape',
          filename: slugifyFilename('recebimentos-comissao-recebida', periodLabel),
          filters: {
            periodo: periodLabel,
            busca: search.trim() || undefined,
          },
          summaryCards: [
            {
              label: 'Total Recebido no Mês',
              value: `R$ ${formatCurrency(totalRecebidoMes)}`,
              variant: 'green',
              highlight: true,
            },
            {
              label: 'Baixado no Sistema',
              value: `R$ ${formatCurrency(systemReceivedCommissions)}`,
              variant: 'default',
            },
            {
              label: 'Histórico Legado Importado',
              value: `R$ ${formatCurrency(legacyReceivedCommissions)}`,
              variant: 'default',
            },
          ],
          columns: [
            { header: 'Proposta', dataKey: 'propostaFormatada', align: 'left' },
            { header: 'Cliente', dataKey: 'clienteNome', align: 'left' },
            { header: 'Seguradora', dataKey: 'seguradoraNome', align: 'left' },
            { header: 'Produção', dataKey: 'producaoLabel', align: 'center' },
            { header: 'Data do Recebimento', dataKey: 'dataRecebimentoFmt', align: 'center' },
            { header: 'Valor Recebido (Bruto)', dataKey: 'valorBrutoFmt', align: 'right' },
            { header: 'Líquido Recebido', dataKey: 'valorLiquidoFmt', align: 'right' },
            { header: 'Saldo da Apólice (Bruto)', dataKey: 'saldoApoliceFmt', align: 'right' },
          ],
          rows: filteredMovimentos.map((r) => {
            const prefixo = r.isEndorsement ? '[Endosso] ' : ''
            const baseProposta =
              r.apolice && r.apolice !== r.proposta
                ? `${r.proposta}\n(Ap: ${r.apolice})`
                : r.proposta
            return {
              propostaFormatada: `${prefixo}${baseProposta}`,
              clienteNome: r.clienteNome,
              seguradoraNome: r.seguradoraNome,
              producaoLabel: r.producaoLabel,
              dataRecebimentoFmt: formatDateDisplay(r.dataRecebimento),
              valorBrutoFmt: `R$ ${formatCurrency(r.valorBruto)}`,
              valorLiquidoFmt: `R$ ${formatCurrency(r.valorLiquido)}`,
              saldoApoliceFmt: `R$ ${formatCurrency(r.saldoApolice)}`,
            }
          }),
          totalRow: {
            propostaFormatada: `Total Consolidado (${filteredMovimentos.length} lançamentos)`,
            clienteNome: '',
            seguradoraNome: '',
            producaoLabel: '',
            dataRecebimentoFmt: '',
            valorBrutoFmt: `R$ ${formatCurrency(baseTotals.totalBruto)}`,
            valorLiquidoFmt: `R$ ${formatCurrency(baseTotals.totalLiquido)}`,
            saldoApoliceFmt: '-',
          },
        })
      } else {
        // Modo Propostas: parcial, nao_recebida, saldo_total, sem_previsao, total_acumulado
        const baseTotals = isFiltered ? filteredPropostasTotals : totalPropostas
        const filenameMap: Record<RecebimentoDetailType, string> = {
          recebida: 'recebimentos-comissao-recebida',
          parcial: 'recebimentos-saldo-parcial',
          nao_recebida: 'recebimentos-comissoes-pendentes',
          saldo_total: 'recebimentos-saldo-total',
          sem_previsao: 'recebimentos-saldo-sem-previsao',
          total_acumulado: 'recebimentos-total-acumulado',
        }
        const filePrefix = type ? filenameMap[type] : 'recebimentos-detalhamento'

        const saldoLabel =
          type === 'parcial'
            ? 'Saldo Parcial Residual'
            : type === 'nao_recebida'
              ? 'Total Não Recebido'
              : type === 'total_acumulado'
                ? 'Total Acumulado a Receber'
                : 'Saldo Total a Receber'

        const toPdfRow = (r: (typeof filteredPropostas)[number]) => {
          const prefixo = r.isEndorsement ? '[Endosso] ' : ''
          const baseProposta =
            r.apolice && r.apolice !== r.proposta ? `${r.proposta}\n(Ap: ${r.apolice})` : r.proposta
          return {
            propostaFormatada: `${prefixo}${baseProposta}`,
            clienteNome: r.clienteNome,
            seguradoraNome: r.seguradoraNome,
            previstoBrutoFmt: r.baseLiquida
              ? '—'
              : `R$ ${formatCurrency(r.previstoBruto ?? r.previsto)}`,
            previstoLiquidoFmt: `R$ ${formatCurrency(r.previstoLiquido ?? r.previsto)}`,
            recFmt: `R$ ${formatCurrency(r.rec)}`,
            saldoBrutoFmt: r.baseLiquida ? '—' : `R$ ${formatCurrency(r.saldoBruto ?? r.saldo)}`,
            saldoLiquidoFmt: `R$ ${formatCurrency(r.saldoLiquido ?? r.saldo)}`,
            ultimoRecFmt: r.ultimoRecebimento ? formatDateDisplay(r.ultimoRecebimento) : '-',
            statusText: r.statusText,
          }
        }

        await exportFinancialListingPDF({
          title: meta.title,
          subtitle: meta.subtitle,
          periodLabel,
          orientation: 'landscape',
          filename: slugifyFilename(filePrefix, periodLabel),
          filters: {
            periodo: periodLabel,
            busca: search.trim() || undefined,
          },
          summaryCards: [
            {
              label: 'Previsto Bruto das Vendas',
              value: `R$ ${formatCurrency(baseTotals.totalPrevisto)}`,
              variant: 'default',
            },
            {
              label: 'Já Recebido',
              value: `R$ ${formatCurrency(baseTotals.totalRecebido)}`,
              variant: 'green',
            },
            {
              label: saldoLabel,
              value: `R$ ${formatCurrency(baseTotals.totalSaldo)}`,
              variant: type === 'parcial' ? 'blue' : 'amber',
              highlight: true,
            },
          ],
          columns: [
            { header: 'Proposta', dataKey: 'propostaFormatada', align: 'left' },
            { header: 'Cliente', dataKey: 'clienteNome', align: 'left' },
            { header: 'Seguradora', dataKey: 'seguradoraNome', align: 'left' },
            { header: 'Previsto Bruto', dataKey: 'previstoBrutoFmt', align: 'right' },
            { header: 'Previsto Líquido', dataKey: 'previstoLiquidoFmt', align: 'right' },
            { header: 'Já Recebido (Bruto)', dataKey: 'recFmt', align: 'right' },
            { header: 'Saldo Bruto', dataKey: 'saldoBrutoFmt', align: 'right' },
            { header: 'Saldo Líquido', dataKey: 'saldoLiquidoFmt', align: 'right' },
            { header: 'Último Recebimento', dataKey: 'ultimoRecFmt', align: 'center' },
            { header: 'Status', dataKey: 'statusText', align: 'center' },
          ],
          rows: isTotalAcumuladoMode
            ? groupedPropostas.flatMap((grp) => {
                const headerRow: any = {
                  _isGroupHeader: true,
                  _groupTitle: `COMPETÊNCIA: ${grp.label.toUpperCase()} (${grp.count} ${grp.count === 1 ? 'item' : 'itens'}) — Subtotal a Receber: R$ ${formatCurrency(grp.subtotalSaldo)} (Líq: R$ ${formatCurrency(grp.subtotalSaldoLiquido ?? grp.subtotalSaldo)})`,
                }
                const dataRows = grp.rows.map(toPdfRow)
                const subtotalRow: any = {
                  _isGroupSubtotal: true,
                  propostaFormatada: `Subtotal ${grp.label}`,
                  clienteNome: '',
                  seguradoraNome: '',
                  previstoBrutoFmt: `R$ ${formatCurrency(grp.subtotalPrevisto)}`,
                  previstoLiquidoFmt: `R$ ${formatCurrency(grp.subtotalPrevistoLiquido ?? grp.subtotalPrevisto)}`,
                  recFmt: `R$ ${formatCurrency(grp.subtotalRecebido)}`,
                  saldoBrutoFmt: `R$ ${formatCurrency(grp.subtotalSaldo)}`,
                  saldoLiquidoFmt: `R$ ${formatCurrency(grp.subtotalSaldoLiquido ?? grp.subtotalSaldo)}`,
                  ultimoRecFmt: '',
                  statusText: '',
                }
                return [headerRow, ...dataRows, subtotalRow]
              })
            : filteredPropostas.map(toPdfRow),
          totalRow: {
            propostaFormatada: `Total Consolidado (${filteredPropostas.length} propostas)`,
            clienteNome: '',
            seguradoraNome: '',
            previstoBrutoFmt: `R$ ${formatCurrency(baseTotals.totalPrevisto)}`,
            previstoLiquidoFmt: `R$ ${formatCurrency(baseTotals.totalPrevistoLiquido)}`,
            recFmt: `R$ ${formatCurrency(baseTotals.totalRecebido)}`,
            saldoBrutoFmt: `R$ ${formatCurrency(baseTotals.totalSaldo)}`,
            saldoLiquidoFmt: `R$ ${formatCurrency(baseTotals.totalSaldoLiquido)}`,
            ultimoRecFmt: '',
            statusText: '',
          },
        })
      }
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-5xl max-h-[88vh] flex flex-col p-6">
        <DialogHeader className="pb-2 border-b">
          <div className="flex items-center justify-between gap-3 pr-6">
            <div className="flex items-center gap-2">
              {type === 'recebida' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              ) : type === 'parcial' ? (
                <Clock className="w-5 h-5 text-blue-600" />
              ) : type === 'nao_recebida' ? (
                <AlertCircle className="w-5 h-5 text-amber-600" />
              ) : (
                <TrendingDown className="w-5 h-5 text-amber-700" />
              )}
              <div>
                <DialogTitle className="text-base font-bold text-slate-900">
                  {meta.title}
                </DialogTitle>
                <p className="text-xs text-slate-500 mt-0.5">{meta.subtitle}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportPDF}
              disabled={
                isExporting ||
                (meta.mode === 'movimentos'
                  ? filteredMovimentos.length === 0
                  : filteredPropostas.length === 0)
              }
              className="h-8 px-2.5 text-xs font-semibold border-slate-300 text-slate-700 hover:bg-slate-50 hover:text-blue-600 shrink-0 gap-1.5 shadow-2xs"
              title="Exportar listagem completa em PDF para conferência e auditoria"
            >
              {isExporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5 text-blue-600" />
              )}
              <span>Exportar PDF</span>
            </Button>
          </div>
        </DialogHeader>

        {/* Resumo do cabeçalho */}
        {type === 'recebida' ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
            <div className="p-2.5 rounded-lg border bg-emerald-50/80 border-emerald-300 shadow-xs">
              <span className="text-emerald-800 text-xs font-semibold block">
                Total Recebido no Mês
              </span>
              <strong className="text-emerald-900 text-lg">
                R${' '}
                {formatCurrency(
                  Math.round((systemReceivedCommissions + legacyReceivedCommissions) * 100) / 100,
                )}
              </strong>
            </div>
            <div className="p-2.5 rounded-lg border bg-slate-50 border-slate-200 text-xs">
              <span className="text-slate-500 block">Baixado no Sistema</span>
              <strong className="text-slate-800 text-sm">
                R$ {formatCurrency(systemReceivedCommissions)}
              </strong>
            </div>
            <div className="p-2.5 rounded-lg border bg-slate-50 border-slate-200 text-xs">
              <span className="text-slate-500 block">Histórico Legado Importado</span>
              <strong className="text-slate-800 text-sm">
                R$ {formatCurrency(legacyReceivedCommissions)}
              </strong>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
            <div className="p-2.5 rounded-lg border bg-slate-50 border-slate-200 text-xs">
              <span className="text-slate-500 block">Previsto Total das Vendas</span>
              <strong className="text-slate-800 text-sm">
                R$ {formatCurrency(totalPropostas.totalPrevisto)}
              </strong>
            </div>
            <div className="p-2.5 rounded-lg border bg-emerald-50 border-emerald-200 text-xs">
              <span className="text-emerald-700 block">Já Recebido</span>
              <strong className="text-emerald-800 text-sm">
                R$ {formatCurrency(totalPropostas.totalRecebido)}
              </strong>
            </div>
            <div
              className={`p-2.5 rounded-lg border text-xs ${
                type === 'parcial'
                  ? 'bg-blue-50 border-blue-300'
                  : type === 'total_acumulado'
                    ? 'bg-indigo-50 border-indigo-300'
                    : 'bg-amber-50 border-amber-300'
              }`}
            >
              <span
                className={`block font-semibold ${
                  type === 'parcial'
                    ? 'text-blue-800'
                    : type === 'total_acumulado'
                      ? 'text-indigo-800'
                      : 'text-amber-800'
                }`}
              >
                {type === 'parcial'
                  ? 'Saldo Parcial Residual'
                  : type === 'nao_recebida'
                    ? 'Total Não Recebido'
                    : type === 'total_acumulado'
                      ? 'Total Acumulado a Receber'
                      : 'Saldo Total a Receber'}
              </span>
              <strong
                className={`text-base ${
                  type === 'parcial'
                    ? 'text-blue-900'
                    : type === 'total_acumulado'
                      ? 'text-indigo-900'
                      : 'text-amber-900'
                }`}
              >
                R$ {formatCurrency(totalPropostas.totalSaldo)}
              </strong>
              {totalPropostas.totalSaldoLiquido !== totalPropostas.totalSaldo && (
                <span className="block text-[10px] font-semibold opacity-80">
                  Líquido: R$ {formatCurrency(totalPropostas.totalSaldoLiquido)}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Busca e contador */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-1">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-slate-400" />
            <Input
              placeholder="Buscar por Proposta, Cliente, Seguradora..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              className="pl-8 text-xs h-8 bg-white"
            />
          </div>
          <span className="text-xs text-slate-500 font-medium">
            Total de registros:{' '}
            <strong>
              {meta.mode === 'movimentos' ? movimentosRows.length : propostasRows.length}
            </strong>
          </span>
        </div>

        {/* TABELA MODO MOVIMENTOS (Comissão Recebida) */}
        {meta.mode === 'movimentos' ? (
          <div className="overflow-x-auto border rounded-lg flex-1 min-h-[220px]">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-100 text-slate-600 font-semibold border-b sticky top-0 z-10">
                <tr>
                  <th className="p-2.5">Proposta</th>
                  <th className="p-2.5">Cliente</th>
                  <th className="p-2.5">Seguradora</th>
                  <th className="p-2.5">Produção</th>
                  <th className="p-2.5">Data do Recebimento</th>
                  <th className="p-2.5 text-right font-bold text-emerald-800 bg-emerald-100/60">
                    Valor Recebido (Bruto)
                  </th>
                  <th className="p-2.5 text-right font-bold text-amber-900 bg-amber-50/50">
                    Saldo (Bruto)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedMovimentos.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center p-8 text-slate-500">
                      Nenhum recebimento registrado neste período.
                    </td>
                  </tr>
                ) : (
                  paginatedMovimentos.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/80">
                      <td className="p-2.5 font-bold text-slate-900">
                        <div className="flex flex-col">
                          <div className="flex items-center gap-1.5">
                            <span>{r.proposta}</span>
                            {r.isEndorsement && (
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 border-blue-200 bg-blue-50 text-blue-700 font-normal"
                              >
                                Endosso
                              </Badge>
                            )}
                          </div>
                          {r.apolice && r.apolice !== r.proposta && (
                            <span className="text-[10px] text-slate-400 font-normal">
                              Apólice: {r.apolice}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-2.5 font-medium text-slate-900 max-w-[160px] truncate">
                        {r.clienteNome}
                      </td>
                      <td className="p-2.5 text-slate-700">{r.seguradoraNome}</td>
                      <td className="p-2.5 font-mono text-[11px] text-slate-700">
                        {r.producaoLabel}
                      </td>
                      <td className="p-2.5 font-medium">{formatDateDisplay(r.dataRecebimento)}</td>
                      <td className="p-2.5 text-right bg-emerald-50/50">
                        <ValorDuplo
                          bruto={r.valorBruto}
                          liquido={r.valorLiquido}
                          corBruto="text-emerald-700"
                          corLiquido="text-emerald-600/90"
                        />
                      </td>
                      <td className="p-2.5 text-right font-semibold text-amber-800 bg-amber-50/30">
                        {r.temImposto ? (
                          <ValorDuplo
                            bruto={r.saldoApolice}
                            liquido={r.saldoLiquido}
                            corBruto="text-amber-800"
                            corLiquido="text-amber-700/80"
                          />
                        ) : (
                          `R$ ${formatCurrency(r.saldoApolice)}`
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t sticky bottom-0 z-10 text-slate-900">
                <tr>
                  <td className="p-2.5" colSpan={5}>
                    Total Consolidado ({movimentosRows.length} lançamentos)
                  </td>
                  <td className="p-2.5 text-right text-emerald-800 bg-emerald-200/70 text-sm font-extrabold">
                    R$ {formatCurrency(totalMovimentos.totalBruto)}
                    {totalMovimentos.totalLiquido !== totalMovimentos.totalBruto && (
                      <span className="block text-[10px] font-semibold text-emerald-700/90">
                        Líquido: R$ {formatCurrency(totalMovimentos.totalLiquido)}
                      </span>
                    )}
                  </td>
                  <td className="p-2.5 text-right text-slate-500">-</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : isTotalAcumuladoMode ? (
          /* TABELA MODO TOTAL ACUMULADO (AGRUPADO POR COMPETÊNCIA DE RECEBIMENTO) */
          <div className="overflow-x-auto border rounded-lg flex-1 min-h-[260px]">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-100 text-slate-600 font-semibold border-b sticky top-0 z-10">
                <tr>
                  <th className="p-2.5">Proposta</th>
                  <th className="p-2.5">Cliente</th>
                  <th className="p-2.5">Seguradora</th>
                  <th className="p-2.5 text-right">Comissão Prevista (Bruto)</th>
                  <th className="p-2.5 text-right text-emerald-800">Já Recebido (Bruto)</th>
                  <th className="p-2.5 text-right font-bold text-indigo-900 bg-indigo-100/70">
                    Saldo a Receber (Bruto)
                  </th>
                  <th className="p-2.5">Último Recebimento</th>
                  <th className="p-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groupedPropostas.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center p-8 text-slate-500">
                      Nenhuma proposta com saldo encontrada para o total acumulado.
                    </td>
                  </tr>
                ) : (
                  groupedPropostas.map((group) => {
                    const isSemPrevisao = group.key === 'SEM_PREVISAO'
                    return (
                      <React.Fragment key={group.key}>
                        {/* Cabeçalho do Grupo de Competência */}
                        <tr
                          className={`border-t-2 font-bold ${
                            isSemPrevisao
                              ? 'bg-amber-100/80 text-amber-950 border-amber-300'
                              : 'bg-indigo-50/90 text-indigo-950 border-indigo-200'
                          }`}
                        >
                          <td colSpan={5} className="p-2.5">
                            <div className="flex items-center gap-2">
                              <Badge
                                className={
                                  isSemPrevisao
                                    ? 'bg-amber-700 text-white font-bold text-[11px] px-2 py-0.5'
                                    : 'bg-indigo-700 text-white font-bold text-[11px] px-2 py-0.5'
                                }
                              >
                                {group.label}
                              </Badge>
                              <span className="text-xs font-semibold">
                                {group.count} {group.count === 1 ? 'registro' : 'registros'}
                              </span>
                            </div>
                          </td>
                          <td
                            className={`p-2.5 text-right font-extrabold ${
                              isSemPrevisao
                                ? 'text-amber-950 bg-amber-200/80'
                                : 'text-indigo-950 bg-indigo-200/80'
                            }`}
                          >
                            <span className="text-[10px] block font-normal uppercase opacity-75">
                              Subtotal (Bruto)
                            </span>
                            R$ {formatCurrency(group.subtotalSaldo)}
                            {group.subtotalSaldoLiquido != null &&
                              group.subtotalSaldoLiquido !== group.subtotalSaldo && (
                                <span className="block text-[10px] font-semibold opacity-80">
                                  Líquido: R$ {formatCurrency(group.subtotalSaldoLiquido)}
                                </span>
                              )}
                          </td>
                          <td colSpan={2}></td>
                        </tr>

                        {/* Linhas de Propostas deste Grupo */}
                        {group.rows.map((r) => (
                          <tr key={r.id} className="hover:bg-slate-50/80">
                            <td className="p-2.5 font-bold text-slate-900 pl-4">
                              <div className="flex flex-col">
                                <div className="flex items-center gap-1.5">
                                  <span>{r.proposta}</span>
                                  {r.isEndorsement && (
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] px-1.5 py-0 border-blue-200 bg-blue-50 text-blue-700 font-normal"
                                    >
                                      Endosso
                                    </Badge>
                                  )}
                                </div>
                                {r.apolice && r.apolice !== r.proposta && (
                                  <span className="text-[10px] text-slate-400 font-normal">
                                    Apólice: {r.apolice}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="p-2.5 font-medium text-slate-900 max-w-[160px] truncate">
                              {r.clienteNome}
                            </td>
                            <td className="p-2.5 text-slate-700">{r.seguradoraNome}</td>
                            <td className="p-2.5 text-right">
                              <ValorDuplo
                                bruto={r.previstoBruto}
                                liquido={r.previstoLiquido}
                                baseLiquida={r.baseLiquida}
                              />
                            </td>
                            <td className="p-2.5 text-right font-semibold text-emerald-700">
                              <span className="inline-flex flex-col items-end leading-tight">
                                <span>R$ {formatCurrency(r.rec)}</span>
                                {r.baseLiquida && (
                                  <span className="text-[10px] text-slate-400 font-normal">
                                    (base líquida)
                                  </span>
                                )}
                              </span>
                            </td>
                            <td className="p-2.5 text-right bg-indigo-50/40">
                              <ValorDuplo
                                bruto={r.saldoBruto}
                                liquido={r.saldoLiquido}
                                baseLiquida={r.baseLiquida}
                                corBruto="text-indigo-900"
                                corLiquido="text-indigo-700/80"
                              />
                            </td>
                            <td className="p-2.5 text-slate-600">
                              {r.ultimoRecebimento ? formatDateDisplay(r.ultimoRecebimento) : '-'}
                            </td>
                            <td className="p-2.5 text-center">
                              <Badge
                                className={
                                  r.statusText === 'Recebida'
                                    ? 'bg-emerald-600 text-white'
                                    : r.statusText === 'Parcial'
                                      ? 'bg-blue-600 text-white'
                                      : 'bg-amber-500 text-white'
                                }
                              >
                                {r.statusText}
                              </Badge>
                            </td>
                          </tr>
                        ))}

                        {/* Linha de Subtotal da Competência */}
                        <tr className="bg-slate-50 text-slate-700 font-semibold border-b text-[11px]">
                          <td colSpan={3} className="p-2 pl-4 text-slate-600 italic">
                            Subtotal da Competência ({group.label}):
                          </td>
                          <td className="p-2 text-right">
                            <ValorDuplo
                              bruto={group.subtotalPrevisto}
                              liquido={group.subtotalPrevistoLiquido ?? group.subtotalPrevisto}
                            />
                          </td>
                          <td className="p-2 text-right text-emerald-800">
                            R$ {formatCurrency(group.subtotalRecebido)}
                          </td>
                          <td className="p-2 text-right font-bold bg-indigo-100/50">
                            <ValorDuplo
                              bruto={group.subtotalSaldo}
                              liquido={group.subtotalSaldoLiquido ?? group.subtotalSaldo}
                              corBruto="text-indigo-900"
                              corLiquido="text-indigo-700/80"
                            />
                          </td>
                          <td colSpan={2}></td>
                        </tr>
                      </React.Fragment>
                    )
                  })
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t-2 sticky bottom-0 z-10 text-slate-900">
                <tr>
                  <td className="p-2.5" colSpan={3}>
                    Total Geral Acumulado ({propostasRows.length} propostas)
                  </td>
                  <td className="p-2.5 text-right">
                    <ValorDuplo
                      bruto={totalPropostas.totalPrevisto}
                      liquido={totalPropostas.totalPrevistoLiquido}
                    />
                  </td>
                  <td className="p-2.5 text-right text-emerald-800">
                    R$ {formatCurrency(totalPropostas.totalRecebido)}
                  </td>
                  <td className="p-2.5 text-right bg-indigo-200/90 text-sm font-extrabold">
                    <ValorDuplo
                      bruto={totalPropostas.totalSaldo}
                      liquido={totalPropostas.totalSaldoLiquido}
                      corBruto="text-indigo-950"
                      corLiquido="text-indigo-800/90"
                    />
                  </td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          /* TABELA MODO PROPOSTAS DEMAIS MODOS (Parcial, Não Recebida, Saldo Total, Sem Previsão) */
          <div className="overflow-x-auto border rounded-lg flex-1 min-h-[220px]">
            <table className="w-full text-left text-xs text-slate-700">
              <thead className="bg-slate-100 text-slate-600 font-semibold border-b sticky top-0 z-10">
                <tr>
                  <th className="p-2.5">Proposta</th>
                  <th className="p-2.5">Cliente</th>
                  <th className="p-2.5">Seguradora</th>
                  <th className="p-2.5 text-right">Comissão Prevista (Bruto)</th>
                  <th className="p-2.5 text-right text-emerald-800">Já Recebido (Bruto)</th>
                  <th className="p-2.5 text-right font-bold text-amber-900 bg-amber-100/70">
                    Saldo a Receber (Bruto)
                  </th>
                  <th className="p-2.5">Último Recebimento</th>
                  <th className="p-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedPropostas.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center p-8 text-slate-500">
                      Nenhuma proposta com saldo encontrada para esta categoria.
                    </td>
                  </tr>
                ) : (
                  paginatedPropostas.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/80">
                      <td className="p-2.5 font-bold text-slate-900">
                        <div className="flex flex-col">
                          <div className="flex items-center gap-1.5">
                            <span>{r.proposta}</span>
                            {r.isEndorsement && (
                              <Badge
                                variant="outline"
                                className="text-[10px] px-1.5 py-0 border-blue-200 bg-blue-50 text-blue-700 font-normal"
                              >
                                Endosso
                              </Badge>
                            )}
                          </div>
                          {r.apolice && r.apolice !== r.proposta && (
                            <span className="text-[10px] text-slate-400 font-normal">
                              Apólice: {r.apolice}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-2.5 font-medium text-slate-900 max-w-[160px] truncate">
                        {r.clienteNome}
                      </td>
                      <td className="p-2.5 text-slate-700">{r.seguradoraNome}</td>
                      <td className="p-2.5 text-right">
                        <ValorDuplo
                          bruto={r.previstoBruto}
                          liquido={r.previstoLiquido}
                          baseLiquida={r.baseLiquida}
                        />
                      </td>
                      <td className="p-2.5 text-right font-semibold text-emerald-700">
                        <span className="inline-flex flex-col items-end leading-tight">
                          <span>R$ {formatCurrency(r.rec)}</span>
                          {r.baseLiquida && (
                            <span className="text-[10px] text-slate-400 font-normal">
                              (base líquida)
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="p-2.5 text-right bg-amber-50/60">
                        <ValorDuplo
                          bruto={r.saldoBruto}
                          liquido={r.saldoLiquido}
                          baseLiquida={r.baseLiquida}
                          corBruto="text-amber-800"
                          corLiquido="text-amber-700/80"
                        />
                      </td>
                      <td className="p-2.5 text-slate-600">
                        {r.ultimoRecebimento ? formatDateDisplay(r.ultimoRecebimento) : '-'}
                      </td>
                      <td className="p-2.5 text-center">
                        <Badge
                          className={
                            r.statusText === 'Recebida'
                              ? 'bg-emerald-600 text-white'
                              : r.statusText === 'Parcial'
                                ? 'bg-blue-600 text-white'
                                : 'bg-amber-500 text-white'
                          }
                        >
                          {r.statusText}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-100 font-bold border-t sticky bottom-0 z-10 text-slate-900">
                <tr>
                  <td className="p-2.5" colSpan={3}>
                    Total Consolidado ({propostasRows.length} propostas)
                  </td>
                  <td className="p-2.5 text-right">
                    <ValorDuplo
                      bruto={totalPropostas.totalPrevisto}
                      liquido={totalPropostas.totalPrevistoLiquido}
                    />
                  </td>
                  <td className="p-2.5 text-right text-emerald-800">
                    R$ {formatCurrency(totalPropostas.totalRecebido)}
                  </td>
                  <td className="p-2.5 text-right bg-amber-200/70 text-sm font-extrabold">
                    <ValorDuplo
                      bruto={totalPropostas.totalSaldo}
                      liquido={totalPropostas.totalSaldoLiquido}
                      corBruto="text-amber-900"
                      corLiquido="text-amber-800/90"
                    />
                  </td>
                  <td colSpan={2}></td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* Paginação */}
        {totalPages > 1 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600 pt-2">
            <span>
              Exibindo {(page - 1) * PAGE_SIZE + 1} a {Math.min(page * PAGE_SIZE, activeRowsCount)}{' '}
              de {activeRowsCount} registros
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs px-2"
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                <ChevronLeft className="w-3.5 h-3.5 mr-0.5" /> Anterior
              </Button>
              <span className="font-semibold px-1">
                {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs px-2"
                disabled={page === totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Próxima <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
              </Button>
            </div>
          </div>
        )}

        <DialogFooter className="pt-2 border-t mt-2">
          <Button variant="outline" size="sm" onClick={() => handleOpenChange(false)}>
            Fechar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
