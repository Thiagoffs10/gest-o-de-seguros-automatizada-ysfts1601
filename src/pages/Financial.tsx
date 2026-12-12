import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useDebounce } from '@/hooks/use-debounce'
import {
  Edit2,
  CheckCircle2,
  Check,
  ArrowDownCircle,
  History,
  Trash2,
  Pencil,
  AlertTriangle,
  Building2,
  ArrowLeft,
  AlertCircle,
} from 'lucide-react'
import {
  getPolicies,
  updatePolicyFinancial,
  dispensarAlertaComissao60Batch,
} from '@/services/policies'
import { getParceiros } from '@/services/parceiros'
import {
  getParceiroDebitosPendentes,
  executarFechamentoParceiro,
} from '@/services/parceiro-pagamentos'
import { ParceiroDebito } from '@/types'
import { getSeguradoras } from '@/services/seguradoras'
import { getCustosFixos } from '@/services/custos-fixos'
import {
  getComissaoRecebimentos,
  reconciliarRecebimentosComPrevisoes,
  inferirCompetenciaRecebimento,
} from '@/services/comissao-recebimentos'
import {
  getComissoesPrevistasPaginated,
  ComissoesPrevistasPaginatedResult,
  getAllComissoesPrevistas,
} from '@/services/modelos-comissao'
import { getProdutos } from '@/services/produtos'
import {
  Policy,
  Parceiro,
  Seguradora,
  CustoFixo,
  FilterState,
  ComissaoRecebimento,
  Produto,
  ComissaoPrevista,
} from '@/types'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { GlobalFilters } from '@/components/GlobalFilters'
import { FinancialSummaryCards, CompetenciaProjecaoCard } from '@/components/FinancialSummaryCards'
import { ProducaoDetailModal, ProducaoDetailType } from '@/components/financial/ProducaoDetailModal'
import {
  RecebimentoDetailModal,
  RecebimentoDetailType,
} from '@/components/financial/RecebimentoDetailModal'
import {
  ProjecaoCompetenciaModal,
  CompetenciaProjecaoItem,
} from '@/components/financial/ProjecaoCompetenciaModal'
import { ResultadoProjetadoModal } from '@/components/financial/ResultadoProjetadoModal'
import { LucroRealizadoModal } from '@/components/financial/LucroRealizadoModal'
import { CommissionEditDialog, FinancialEditData } from '@/components/CommissionEditDialog'
import { RegistrarRecebimentoModal } from '@/components/RegistrarRecebimentoModal'
import { EditRecebimentoModal } from '@/components/EditRecebimentoModal'
import { EstornoRecebimentoModal } from '@/components/EstornoRecebimentoModal'
import { RotateCcw } from 'lucide-react'
import { deleteComissaoRecebimento } from '@/services/comissao-recebimentos'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { useRealtime } from '@/hooks/use-realtime'
import { usePermissions } from '@/hooks/use-permissions'
import { matchDocument } from '@/lib/document-validators'
import { todayLocalDate, formatDateDisplay } from '@/lib/utils'
import { computePeriodFromFilters, isDateInPeriod, isCompetenciaInPeriod } from '@/lib/date-filter'
import { gerarAnosSeletoresStr } from '@/lib/anos-selectores'
import {
  aplicarImpostoSeguradora,
  brutoLiquidoPrevisto,
  getSeguradoraImpostoPct,
  saldoBrutoLiquido,
} from '@/lib/comissao-bruto-liquido'
import {
  calcNetCommission,
  computePendenciasComissao60,
  computeReceivedCommissions,
  computePendingRepasses,
  computePaidRepasses,
  computePaidCosts,
  computePendingCosts,
  computeExpectedCommissions,
  computeExpectedRepasses,
  computeCosts,
  computeExpectedProfit,
  computeRealProfit,
  getPartnerPolicies,
  computeQuickPayLiquidacao,
} from '@/lib/financial-calcs'
import { DevTrackingPanel } from '@/components/DevTrackingPanel'
import {
  getCompetenciasFechadas,
  montarContasAReceberFechadas,
  ContaAReceberFechada,
} from '@/services/contas-a-receber-fechadas'
import { ContasAReceberFechadasCard } from '@/components/financial/ContasAReceberFechadasCard'
import { PortfolioExportButton } from '@/components/PortfolioExportButton'
import { ImportarExtratoModal } from '@/components/ImportarExtratoModal'
import { AlertasCentral } from '@/components/AlertasCentral'
import {
  FinanceiroTabs,
  AbaContainer,
  normalizarAba,
  AbaFinanceiro,
} from '@/components/financial/FinanceiroTabs'
import { VisaoGeralSimplificada } from '@/components/financial/VisaoGeralSimplificada'
import { FinancialPeriodSelector } from '@/components/financial/FinancialPeriodSelector'
import { ExtratoTabContent } from '@/components/financial/ExtratoTabContent'
import { NotasFiscaisTab } from '@/components/financial/NotasFiscaisTab'
import { BackButton } from '@/components/BackButton'
import { FileSpreadsheet, ChevronDown, ChevronRight, SlidersHorizontal, Plus } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const fmtMoney = (v: number) =>
  v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fmtPercent = (v: number) =>
  v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })

/**
 * Bruto "de cima" de uma previsão/parcela gravada em qualquer base:
 * - previsões de modelo "Por saldo/esgotamento" gravam a base LÍQUIDA (commission − iss);
 * - as demais gravam a base bruta.
 * Deriva o bruto a partir da apólice (commission) quando a gravada parece líquida:
 * gravada ≈ brutoDaApolice − issDaApolice. Nunca regrava dados — só exibição.
 */
function brutoExibidoDaPrevisao(
  valorPrevistoGravado: number,
  policy?: { commission?: number | string | null; iss?: number | string | null } | null,
): number {
  const gravado = Math.max(0, Math.round((Number(valorPrevistoGravado) || 0) * 100) / 100)
  const brutoApolice = Math.round((Number(policy?.commission) || 0) * 100) / 100
  const issApolice = Math.round((Number(policy?.iss) || 0) * 100) / 100
  const brutoDerivado = Math.round((gravado + issApolice) * 100) / 100
  if (brutoApolice > 0 && Math.abs(brutoDerivado - brutoApolice) <= 0.02) return brutoDerivado
  return gravado
}

export default function Financial() {
  const { toast } = useToast()
  const { can } = usePermissions()
  const [searchParams] = useSearchParams()
  const [allPolicies, setAllPolicies] = useState<Policy[]>([])
  const [parceiros, setParceiros] = useState<Parceiro[]>([])
  const [seguradoras, setSeguradoras] = useState<Seguradora[]>([])
  const [custosFixos, setCustosFixos] = useState<CustoFixo[]>([])
  const [recebimentos, setRecebimentos] = useState<ComissaoRecebimento[]>([])
  const [allComissoesPrevistasList, setAllComissoesPrevistasList] = useState<ComissaoPrevista[]>([])
  const [filters, setFilters] = useState<FilterState>({
    year: String(new Date().getFullYear()),
    month: String(new Date().getMonth() + 1),
  })
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [commFilter, setCommFilter] = useState('ALL')
  const [cpfCnpjFilter, setCpfCnpjFilter] = useState('')
  const [policySearchFilter, setPolicySearchFilter] = useState('')
  const [showMoreFilters, setShowMoreFilters] = useState(false)
  const [expandedPolicyIds, setExpandedPolicyIds] = useState<Set<string>>(new Set())

  const togglePolicyExpanded = (id: string) => {
    setExpandedPolicyIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  // Debounce de 300ms nos campos de busca de apólice/cliente e CPF/CNPJ
  const debouncedCpfCnpjFilter = useDebounce(cpfCnpjFilter, 300)
  const debouncedPolicySearchFilter = useDebounce(policySearchFilter, 300)
  const [editPolicy, setEditPolicy] = useState<Policy | null>(null)
  const [recebimentoPolicy, setRecebimentoPolicy] = useState<Policy | null>(null)
  const [recebimentoInitialComp, setRecebimentoInitialComp] = useState<string | undefined>(
    undefined,
  )
  const [recebimentoInitialPrevId, setRecebimentoInitialPrevId] = useState<string | undefined>(
    undefined,
  )
  const [recebimentoInitialValor, setRecebimentoInitialValor] = useState<number | undefined>(
    undefined,
  )
  const [recebimentoInitialEndorsementId, setRecebimentoInitialEndorsementId] = useState<
    string | undefined
  >(undefined)
  const [historyPolicy, setHistoryPolicy] = useState<Policy | null>(null)
  const [isEditRecebimentoOpen, setIsEditRecebimentoOpen] = useState(false)
  const [editingRecebimento, setEditingRecebimento] = useState<ComissaoRecebimento | null>(null)
  const [isEstornoOpen, setIsEstornoOpen] = useState(false)
  const [estornandoRecebimento, setEstornandoRecebimento] = useState<ComissaoRecebimento | null>(
    null,
  )
  const [isDeleteRecebimentoOpen, setIsDeleteRecebimentoOpen] = useState(false)
  const [deletingRecebimento, setDeletingRecebimento] = useState<ComissaoRecebimento | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  // Contas a receber de competências fechadas (Conciliação Mensal)
  const [contasFechadas, setContasFechadas] = useState<ContaAReceberFechada[]>([])
  const [confirmingContaId, setConfirmingContaId] = useState<string | null>(null)
  // Estado de minimização da lista de contas fechadas na aba A Receber (padrão: minimizada = true)
  const [contasFechadasMinimizada, setContasFechadasMinimizada] = useState<boolean>(true)

  // Estados para trava e modal informativo de débitos pendentes na baixa rápida de repasse
  const [quickPayPolicy, setQuickPayPolicy] = useState<Policy | null>(null)
  const [quickPayDebitos, setQuickPayDebitos] = useState<ParceiroDebito[]>([])
  const [isQuickPayModalOpen, setIsQuickPayModalOpen] = useState(false)
  const [quickPayLoading, setQuickPayLoading] = useState(false)

  const navigate = useNavigate()

  // Estados para modal de Detalhamento do Saldo a Receber por Seguradora
  const [isSeguradorasModalOpen, setIsSeguradorasModalOpen] = useState(false)
  const [selectedSeguradoraDetail, setSelectedSeguradoraDetail] = useState<{
    id: string
    nome: string
  } | null>(null)

  // Estados dos Modais de Detalhamento dos 5 Blocos (UX Operacional e Auditável)
  const [producaoModalType, setProducaoModalType] = useState<ProducaoDetailType | null>(null)
  const [recebimentoModalType, setRecebimentoModalType] = useState<RecebimentoDetailType | null>(
    null,
  )
  const [selectedProjecaoComp, setSelectedProjecaoComp] = useState<string | null>(null)
  const [isLucroRealModalOpen, setIsLucroRealModalOpen] = useState(false)
  const [isResultadoProjetadoOpen, setIsResultadoProjetadoOpen] = useState(false)

  const isOperationInProgressRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [commPage, setCommPage] = useState(1)
  const [repassePage, setRepassePage] = useState(1)
  const [produtos, setProdutos] = useState<Produto[]>([])

  // ETAPA 2B — ITEM 7: Sub-aba ou visão de comissões por competência/previsões com filtros server-side
  const [isImportarExtratoOpen, setIsImportarExtratoOpen] = useState(false)
  const [commViewTab, setCommViewTab] = useState<'apolices' | 'competencias'>('apolices')
  const [prevStatusFilter, setPrevStatusFilter] = useState<string>('ALL')
  const [prevSeguradoraFilter, setPrevSeguradoraFilter] = useState<string>('ALL')
  const [prevProdutoFilter, setPrevProdutoFilter] = useState<string>('ALL')
  const [prevPage, setPrevPage] = useState(1)
  const [prevPaginatedData, setPrevPaginatedData] = useState<ComissoesPrevistasPaginatedResult>({
    items: [],
    page: 1,
    perPage: 15,
    totalItems: 0,
    totalPages: 1,
  })
  const [prevLoading, setPrevLoading] = useState(false)

  // Estado da aba ativa sincronizada com ?aba= na URL
  const initialAba = normalizarAba(searchParams.get('aba'))
  const [activeTab, setActiveTab] = useState<AbaFinanceiro>(initialAba)

  const handleMudarAba = (novaAba: AbaFinanceiro) => {
    const norm = normalizarAba(novaAba)
    setActiveTab(norm)
    const currentParams = new URLSearchParams(searchParams)
    currentParams.set('aba', norm)
    navigate({ search: currentParams.toString() }, { replace: true })
  }

  // Drill-down da Visão Geral: leva à aba A Receber já focada na competência escolhida.
  // Importante: NÃO mexe nos filtros de status/comissão — voltar à Visão Geral restaura os
  // cards exatamente como estavam (o período seletor nunca é tocado por esses filtros).
  const handleIrParaAReceberPorCompetencia = useCallback(
    (competenciaRaw: string | null) => {
      if (competenciaRaw) {
        setRecebimentoModalType('saldo_total')
        setSelectedProjecaoComp(competenciaRaw)
      } else {
        handleMudarAba('a-receber')
      }
    },
    [handleMudarAba],
  )

  const ITEMS_PER_PAGE = 10

  // Lê eventual ?policy=, ?competencia=, ?prevId= e ?valor= da URL (quando redirecionado de PolicyDetail)
  useEffect(() => {
    const urlAba = searchParams.get('aba')
    if (urlAba) {
      setActiveTab(normalizarAba(urlAba))
    }
    const urlPolicy = searchParams.get('policy')
    const urlComp = searchParams.get('competencia')
    const urlPrevId = searchParams.get('prevId')
    const urlValor = searchParams.get('valor')
    const urlEndorsementId = searchParams.get('endorsementId')
    if (urlPolicy) {
      setPolicySearchFilter(urlPolicy)
    }
    if (urlComp) {
      setRecebimentoInitialComp(urlComp)
    }
    if (urlPrevId) {
      setRecebimentoInitialPrevId(urlPrevId)
    }
    if (urlValor) {
      const parsedVal = Number(urlValor)
      if (!isNaN(parsedVal) && parsedVal > 0) {
        setRecebimentoInitialValor(parsedVal)
      }
    }
    if (urlEndorsementId) {
      setRecebimentoInitialEndorsementId(urlEndorsementId)
    }
  }, [searchParams])

  useEffect(() => {
    setCommPage(1)
    setRepassePage(1)
  }, [filters, statusFilter, commFilter, debouncedCpfCnpjFilter, debouncedPolicySearchFilter])

  const hasLoadedInitialDataRef = useRef(false)

  const loadData = useCallback(async (isBackground = false) => {
    if (!isBackground && !hasLoadedInitialDataRef.current) {
      setLoading(true)
    }
    try {
      const [pols, pars, segs, custos, recs, prods, prevs] = await Promise.all([
        getPolicies(),
        getParceiros(),
        getSeguradoras(),
        getCustosFixos(),
        getComissaoRecebimentos().catch(() => []),
        getProdutos().catch(() => []),
        getAllComissoesPrevistas().catch(() => []),
      ])
      setAllPolicies(pols)
      setParceiros(pars)
      setSeguradoras(segs)
      setCustosFixos(custos)
      setRecebimentos(recs)
      setProdutos(prods)
      setAllComissoesPrevistasList(prevs)
      hasLoadedInitialDataRef.current = true
      // Contas a receber de competências fechadas: competências já fechadas na Conciliação
      getCompetenciasFechadas()
        .then((fechadas) => {
          setContasFechadas(
            montarContasAReceberFechadas({
              policies: pols,
              recebimentos: recs,
              comissoesPrevistas: prevs,
              fechadasSet: new Set(fechadas.map((f) => f.ano * 100 + f.mes)),
            }),
          )
        })
        .catch(() => setContasFechadas([]))
    } catch {
      /* ignored */
    } finally {
      setLoading(false)
    }
  }, [])

  // ETAPA 2B — ITEM 7: Carregar previsões por competência com paginação e filtros no servidor
  const loadPrevisoesServerSide = useCallback(async () => {
    setPrevLoading(true)
    try {
      const periodRange = computePeriodFromFilters(filters)
      const res = await getComissoesPrevistasPaginated({
        page: prevPage,
        perPage: 15,
        status: prevStatusFilter,
        seguradoraId: prevSeguradoraFilter,
        produtoId: prevProdutoFilter,
        periodStart: periodRange?.start || undefined,
        periodEnd: periodRange?.end || undefined,
      })
      setPrevPaginatedData(res)
    } catch {
      /* ignored */
    }
    setPrevLoading(false)
  }, [prevPage, prevStatusFilter, prevSeguradoraFilter, prevProdutoFilter, filters])

  useEffect(() => {
    loadPrevisoesServerSide()
  }, [loadPrevisoesServerSide])

  useEffect(() => {
    loadData()
  }, [loadData])
  // Ref para debounce/coalescência de refetches do realtime em segundo plano
  const realtimeDebounceTimerRef = useRef<NodeJS.Timeout | null>(null)
  const scheduleRealtimeReload = useCallback(
    (includePrevisoesServer = false) => {
      if (isOperationInProgressRef.current) return
      if (realtimeDebounceTimerRef.current) {
        clearTimeout(realtimeDebounceTimerRef.current)
      }
      realtimeDebounceTimerRef.current = setTimeout(() => {
        realtimeDebounceTimerRef.current = null
        if (!isOperationInProgressRef.current) {
          loadData(true)
          if (includePrevisoesServer) {
            loadPrevisoesServerSide()
          }
        }
      }, 250)
    },
    [loadData, loadPrevisoesServerSide],
  )

  useEffect(() => {
    return () => {
      if (realtimeDebounceTimerRef.current) {
        clearTimeout(realtimeDebounceTimerRef.current)
      }
    }
  }, [])

  useRealtime('policies', () => {
    scheduleRealtimeReload(false)
  })
  useRealtime('custos_fixos', () => {
    scheduleRealtimeReload(false)
  })
  useRealtime('comissao_recebimentos', () => {
    scheduleRealtimeReload(true)
  })
  useRealtime('comissoes_previstas', () => {
    scheduleRealtimeReload(true)
  })
  useRealtime('recebimentos_legados', () => {
    scheduleRealtimeReload(false)
  })

  const period = useMemo(() => computePeriodFromFilters(filters), [filters])

  // Cálculo das comissões sem baixa há mais de 60 dias corridos (Regra do Alerta do topo)
  const pendencias60 = useMemo(
    () => computePendenciasComissao60(allPolicies, recebimentos, allComissoesPrevistasList),
    [allPolicies, recebimentos, allComissoesPrevistasList],
  )

  // Mapa de total BRUTO recebido histórico por apólice (Regra: Já recebido = soma dos valores BRUTOS)
  const receivedGrossByPolicy = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of recebimentos) {
      const val = Number(r.valor_bruto) || 0
      map.set(r.policy, (map.get(r.policy) || 0) + val)
    }
    return map
  }, [recebimentos])

  // Mapa de última data de recebimento por apólice
  const lastReceiptDateByPolicy = useMemo(() => {
    const map = new Map<string, string>()
    for (const r of recebimentos) {
      if (r.data_recebimento) {
        const curr = map.get(r.policy)
        if (!curr || r.data_recebimento > curr) {
          map.set(r.policy, r.data_recebimento)
        }
      }
    }
    return map
  }, [recebimentos])

  // Mapa de total LÍQUIDO recebido por apólice (Receita líquida realizada)
  const receivedNetByPolicy = useMemo(() => {
    const map = new Map<string, number>()
    for (const r of recebimentos) {
      const val = r.valor_liquido != null ? Number(r.valor_liquido) : Number(r.valor_bruto) || 0
      map.set(r.policy, (map.get(r.policy) || 0) + val)
    }
    return map
  }, [recebimentos])

  // Reconciliação unificada recebimento ↔ previsão com inferência de data e FIFO por esgotamento
  const reconciliacaoMap = useMemo(
    () => reconciliarRecebimentosComPrevisoes(allComissoesPrevistasList, recebimentos),
    [allComissoesPrevistasList, recebimentos],
  )

  const policiesWithActiveEndorsementInPeriod = useMemo(() => {
    const set = new Set<string>()
    for (const prev of allComissoesPrevistasList) {
      if (!prev.endorsement || prev.status === 'Cancelada') continue
      // Incluir apenas se a previsão pertencer ao período e tiver saldo pendente real
      if (isCompetenciaInPeriod(period, prev.competencia, prev.data_prevista)) {
        const recRes = reconciliacaoMap.get(prev.id)
        const vPrev = Number(prev.valor_previsto) || 0
        const recBruto = recRes ? recRes.valorRecebidoBruto : 0
        const saldo = recRes
          ? recRes.saldo
          : Math.max(0, Math.round((vPrev - recBruto) * 100) / 100)
        const isRecebida = prev.status === 'Recebida' || saldo <= 0.009
        if (saldo > 0.009 && !isRecebida) {
          set.add(prev.policy)
        }
      }
    }
    return set
  }, [allComissoesPrevistasList, period, reconciliacaoMap])

  // Helper para verificar se comissão da apólice está quitada (Soma dos BRUTOS >= previsto ou saldo consolidado zerado)
  const isPolicyCommissionSettled = useCallback(
    (p: Policy) => {
      // 1. Se a apólice possui previsões cadastradas (inclusive endossos), verificar o saldo consolidado de todas as previsões
      const polPrevs = allComissoesPrevistasList.filter(
        (prev) => prev.policy === p.id && prev.status !== 'Cancelada',
      )

      if (polPrevs.length > 0) {
        let totalSaldo = 0
        let totalRecebidoBruto = 0
        for (const prev of polPrevs) {
          const recRes = reconciliacaoMap.get(prev.id)
          const vPrev = Number(prev.valor_previsto) || 0
          const s = recRes
            ? recRes.saldo
            : Math.max(
                0,
                Math.round((vPrev - (recRes ? recRes.valorRecebidoBruto : 0)) * 100) / 100,
              )
          totalSaldo = Math.round((totalSaldo + s) * 100) / 100
          totalRecebidoBruto =
            Math.round((totalRecebidoBruto + (recRes ? recRes.valorRecebidoBruto : 0)) * 100) / 100
        }
        // Se todas as previsões da apólice estão totalmente recebidas (saldo consolidado zerado)
        if (totalSaldo <= 0.009 && (totalRecebidoBruto > 0.009 || Boolean(p.comissao_recebida))) {
          return true
        }
      }

      // Se a apólice possui endosso com previsão ativa e saldo pendente no período, ela NÃO está liquidada
      if (policiesWithActiveEndorsementInPeriod.has(p.id)) {
        return false
      }
      if (p.comissao_recebida) return true
      const previsto =
        p.commission != null
          ? Number(p.commission)
          : Math.round(
              (((p.valor_liquido || p.premium_amount || 0) * (p.commission_percent || 0)) / 100) *
                100,
            ) / 100
      const recBruto = receivedGrossByPolicy.get(p.id) || 0
      return previsto > 0 && recBruto >= previsto - 0.009
    },
    [
      receivedGrossByPolicy,
      policiesWithActiveEndorsementInPeriod,
      allComissoesPrevistasList,
      reconciliacaoMap,
    ],
  )

  const applyFilters = useCallback(
    (p: Policy, checkDate = true): boolean => {
      if (
        checkDate &&
        !isDateInPeriod(period, p.start_date) &&
        !policiesWithActiveEndorsementInPeriod.has(p.id)
      ) {
        return false
      }

      if (statusFilter !== 'ALL') {
        if (statusFilter === 'Vencida' || statusFilter === 'Expirada') {
          if (p.status !== 'Vencida' && p.status !== 'Expirada') return false
        } else if (p.status !== statusFilter) {
          return false
        }
      }
      const isSettled = isPolicyCommissionSettled(p)
      if (commFilter === 'received' && !isSettled) return false
      if (commFilter === 'pending' && isSettled) return false
      if (filters.partnerId && filters.partnerId !== 'ALL' && p.parceiro !== filters.partnerId)
        return false
      if (
        filters.seguradoraId &&
        filters.seguradoraId !== 'ALL' &&
        p.seguradora !== filters.seguradoraId
      )
        return false
      if (
        filters.tipoSeguro &&
        filters.tipoSeguro !== 'ALL' &&
        p.tipo_de_seguro !== filters.tipoSeguro &&
        p.coverage_type !== filters.tipoSeguro
      )
        return false
      if (debouncedCpfCnpjFilter.trim()) {
        if (!matchDocument(p.expand?.client, debouncedCpfCnpjFilter)) return false
      }
      if (debouncedPolicySearchFilter.trim()) {
        const query = debouncedPolicySearchFilter.trim().toLowerCase()
        const propNum = (p.numero_proposta || '').toLowerCase()
        const polNum = (p.policy_number || '').toLowerCase()
        const clientName = (p.expand?.client?.name || '').toLowerCase()
        if (!propNum.includes(query) && !polNum.includes(query) && !clientName.includes(query))
          return false
      }
      return true
    },
    [
      statusFilter,
      commFilter,
      filters,
      debouncedCpfCnpjFilter,
      debouncedPolicySearchFilter,
      period,
      isPolicyCommissionSettled,
      policiesWithActiveEndorsementInPeriod,
    ],
  )

  // Mapa de recebimentos por apólice no período selecionado
  const recsInPeriodByPolicy = useMemo(() => {
    const set = new Set<string>()
    for (const r of recebimentos) {
      if (r.data_recebimento && isDateInPeriod(period, r.data_recebimento)) {
        set.add(r.policy)
      }
    }
    return set
  }, [recebimentos, period])

  const tablePolicies = useMemo(
    () =>
      allPolicies
        .filter((p) => {
          // Se o usuário digitou uma busca específica de apólice/cliente ou CPF/CNPJ, priorizar exibição
          const isTargetedSearch = Boolean(
            debouncedPolicySearchFilter.trim() || debouncedCpfCnpjFilter.trim(),
          )

          // Se filtro de comissão for 'received', incluir apólices cuja comissão foi recebida no período selecionado
          if (commFilter === 'received') {
            if (!applyFilters(p, false)) return false
            if (isTargetedSearch) return true
            const hasRecInPeriod = recsInPeriodByPolicy.has(p.id)
            const hasLegacyInPeriod =
              p.comissao_recebida === true &&
              Boolean(p.data_recebimento_comissao) &&
              isDateInPeriod(period, p.data_recebimento_comissao)
            return hasRecInPeriod || hasLegacyInPeriod
          }
          // Se filtro de comissão for 'pending'
          if (commFilter === 'pending') {
            if (!applyFilters(p, !isTargetedSearch)) return false
            return !isPolicyCommissionSettled(p)
          }
          // Se 'ALL', apólices iniciadas no período OU comissão recebida no período (ou achadas pela busca direta)
          if (!applyFilters(p, false)) return false
          if (isTargetedSearch) return true
          const inStart = isDateInPeriod(period, p.start_date)
          const inReceived =
            recsInPeriodByPolicy.has(p.id) ||
            (p.comissao_recebida === true &&
              Boolean(p.data_recebimento_comissao) &&
              isDateInPeriod(period, p.data_recebimento_comissao))
          return inStart || inReceived || policiesWithActiveEndorsementInPeriod.has(p.id)
        })
        .sort((a, b) => {
          // 1. Prioridade operacional: apólices pendentes (com saldo a receber > 0) antes das quitadas
          const settledA = isPolicyCommissionSettled(a) ? 1 : 0
          const settledB = isPolicyCommissionSettled(b) ? 1 : 0
          if (settledA !== settledB) return settledA - settledB

          // 2. Apólices mais recentes cadastradas primeiro (por policy_code decrescente)
          const codeA = Number(a.policy_code) || 0
          const codeB = Number(b.policy_code) || 0
          if (codeA !== codeB) return codeB - codeA

          // 3. Fallback por data de vigência / criação
          const dateA = a.start_date || a.created || ''
          const dateB = b.start_date || b.created || ''
          if (dateA !== dateB) return dateB.localeCompare(dateA)

          return (b.id || '').localeCompare(a.id || '')
        }),
    [
      allPolicies,
      applyFilters,
      commFilter,
      period,
      recsInPeriodByPolicy,
      debouncedPolicySearchFilter,
      debouncedCpfCnpjFilter,
      isPolicyCommissionSettled,
      policiesWithActiveEndorsementInPeriod,
    ],
  )

  // Apólices filtradas pelas condições (exceto data), para aplicar regras de data do evento em comissões recebidas e repasses pagos
  const matchingPolicies = useMemo(
    () => allPolicies.filter((p) => applyFilters(p, false)),
    [allPolicies, applyFilters],
  )

  const metrics = useMemo(() => {
    // Apólices iniciadas no período (produção do mês)
    const periodStartPolicies = matchingPolicies.filter((p) => isDateInPeriod(period, p.start_date))
    const expectedCommissions = computeExpectedCommissions(periodStartPolicies, period)

    // Filtra recebimentos do período separando recebimentos reais registrados pelo sistema dos legados/importados
    const matchingPolicyIds = new Set(matchingPolicies.map((p) => p.id))
    const recsInPeriod = recebimentos.filter((r) => {
      if (!r.data_recebimento || !isDateInPeriod(period, r.data_recebimento)) return false
      if (matchingPolicies.length > 0 && !matchingPolicyIds.has(r.policy)) return false
      return true
    })

    // Recebimentos do sistema (exclui origem 'Legado')
    const realRecsInPeriod = recsInPeriod.filter((r) => r.origem !== 'Legado')
    // Recebimentos do legado
    const legacyRecsInPeriod = recsInPeriod.filter((r) => r.origem === 'Legado')

    // Baixas reais registradas no sistema no mês
    const systemReceivedCommissions =
      Math.round(
        realRecsInPeriod.reduce(
          (s, r) =>
            s + (r.valor_liquido != null ? Number(r.valor_liquido) : Number(r.valor_bruto) || 0),
          0,
        ) * 100,
      ) / 100

    // Recebimentos do histórico legado importado no mês
    const legacyReceivedCommissions =
      Math.round(
        legacyRecsInPeriod.reduce(
          (s, r) =>
            s + (r.valor_liquido != null ? Number(r.valor_liquido) : Number(r.valor_bruto) || 0),
          0,
        ) * 100,
      ) / 100

    // Valor PRINCIPAL de "Comissão Recebida no Mês" = baixas do sistema + legado recebido no mês
    const receivedCommissions =
      Math.round((systemReceivedCommissions + legacyReceivedCommissions) * 100) / 100

    // BLOCO 1 — PRODUÇÃO E COMISSÕES
    const premioLiquidoVendido =
      Math.round(
        periodStartPolicies.reduce((sum, p) => {
          return sum + Number(p.valor_liquido || p.premium_amount || 0)
        }, 0) * 100,
      ) / 100

    const premioBrutoVendido =
      Math.round(
        periodStartPolicies.reduce((sum, p) => {
          return sum + Number(p.valor_bruto != null ? p.valor_bruto : p.premium_amount || 0)
        }, 0) * 100,
      ) / 100

    const comissaoBrutaPrevista =
      Math.round(
        periodStartPolicies.reduce((sum, p) => {
          const premio = Number(p.valor_liquido || p.premium_amount || 0)
          const pct = Number(p.commission_percent || 0)
          const cBruta =
            p.commission != null
              ? Number(p.commission)
              : Math.round(((premio * pct) / 100) * 100) / 100
          return sum + cBruta
        }, 0) * 100,
      ) / 100

    const issDeducoesPrevistas =
      Math.round(periodStartPolicies.reduce((sum, p) => sum + Number(p.iss || 0), 0) * 100) / 100

    const comissaoLiquidaPrevista = Math.max(
      0,
      Math.round((comissaoBrutaPrevista - issDeducoesPrevistas) * 100) / 100,
    )

    // Agrupamento de previsões por apólice para cálculos de saldo reconciliado líquido
    const prevsByPolicyMap = new Map<string, ComissaoPrevista[]>()
    for (const prev of allComissoesPrevistasList) {
      if (prev.status === 'Cancelada') continue
      if (!prevsByPolicyMap.has(prev.policy)) {
        prevsByPolicyMap.set(prev.policy, [])
      }
      prevsByPolicyMap.get(prev.policy)!.push(prev)
    }

    // BLOCO 2 — RECEBIMENTOS: decomposição entre saldo parcial e comissões ainda não recebidas (base líquida/reconciliada)
    let hasPartialReceipts = false
    let saldoParcialRecebido = 0
    let comissoesNaoRecebidas = 0

    const periodStartPolicyIds = new Set(periodStartPolicies.map((p) => p.id))

    periodStartPolicies.forEach((p) => {
      if (p.status === 'Cancelada') return

      const polPrevs = prevsByPolicyMap.get(p.id) || []
      if (polPrevs.length > 0) {
        // Apólices com previsões cadastradas: saldo a receber = soma dos recResult.saldo das parcelas ativas
        // (Nota: previsões vinculadas a endosso pertencem ao fluxo de endosso e competência própria)
        let polSaldo = 0
        let polRecebidoBruto = 0
        polPrevs.forEach((prev) => {
          if (prev.endorsement) return
          const recResult = reconciliacaoMap.get(prev.id)
          const s = recResult ? recResult.saldo : Number(prev.valor_previsto) || 0
          const rBruto = recResult ? recResult.valorRecebidoBruto : 0
          polSaldo = Math.round((polSaldo + s) * 100) / 100
          polRecebidoBruto = Math.round((polRecebidoBruto + rBruto) * 100) / 100
        })

        if (polSaldo > 0.009) {
          if (polRecebidoBruto > 0.009) {
            hasPartialReceipts = true
            saldoParcialRecebido = Math.round((saldoParcialRecebido + polSaldo) * 100) / 100
          } else {
            comissoesNaoRecebidas = Math.round((comissoesNaoRecebidas + polSaldo) * 100) / 100
          }
        }
      } else {
        // Apólices do período SEM previsão: previsto = comissão LÍQUIDA (bruto − iss), recebido = receivedNetByPolicy.get(p.id)
        const commBruta =
          p.commission != null
            ? Number(p.commission)
            : Math.round(
                (((p.valor_liquido || p.premium_amount || 0) * (p.commission_percent || 0)) / 100) *
                  100,
              ) / 100
        const iss = Number(p.iss || 0)
        const previsto = Math.max(0, Math.round((commBruta - iss) * 100) / 100)
        const rec = receivedNetByPolicy.get(p.id) ?? (p.comissao_recebida ? previsto : 0)
        const saldo = Math.max(0, Math.round((previsto - rec) * 100) / 100)

        if (saldo > 0.009) {
          if (rec > 0.009) {
            hasPartialReceipts = true
            saldoParcialRecebido = Math.round((saldoParcialRecebido + saldo) * 100) / 100
          } else {
            comissoesNaoRecebidas = Math.round((comissoesNaoRecebidas + saldo) * 100) / 100
          }
        }
      }
    })

    // INCLUSÃO DE PREVISÕES DE ENDOSSO:
    // Coleta previsões ativas com endorsement vinculado cuja competência/data_prevista caia no período selecionado,
    // garantindo que endossos de apólices iniciadas em meses anteriores (ou no próprio mês) componham os cards de pendência.
    for (const prev of allComissoesPrevistasList) {
      if (!prev.endorsement || prev.status === 'Cancelada') continue
      if (!isCompetenciaInPeriod(period, prev.competencia, prev.data_prevista)) continue

      // Verificar se a apólice pai não está cancelada e atende aos filtros gerais
      const parentPol = allPolicies.find((p) => p.id === prev.policy)
      if (parentPol) {
        if (parentPol.status === 'Cancelada') continue
        if (!applyFilters(parentPol, false)) continue
      }

      const recResult = reconciliacaoMap.get(prev.id)
      const vPrev = Number(prev.valor_previsto) || 0
      const recBruto = recResult ? recResult.valorRecebidoBruto : 0
      const saldoPrev = recResult
        ? recResult.saldo
        : Math.max(0, Math.round((vPrev - recBruto) * 100) / 100)

      if (saldoPrev > 0.009) {
        if (recBruto > 0.009) {
          hasPartialReceipts = true
          saldoParcialRecebido = Math.round((saldoParcialRecebido + saldoPrev) * 100) / 100
        } else {
          comissoesNaoRecebidas = Math.round((comissoesNaoRecebidas + saldoPrev) * 100) / 100
        }
      }
    }

    const saldoTotalAReceber =
      Math.round((saldoParcialRecebido + comissoesNaoRecebidas) * 100) / 100
    const pendingCommissions = saldoTotalAReceber

    // Repasses pagos: data de pagamento pertence ao período selecionado
    const paidRepasses = computePaidRepasses(matchingPolicies, period)
    const pendingRepasses = computePendingRepasses(periodStartPolicies)
    const paidCosts = computePaidCosts(custosFixos, period)
    const pendingCosts = computePendingCosts(custosFixos, period)
    const expectedRepasses = computeExpectedRepasses(periodStartPolicies, period)
    const totalCustos = computeCosts(custosFixos, period)
    const expectedProfit = computeExpectedProfit(expectedCommissions, expectedRepasses, totalCustos)
    const realProfit = computeRealProfit(receivedCommissions, paidRepasses, paidCosts)

    // Repasses na tabela: apólices com repasse cuja vigência é do período (produção) OU cujo repasse pago ocorreu no período
    const partnerPols = matchingPolicies.filter((p) => {
      if (
        p.tipo_de_venda !== 'Parceiro' ||
        !(p.parceiro || p.expand?.parceiro) ||
        (p.valor_repasse || 0) <= 0
      ) {
        return false
      }
      const inStart = isDateInPeriod(period, p.start_date)
      const inPaid =
        p.pago_parceiro &&
        Boolean(p.data_pagamento_parceiro) &&
        isDateInPeriod(period, p.data_pagamento_parceiro)
      return inStart || inPaid
    })

    // Apólices pendentes com saldo individual calculado com precisão de arredondamento em centavos
    const pendingPoliciesList = periodStartPolicies
      .map((p) => {
        const polPrevs = prevsByPolicyMap.get(p.id) || []
        if (polPrevs.length > 0) {
          let vPrev = 0
          let vRec = 0
          let vSaldo = 0
          polPrevs.forEach((prev) => {
            const recRes = reconciliacaoMap.get(prev.id)
            const pPrev = Number(prev.valor_previsto) || 0
            const pRec = recRes ? recRes.valorRecebidoBruto : 0
            const pSaldo = recRes
              ? recRes.saldo
              : Math.max(0, Math.round((pPrev - pRec) * 100) / 100)
            vPrev = Math.round((vPrev + pPrev) * 100) / 100
            vRec = Math.round((vRec + pRec) * 100) / 100
            vSaldo = Math.round((vSaldo + pSaldo) * 100) / 100
          })
          return { policy: p, previsto: vPrev, rec: vRec, saldo: vSaldo }
        }

        const commBruta =
          p.commission != null
            ? Number(p.commission)
            : Math.round(
                (((p.valor_liquido || p.premium_amount || 0) * (p.commission_percent || 0)) / 100) *
                  100,
              ) / 100
        const iss = Number(p.iss || 0)
        const previsto = Math.max(0, Math.round((commBruta - iss) * 100) / 100)
        const rec = receivedNetByPolicy.get(p.id) ?? (p.comissao_recebida ? previsto : 0)
        const saldo = Math.max(0, Math.round((previsto - rec) * 100) / 100)
        return { policy: p, previsto, rec, saldo }
      })
      .filter((item) => item.saldo > 0)

    // Agrupamento por seguradora (Nível 1 e Nível 2)
    // Coleta saldo a receber vigente por seguradora considerando:
    // a) Previsões de comissão vigentes não canceladas (comissoes_previstas), incluindo parcelas de apólices e de endossos
    // b) Apólices ativas/vigentes com comissão ainda não recebida que ainda não possuem parcelamento em comissoes_previstas (legado direto)
    const policiesWithPrevisoes = new Set(allComissoesPrevistasList.map((cp) => cp.policy))

    // Prepara mapa de seguradoras
    const seguradoraMap = new Map<
      string,
      {
        id: string
        nome: string
        saldoTotal: number
        itens: Array<{
          id: string
          tipo: 'Apolice' | 'Endosso'
          clienteNome: string
          propostaNumero: string
          apoliceNumero?: string
          competenciaOuOrigem: string
          valorPrevisto: number
          valorRecebido: number
          saldo: number
          status: 'Pendente' | 'Parcial'
          policy?: Policy
          comissaoPrevistaId?: string
        }>
      }
    >()

    const getOrCreateSegEntry = (segId: string, segNome: string) => {
      if (!seguradoraMap.has(segId)) {
        seguradoraMap.set(segId, {
          id: segId,
          nome: segNome,
          saldoTotal: 0,
          itens: [],
        })
      }
      return seguradoraMap.get(segId)!
    }

    // 1. Processar comissoes_previstas ativas
    for (const prev of allComissoesPrevistasList) {
      if (prev.status === 'Cancelada') continue
      const recResult = reconciliacaoMap.get(prev.id)
      const recBrutoDesta = recResult ? recResult.valorRecebidoBruto : 0
      const vPrev = Number(prev.valor_previsto) || 0
      const saldoDesta = recResult
        ? recResult.saldo
        : Math.max(0, Math.round((vPrev - recBrutoDesta) * 100) / 100)

      if (saldoDesta <= 0) continue

      const targetPolicy =
        (prev as any).expand?.policy || allPolicies.find((p) => p.id === prev.policy)

      // Se a apólice associada foi cancelada, não contabilizar como saldo ativo
      if (targetPolicy && targetPolicy.status === 'Cancelada') continue

      const segId =
        targetPolicy?.seguradora ||
        (prev as any).expand?.policy?.seguradora ||
        targetPolicy?.insurance_company ||
        'nao_identificada'

      const segNome =
        seguradoras.find((s) => s.id === segId)?.nome ||
        (prev as any).expand?.policy?.expand?.seguradora?.nome ||
        targetPolicy?.expand?.seguradora?.nome ||
        targetPolicy?.insurance_company ||
        'Seguradora Não Identificada'

      const clienteNome =
        (prev as any).expand?.policy?.expand?.client?.name ||
        targetPolicy?.expand?.client?.name ||
        'Cliente Não Identificado'

      const propostaNumero =
        targetPolicy?.numero_proposta ||
        (prev as any).expand?.policy?.numero_proposta ||
        targetPolicy?.policy_number ||
        '-'

      const apoliceNumero =
        targetPolicy?.policy_number || (prev as any).expand?.policy?.policy_number

      const entry = getOrCreateSegEntry(segId, segNome)
      entry.saldoTotal = Math.round((entry.saldoTotal + saldoDesta) * 100) / 100
      entry.itens.push({
        id: prev.id,
        tipo: prev.endorsement ? 'Endosso' : 'Apolice',
        clienteNome,
        propostaNumero,
        apoliceNumero,
        competenciaOuOrigem: prev.competencia || `Parc. ${prev.parcela_numero || 1}`,
        valorPrevisto: vPrev,
        valorRecebido: recBrutoDesta,
        saldo: saldoDesta,
        status: recBrutoDesta > 0 ? 'Parcial' : 'Pendente',
        policy: targetPolicy,
      })
    }

    // 2. Processar apólices que NÃO têm comissoes_previstas geradas mas têm comissão pendente
    for (const p of allPolicies) {
      if (p.status === 'Cancelada' || p.comissao_recebida) continue
      if (policiesWithPrevisoes.has(p.id)) continue

      const previsto =
        p.commission != null
          ? Number(p.commission)
          : Math.round(
              (((p.valor_liquido || p.premium_amount || 0) * (p.commission_percent || 0)) / 100) *
                100,
            ) / 100

      const rec = receivedGrossByPolicy.get(p.id) ?? 0
      const saldo = Math.max(0, Math.round((previsto - rec) * 100) / 100)
      if (saldo <= 0) continue

      const segId = p.seguradora || p.insurance_company || 'nao_identificada'
      const segNome =
        seguradoras.find((s) => s.id === p.seguradora)?.nome ||
        p.expand?.seguradora?.nome ||
        p.insurance_company ||
        'Seguradora Não Identificada'

      const clienteNome = p.expand?.client?.name || 'Cliente Não Informado'
      const propostaNumero = p.numero_proposta || p.policy_number || '-'

      const entry = getOrCreateSegEntry(segId, segNome)
      entry.saldoTotal = Math.round((entry.saldoTotal + saldo) * 100) / 100
      entry.itens.push({
        id: `pol_${p.id}`,
        tipo: 'Apolice',
        clienteNome,
        propostaNumero,
        apoliceNumero: p.policy_number,
        competenciaOuOrigem: 'À Vista',
        valorPrevisto: previsto,
        valorRecebido: rec,
        saldo,
        status: rec > 0 ? 'Parcial' : 'Pendente',
        policy: p,
      })
    }

    // Incluir previsões de endosso no detalhamento por seguradora se competência no período
    for (const prev of allComissoesPrevistasList) {
      if (!prev.endorsement || prev.status === 'Cancelada') continue
      if (!isCompetenciaInPeriod(period, prev.competencia, prev.data_prevista)) continue

      const parentPol = allPolicies.find((p) => p.id === prev.policy)
      if (parentPol) {
        if (parentPol.status === 'Cancelada') continue
        if (!applyFilters(parentPol, false)) continue
      }

      const recResult = reconciliacaoMap.get(prev.id)
      const vPrev = Number(prev.valor_previsto) || 0
      const recBruto = recResult ? recResult.valorRecebidoBruto : 0
      const saldoPrev = recResult
        ? recResult.saldo
        : Math.max(0, Math.round((vPrev - recBruto) * 100) / 100)

      if (saldoPrev <= 0.009) continue

      const segId =
        parentPol?.seguradora ||
        (prev as any).expand?.policy?.seguradora ||
        parentPol?.insurance_company ||
        'nao_identificada'
      const segNome =
        seguradoras.find((s) => s.id === segId)?.nome ||
        parentPol?.expand?.seguradora?.nome ||
        (prev as any).expand?.policy?.expand?.seguradora?.nome ||
        parentPol?.insurance_company ||
        'Seguradora Não Identificada'

      const clienteNome =
        parentPol?.expand?.client?.name ||
        (prev as any).expand?.policy?.expand?.client?.name ||
        'Cliente Não Informado'
      const propostaNumero =
        parentPol?.numero_proposta ||
        (prev as any).expand?.policy?.numero_proposta ||
        parentPol?.policy_number ||
        '-'

      const entry = getOrCreateSegEntry(segId, segNome)
      entry.saldoTotal = Math.round((entry.saldoTotal + saldoPrev) * 100) / 100
      entry.itens.push({
        id: `prev_${prev.id}`,
        tipo: 'Endosso',
        clienteNome,
        propostaNumero,
        apoliceNumero: parentPol?.policy_number || (prev as any).expand?.policy?.policy_number,
        competenciaOuOrigem: prev.competencia || 'Endosso',
        valorPrevisto: vPrev,
        valorRecebido: recBruto,
        saldo: saldoPrev,
        status: recBruto > 0 ? 'Parcial' : 'Pendente',
        policy: parentPol,
        comissaoPrevistaId: prev.id,
      })
    }

    const seguradorasBreakdown = Array.from(seguradoraMap.values()).sort(
      (a, b) => b.saldoTotal - a.saldoTotal,
    )

    // Total consolidado por seguradoras arredondado a 2 casas
    const totalSeguradorasSaldo =
      Math.round(seguradorasBreakdown.reduce((sum, s) => sum + s.saldoTotal, 0) * 100) / 100

    // PROJEÇÃO DE RECEBIMENTOS (BLOCO 3)
    // Agrupa comissões previstas ativas com saldo > 0 por competência
    const compProjMap = new Map<
      string,
      {
        competenciaRaw: string
        competenciaLabel: string
        valorPrevisto: number
        valorRecebido: number
        saldoPrevisto: number
        count: number
      }
    >()

    const projecaoItemsList: CompetenciaProjecaoItem[] = []

    for (const prev of allComissoesPrevistasList) {
      if (prev.status === 'Cancelada') continue
      const recResult = reconciliacaoMap.get(prev.id)
      const recBrutoDesta = recResult ? recResult.valorRecebidoBruto : 0
      const vPrev = Number(prev.valor_previsto) || 0
      const saldoDesta = recResult
        ? recResult.saldo
        : Math.max(0, Math.round((vPrev - recBrutoDesta) * 100) / 100)

      if (saldoDesta <= 0) continue

      const targetPolicy =
        (prev as any).expand?.policy || allPolicies.find((p) => p.id === prev.policy)
      if (targetPolicy && targetPolicy.status === 'Cancelada') continue

      // Formatar chave de competência: ex "09/2026" -> "SET/26"
      const rawComp = prev.competencia || 'Sem Data'
      let labelComp = rawComp
      if (rawComp.includes('/')) {
        const [mStr, yStr] = rawComp.split('/')
        const mNum = parseInt(mStr, 10)
        const monthNames = [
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
        if (mNum >= 1 && mNum <= 12) {
          const shortYear = yStr ? yStr.slice(-2) : ''
          labelComp = `${monthNames[mNum - 1]}/${shortYear}`
        }
      }

      const clienteNome =
        (prev as any).expand?.policy?.expand?.client?.name ||
        targetPolicy?.expand?.client?.name ||
        'Cliente Não Identificado'
      const segNome =
        seguradoras.find(
          (s) => s.id === (targetPolicy?.seguradora || (prev as any).expand?.policy?.seguradora),
        )?.nome ||
        (prev as any).expand?.policy?.expand?.seguradora?.nome ||
        targetPolicy?.expand?.seguradora?.nome ||
        targetPolicy?.insurance_company ||
        '-'
      const prodNome =
        (prev as any).expand?.policy?.expand?.produto?.nome ||
        targetPolicy?.expand?.produto?.nome ||
        targetPolicy?.tipo_de_seguro ||
        '-'
      const propNum =
        targetPolicy?.numero_proposta ||
        (prev as any).expand?.policy?.numero_proposta ||
        targetPolicy?.policy_number ||
        '-'
      const apolNum = targetPolicy?.policy_number || (prev as any).expand?.policy?.policy_number

      if (!compProjMap.has(rawComp)) {
        compProjMap.set(rawComp, {
          competenciaRaw: rawComp,
          competenciaLabel: labelComp,
          valorPrevisto: 0,
          valorRecebido: 0,
          saldoPrevisto: 0,
          count: 0,
        })
      }

      const cEntry = compProjMap.get(rawComp)!
      cEntry.valorPrevisto = Math.round((cEntry.valorPrevisto + vPrev) * 100) / 100
      cEntry.valorRecebido = Math.round((cEntry.valorRecebido + recBrutoDesta) * 100) / 100
      cEntry.saldoPrevisto = Math.round((cEntry.saldoPrevisto + saldoDesta) * 100) / 100
      cEntry.count += 1

      projecaoItemsList.push({
        id: prev.id,
        propostaNumero: propNum,
        apoliceNumero: apolNum,
        clienteNome,
        seguradoraNome: segNome,
        produtoNome: prodNome,
        competencia: rawComp,
        valorPrevisto: vPrev,
        valorRecebido: recBrutoDesta,
        saldoPrevisto: saldoDesta,
        origem: prev.endorsement ? 'Endosso' : 'Apólice',
      })
    }

    // Ordena competências cronologicamente (MM/YYYY)
    const sortedCompCards: CompetenciaProjecaoCard[] = Array.from(compProjMap.values())
      .sort((a, b) => {
        if (!a.competenciaRaw.includes('/') || !b.competenciaRaw.includes('/')) return 0
        const [ma, ya] = a.competenciaRaw.split('/').map(Number)
        const [mb, yb] = b.competenciaRaw.split('/').map(Number)
        return ya !== yb ? ya - yb : ma - mb
      })
      .map((c) => ({
        competencia: c.competenciaLabel,
        competenciaRaw: c.competenciaRaw,
        valorPrevisto: c.valorPrevisto,
        valorRecebido: c.valorRecebido,
        saldoPrevisto: c.saldoPrevisto,
        count: c.count,
      }))

    // CÁLCULO DO CARD "SEM PREVISÃO DEFINIDA" (Bloco 3):
    // REMOVIDO o cálculo residual por diferença.
    // saldoSemPrevisao passa a ser a SOMA dos saldos de itens REAIS do período sem previsão com competência confiável.
    // REMOVIDO o fallback que forçava countSemPrevisao = 1.
    const itensSemPrevisaoReais = periodStartPolicies.filter((p) => {
      if (p.status === 'Cancelada' || isPolicyCommissionSettled(p)) return false
      return !policiesWithPrevisoes.has(p.id)
    })

    let saldoSemPrevisao = 0
    itensSemPrevisaoReais.forEach((p) => {
      const commBruta =
        p.commission != null
          ? Number(p.commission)
          : Math.round(
              (((p.valor_liquido || p.premium_amount || 0) * (p.commission_percent || 0)) / 100) *
                100,
            ) / 100
      const iss = Number(p.iss || 0)
      const previsto = Math.max(0, Math.round((commBruta - iss) * 100) / 100)
      const rec = receivedNetByPolicy.get(p.id) ?? (p.comissao_recebida ? previsto : 0)
      const saldo = Math.max(0, Math.round((previsto - rec) * 100) / 100)
      if (saldo > 0.009) {
        saldoSemPrevisao = Math.round((saldoSemPrevisao + saldo) * 100) / 100
      }
    })

    const countSemPrevisao = itensSemPrevisaoReais.filter((p) => {
      const commBruta =
        p.commission != null
          ? Number(p.commission)
          : Math.round(
              (((p.valor_liquido || p.premium_amount || 0) * (p.commission_percent || 0)) / 100) *
                100,
            ) / 100
      const iss = Number(p.iss || 0)
      const previsto = Math.max(0, Math.round((commBruta - iss) * 100) / 100)
      const rec = receivedNetByPolicy.get(p.id) ?? (p.comissao_recebida ? previsto : 0)
      const saldo = Math.max(0, Math.round((previsto - rec) * 100) / 100)
      return saldo > 0.009
    }).length

    return {
      premioLiquidoVendido,
      premioBrutoVendido,
      comissaoBrutaPrevista,
      issDeducoesPrevistas,
      comissaoLiquidaPrevista,
      expectedCommissions,
      receivedCommissions,
      systemReceivedCommissions,
      legacyReceivedCommissions,
      saldoParcialRecebido,
      comissoesNaoRecebidas,
      saldoTotalAReceber,
      pendingCommissions,
      hasPartialReceipts,
      paidRepasses,
      pendingRepasses,
      paidCosts,
      pendingCosts,
      expectedProfit,
      expectedRepasses,
      totalCustos,
      realProfit,
      partnerPols,
      pendingPoliciesList,
      periodStartPolicies,
      recsInPeriod,
      seguradorasBreakdown,
      totalSeguradorasSaldo,
      sortedCompCards,
      projecaoItemsList,
      saldoSemPrevisao,
      countSemPrevisao,
    }
  }, [
    matchingPolicies,
    custosFixos,
    period,
    recebimentos,
    receivedGrossByPolicy,
    seguradoras,
    allComissoesPrevistasList,
    allPolicies,
    isPolicyCommissionSettled,
  ])

  const totalCommPages = Math.ceil(tablePolicies.length / ITEMS_PER_PAGE) || 1
  const paginatedCommPolicies = useMemo(() => {
    const start = (commPage - 1) * ITEMS_PER_PAGE
    return tablePolicies.slice(start, start + ITEMS_PER_PAGE)
  }, [tablePolicies, commPage])

  const totalRepassePages = Math.ceil((metrics?.partnerPols?.length || 0) / ITEMS_PER_PAGE) || 1
  const paginatedPartnerPols = useMemo(() => {
    const partnerPols = metrics?.partnerPols || []
    const start = (repassePage - 1) * ITEMS_PER_PAGE
    return partnerPols.slice(start, start + ITEMS_PER_PAGE)
  }, [metrics?.partnerPols, repassePage])

  const handleOpenRegistrarRecebimento = (
    policy: Policy,
    competenciaPreenchida?: string,
    prevId?: string,
    valorPrevisto?: number,
    endorsementId?: string,
  ) => {
    setRecebimentoPolicy(policy)
    setRecebimentoInitialComp(competenciaPreenchida || undefined)
    setRecebimentoInitialPrevId(prevId)
    setRecebimentoInitialValor(valorPrevisto)
    setRecebimentoInitialEndorsementId(endorsementId)
  }

  const handleConfirmarContaFechada = async (conta: ContaAReceberFechada) => {
    const key = `${conta.policyId}-${conta.comissaoPrevistaId ?? 'avulsa'}`
    setConfirmingContaId(key)
    try {
      const policy = allPolicies.find((p) => p.id === conta.policyId)
      if (!policy) {
        toast({ title: 'Apólice não encontrada', variant: 'destructive' })
        return
      }
      // Mesmo fluxo de baixa já existente ("Confirmar recebimento" → comissao_recebimentos),
      // pré-preenchido com competência fechada, previsão e saldo pendente.
      handleOpenRegistrarRecebimento(
        policy,
        conta.competencia,
        conta.comissaoPrevistaId,
        conta.valor,
      )
    } finally {
      setConfirmingContaId(null)
    }
  }

  const handleConfirmDeleteRecebimento = async () => {
    if (!deletingRecebimento || deleteLoading) return
    const recId = deletingRecebimento.id
    const targetPolicyId = deletingRecebimento.policy
    setDeleteLoading(true)
    setIsDeleteRecebimentoOpen(false)
    try {
      await deleteComissaoRecebimento(recId, targetPolicyId)
      toast({
        title: 'Recebimento excluído com sucesso!',
        description: 'Os valores financeiros e o status foram recalculados.',
      })
      setTimeout(() => {
        loadData()
      }, 50)
    } catch (err: any) {
      toast({
        title: 'Erro ao excluir recebimento',
        description: err.message,
        variant: 'destructive',
      })
    } finally {
      setDeleteLoading(false)
    }
  }

  const handleQuickPayRepasse = async (policyId: string) => {
    if (saving || quickPayLoading) return
    const policy = allPolicies.find((p) => p.id === policyId)
    if (!policy) {
      toast({ title: 'Apólice não encontrada', variant: 'destructive' })
      return
    }

    const partnerId = policy.parceiro || policy.expand?.parceiro?.id
    if (!partnerId) {
      // Se não tiver parceiro vinculado, faz a baixa simples padrão
      setSaving(true)
      try {
        await updatePolicyFinancial(policyId, {
          pago_parceiro: true,
          data_pagamento_parceiro: todayLocalDate(),
        })
        toast({ title: 'Repasse marcado como pago!' })
        loadData()
      } catch (err: any) {
        toast({ title: 'Erro', description: err.message, variant: 'destructive' })
      } finally {
        setSaving(false)
      }
      return
    }

    // Buscar débitos/adiantamentos pendentes do parceiro
    setQuickPayLoading(true)
    try {
      const debitosPendentes = await getParceiroDebitosPendentes(partnerId)
      if (debitosPendentes && debitosPendentes.length > 0) {
        // Exibe modal informativo com a lista de débitos e cálculo antes de confirmar
        setQuickPayPolicy(policy)
        setQuickPayDebitos(debitosPendentes)
        setIsQuickPayModalOpen(true)
      } else {
        // Parceiro sem débitos: baixa direta
        setSaving(true)
        try {
          await updatePolicyFinancial(policyId, {
            pago_parceiro: true,
            data_pagamento_parceiro: todayLocalDate(),
          })
          toast({ title: 'Repasse marcado como pago!' })
          loadData()
        } catch (err: any) {
          toast({ title: 'Erro', description: err.message, variant: 'destructive' })
        } finally {
          setSaving(false)
        }
      }
    } catch (err: any) {
      toast({
        title: 'Erro ao verificar débitos do parceiro',
        description: err.message,
        variant: 'destructive',
      })
    } finally {
      setQuickPayLoading(false)
    }
  }

  const handleConfirmQuickPayComDebitos = async () => {
    if (!quickPayPolicy || quickPayLoading) return
    const partnerId = quickPayPolicy.parceiro || quickPayPolicy.expand?.parceiro?.id
    if (!partnerId) return

    setQuickPayLoading(true)
    try {
      // Utiliza o mesmo fechamento transacional do parceiro (mesma rotina do Relatório do Parceiro)
      // vinculando os débitos de forma atômica e rastreável ao pagamento
      const debitosToClose = quickPayDebitos.map((d) => ({
        id: d.id,
        descricao: d.descricao,
        valor: d.valor,
        data: d.data,
      }))

      const res = await executarFechamentoParceiro({
        parceiro_id: partnerId,
        data_pagamento: todayLocalDate(),
        observacoes: 'Baixa rápida via Financeiro com compensação de débitos/adiantamentos.',
        debitos: debitosToClose,
        taxa_pix_manual: null, // cálculo automático sobre a base líquida
        policy_ids: [quickPayPolicy.id],
      })

      if (!res.success) {
        throw new Error(res.error || 'Falha no fechamento do repasse.')
      }

      toast({
        title: 'Repasse baixado com compensação de débitos!',
        description: `Líquido a pagar: R$ ${fmtMoney(res.valor_liquido)}. Débitos abatidos: R$ ${fmtMoney(res.total_debitos_abatidos)}.`,
      })

      setIsQuickPayModalOpen(false)
      setQuickPayPolicy(null)
      setQuickPayDebitos([])
      loadData()
    } catch (err: any) {
      toast({
        title: 'Erro ao processar baixa com débitos',
        description: err.message,
        variant: 'destructive',
      })
    } finally {
      setQuickPayLoading(false)
    }
  }

  const handleSave = async (data: FinancialEditData) => {
    if (!editPolicy) return
    setSaving(true)
    try {
      await updatePolicyFinancial(editPolicy.id, data)
      toast({ title: 'Atualizado com sucesso!' })
      setEditPolicy(null)
      loadData()
    } catch (err: any) {
      toast({ title: 'Erro ao salvar', description: err.message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  if (loading)
    return <div className="text-slate-500 py-8 text-center">Carregando informações...</div>

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          {activeTab === 'visao-geral' ? (
            <BackButton
              fallbackPath="/dashboard"
              fallbackLabel="Dashboard"
              onlyIfHasOrigin
              className="mb-1"
            />
          ) : (
            <BackButton
              fallbackPath="/financeiro?aba=visao-geral"
              fallbackLabel="Visão Geral do Financeiro"
              onClick={() => handleMudarAba('visao-geral')}
              className="mb-1"
            />
          )}
          <h1 className="text-2xl font-bold text-slate-900">Controle Financeiro</h1>
          <p className="text-slate-500 text-sm">
            Gestão de comissões, repasses e performance financeira.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={() => {
              if (tablePolicies.length > 0) {
                handleOpenRegistrarRecebimento(tablePolicies[0])
              } else if (allPolicies.length > 0) {
                handleOpenRegistrarRecebimento(allPolicies[0])
              } else {
                toast({
                  title: 'Nenhuma apólice disponível',
                  description: 'Cadastre uma apólice para registrar recebimento.',
                })
              }
            }}
            className="bg-blue-600 hover:bg-blue-700 text-white text-xs h-9 shadow-xs"
          >
            <Plus className="h-4 w-4 mr-1.5" />
            Nova Baixa
          </Button>
          <Button
            onClick={() => setIsImportarExtratoOpen(true)}
            className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-9 shadow-xs"
          >
            <FileSpreadsheet className="h-4 w-4 mr-1.5" />
            Importar Extrato
          </Button>
          <PortfolioExportButton policies={tablePolicies} />
        </div>
      </div>

      {/* BARRA DE NAVEGAÇÃO EM ABAS */}
      <FinanceiroTabs
        activeTab={activeTab}
        onChange={handleMudarAba}
        badges={{
          aReceber: (metrics.pendingPoliciesList?.length || 0) + (contasFechadas?.length || 0),
          repasses: metrics.partnerPols?.filter((p) => !p.pago_parceiro).length || 0,
        }}
      />

      {/* ABA 1: VISÃO GERAL */}
      <AbaContainer active={activeTab === 'visao-geral'}>
        <div className="space-y-6">
          {/* Seletor de Período da Visão Geral */}
          <FinancialPeriodSelector
            filters={filters}
            onFilterChange={setFilters}
            period={period}
            titulo="Período da Visão Geral"
            subtitulo="Filtre os cards de resumo, produção, recebimentos e projeções pelo período de competência"
          />

          <VisaoGeralSimplificada
            periodLabel={period.label}
            premioBruto={metrics.premioBrutoVendido}
            premioLiquido={metrics.premioLiquidoVendido}
            comissaoBruta={metrics.comissaoBrutaPrevista}
            comissaoLiquida={metrics.comissaoLiquidaPrevista}
            recebidoNoMes={metrics.receivedCommissions}
            recebidoSistema={metrics.systemReceivedCommissions}
            recebidoLegado={metrics.legacyReceivedCommissions}
            competencias={metrics.sortedCompCards}
            saldoSemPrevisao={metrics.saldoSemPrevisao}
            countSemPrevisao={metrics.countSemPrevisao}
            onDetalheProducao={(tipo) => setProducaoModalType(tipo)}
            onDetalheRecebido={() => setRecebimentoModalType('recebida')}
            onIrParaAReceber={handleIrParaAReceberPorCompetencia}
          />

          {/* 5 BLOCOS OPERACIONAIS COM CARDS DETALHADOS */}
          <FinancialSummaryCards
            // BLOCO 1: PRODUÇÃO E COMISSÕES
            premioLiquidoVendido={metrics.premioLiquidoVendido}
            premioBrutoVendido={metrics.premioBrutoVendido}
            comissaoBrutaPrevista={metrics.comissaoBrutaPrevista}
            issDeducoesPrevistas={metrics.issDeducoesPrevistas}
            comissaoLiquidaPrevista={metrics.comissaoLiquidaPrevista}
            onPremioLiquidoClick={() => setProducaoModalType('premio_liquido')}
            onComissaoBrutaClick={() => setProducaoModalType('comissao_bruta')}
            onIssDeducoesClick={() => setProducaoModalType('iss_deducoes')}
            onPremioBrutoClick={() => setProducaoModalType('premio_bruto')}
            onComissaoLiquidaClick={() => setProducaoModalType('comissao_liquida')}
            // BLOCO 2: RECEBIMENTO DE COMISSÕES
            receivedCommissions={metrics.receivedCommissions}
            systemReceivedCommissions={metrics.systemReceivedCommissions}
            legacyReceivedCommissions={metrics.legacyReceivedCommissions}
            saldoParcialRecebido={metrics.saldoParcialRecebido}
            comissoesNaoRecebidas={metrics.comissoesNaoRecebidas}
            saldoTotalAReceber={metrics.saldoTotalAReceber}
            onComissaoRecebidaClick={() => setRecebimentoModalType('recebida')}
            onSaldoParcialClick={() => setRecebimentoModalType('parcial')}
            onComissoesNaoRecebidasClick={() => setRecebimentoModalType('nao_recebida')}
            onSaldoTotalClick={() => setRecebimentoModalType('saldo_total')}
            // BLOCO 3: PROJEÇÃO DE RECEBIMENTOS
            projecoesCompetencias={metrics.sortedCompCards}
            onCompetenciaClick={(compRaw) => setSelectedProjecaoComp(compRaw)}
            saldoSemPrevisao={metrics.saldoSemPrevisao}
            countSemPrevisao={metrics.countSemPrevisao}
            onSemPrevisaoClick={() => setRecebimentoModalType('sem_previsao')}
            onExpectedProfitClick={() => setIsResultadoProjetadoOpen(true)}
            onTotalPendentesClick={() => setRecebimentoModalType('total_acumulado')}
            // RESULTADO PROJETADO (renomeado de Lucro Previsto, isolado na projeção)
            expectedProfit={metrics.expectedProfit}
            // BLOCO 4: RESULTADO REAL DO PERÍODO
            realProfit={metrics.realProfit}
            paidRepasses={metrics.paidRepasses}
            paidCosts={metrics.paidCosts}
            onRealProfitClick={() => setIsLucroRealModalOpen(true)}
            onPaidRepassesClick={() => {
              // Navega para a tela /relatorio-comissoes com filtro Pago e período atual
              navigate(
                `/relatorio-comissoes?status=pago&year=${filters.year}&month=${filters.month}`,
              )
            }}
            onPaidCostsClick={() => {
              // Navega para a tela /custos-fixos com filtro Pago e período atual
              navigate(`/custos-fixos?status=pago&year=${filters.year}&month=${filters.month}`)
            }}
            // BLOCO 5: OBRIGAÇÕES EM ABERTO
            pendingRepasses={metrics.pendingRepasses}
            pendingCosts={metrics.pendingCosts}
            onPendingRepassesClick={() => {
              // Navega para a tela /relatorio-comissoes com filtro Pendente
              navigate(
                `/relatorio-comissoes?status=pendente&year=${filters.year}&month=${filters.month}`,
              )
            }}
            onPendingCostsClick={() => {
              // Navega para a tela /custos-fixos com filtro Pendente
              navigate(`/custos-fixos?status=pendente&year=${filters.year}&month=${filters.month}`)
            }}
            periodLabel={period.label}
          />

          <DevTrackingPanel
            policies={allPolicies}
            period={period}
            totalReceitas={metrics.receivedCommissions}
          />
        </div>
      </AbaContainer>

      {/* ABA 2: A RECEBER */}
      <AbaContainer active={activeTab === 'a-receber'}>
        <div className="space-y-6">
          {/* CONTAS A RECEBER DE COMPETÊNCIAS FECHADAS (conciliação mensal) */}
          <ContasAReceberFechadasCard
            contas={contasFechadas}
            confirmingId={confirmingContaId}
            onConfirmar={handleConfirmarContaFechada}
            minimizado={contasFechadasMinimizada}
            onToggleMinimizado={setContasFechadasMinimizada}
          />

          {/* BARRA DE FILTROS: PRINCIPAIS EM DESTAQUE E MENOS USADOS EM 'MAIS FILTROS' */}
          <div className="space-y-2 bg-slate-50/70 p-3 rounded-lg border">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              {/* Filtros Principais: Período (Ano/Mês), Seguradora e Status */}
              <div className="flex flex-wrap items-center gap-2">
                <div>
                  <Select
                    value={filters.year || 'ALL'}
                    onValueChange={(v) => setFilters((prev) => ({ ...prev, year: v }))}
                  >
                    <SelectTrigger className="w-[105px] h-9 text-xs bg-white">
                      <SelectValue placeholder="Ano" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos os anos</SelectItem>
                      {gerarAnosSeletoresStr().map((y) => (
                        <SelectItem key={y} value={y}>
                          {y}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Select
                    value={filters.month || 'ALL'}
                    onValueChange={(v) => setFilters((prev) => ({ ...prev, month: v }))}
                  >
                    <SelectTrigger className="w-[130px] h-9 text-xs bg-white">
                      <SelectValue placeholder="Mês" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos os meses</SelectItem>
                      <SelectItem value="1">Janeiro</SelectItem>
                      <SelectItem value="2">Fevereiro</SelectItem>
                      <SelectItem value="3">Março</SelectItem>
                      <SelectItem value="4">Abril</SelectItem>
                      <SelectItem value="5">Maio</SelectItem>
                      <SelectItem value="6">Junho</SelectItem>
                      <SelectItem value="7">Julho</SelectItem>
                      <SelectItem value="8">Agosto</SelectItem>
                      <SelectItem value="9">Setembro</SelectItem>
                      <SelectItem value="10">Outubro</SelectItem>
                      <SelectItem value="11">Novembro</SelectItem>
                      <SelectItem value="12">Dezembro</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Select
                    value={filters.seguradoraId || 'ALL'}
                    onValueChange={(v) =>
                      setFilters((prev) => ({ ...prev, seguradoraId: v === 'ALL' ? undefined : v }))
                    }
                  >
                    <SelectTrigger className="w-[170px] h-9 text-xs bg-white">
                      <SelectValue placeholder="Seguradora" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todas Seguradoras</SelectItem>
                      {seguradoras.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-[150px] h-9 text-xs bg-white">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos os Status</SelectItem>
                      <SelectItem value="Ativa">Ativa</SelectItem>
                      <SelectItem value="Renovação Pendente">Renovação Pendente</SelectItem>
                      <SelectItem value="Vencida">Vencida</SelectItem>
                      <SelectItem value="Expirada">Expirada</SelectItem>
                      <SelectItem value="Cancelada">Cancelada</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  placeholder="Buscar por Proposta / Cliente"
                  value={policySearchFilter}
                  onChange={(e) => setPolicySearchFilter(e.target.value)}
                  className="w-[190px] text-xs h-9 bg-white"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowMoreFilters((prev) => !prev)}
                  className={`h-9 text-xs gap-1.5 ${
                    showMoreFilters ||
                    filters.partnerId ||
                    filters.tipoSeguro ||
                    commFilter !== 'ALL' ||
                    filters.dateFrom ||
                    filters.dateTo ||
                    cpfCnpjFilter
                      ? 'border-blue-500 text-blue-700 bg-blue-50/50'
                      : 'bg-white'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Mais filtros</span>
                  {showMoreFilters ? (
                    <ChevronDown className="h-3.5 w-3.5 rotate-180 transition-transform" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 transition-transform" />
                  )}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 text-xs text-slate-500 hover:text-slate-800"
                  onClick={() => {
                    setFilters({
                      year: String(new Date().getFullYear()),
                      month: String(new Date().getMonth() + 1),
                    })
                    setStatusFilter('ALL')
                    setCommFilter('ALL')
                    setCpfCnpjFilter('')
                    setPolicySearchFilter('')
                  }}
                >
                  Limpar
                </Button>
              </div>
            </div>

            {/* Filtros Secundários recolhidos em "Mais filtros" */}
            {showMoreFilters && (
              <div className="pt-2.5 mt-2 border-t border-slate-200 flex flex-wrap items-center gap-2.5 text-xs">
                <div>
                  <Select value={commFilter} onValueChange={setCommFilter}>
                    <SelectTrigger className="w-[160px] h-8 text-xs bg-white">
                      <SelectValue placeholder="Comissão" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todas as Comissões</SelectItem>
                      <SelectItem value="received">Recebidas</SelectItem>
                      <SelectItem value="pending">Pendentes</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Select
                    value={filters.partnerId || 'ALL'}
                    onValueChange={(v) =>
                      setFilters((prev) => ({ ...prev, partnerId: v === 'ALL' ? undefined : v }))
                    }
                  >
                    <SelectTrigger className="w-[160px] h-8 text-xs bg-white">
                      <SelectValue placeholder="Parceiro" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos os Parceiros</SelectItem>
                      {parceiros.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Input
                    placeholder="Filtrar por CPF/CNPJ"
                    value={cpfCnpjFilter}
                    onChange={(e) => setCpfCnpjFilter(e.target.value)}
                    className="w-[160px] text-xs h-8 bg-white"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">De:</span>
                  <Input
                    type="date"
                    value={filters.dateFrom || ''}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, dateFrom: e.target.value || undefined }))
                    }
                    className="w-[130px] text-xs h-8 bg-white"
                  />
                  <span className="text-[11px] text-slate-500">Até:</span>
                  <Input
                    type="date"
                    value={filters.dateTo || ''}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, dateTo: e.target.value || undefined }))
                    }
                    className="w-[130px] text-xs h-8 bg-white"
                  />
                </div>
              </div>
            )}
          </div>

          {/* ETAPA 2B — ITEM 7: GESTÃO E VISÃO GERAL DE COMISSÕES */}
          <Card className="shadow-sm overflow-hidden border">
            <CardHeader className="bg-slate-50/70 border-b pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-bold text-slate-900">
                    Gestão e Visão Geral de Comissões
                  </CardTitle>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Acompanhamento consolidado por contrato ou detalhado por competência/parcela
                    prevista
                  </p>
                </div>
                <div className="flex items-center gap-1.5 bg-slate-200/80 p-1 rounded-lg text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setCommViewTab('apolices')}
                    className={`px-3 py-1 rounded-md transition-colors ${
                      commViewTab === 'apolices'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Por Apólice
                  </button>
                  <button
                    type="button"
                    onClick={() => setCommViewTab('competencias')}
                    className={`px-3 py-1 rounded-md transition-colors ${
                      commViewTab === 'competencias'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Por Competência (Previsões)
                  </button>
                </div>
              </div>
            </CardHeader>

            {commViewTab === 'competencias' ? (
              <div>
                {/* Filtros server-side para competências */}
                <div className="p-3 bg-slate-50/50 border-b flex flex-wrap items-center gap-2">
                  <Select
                    value={prevStatusFilter}
                    onValueChange={(val) => {
                      setPrevStatusFilter(val)
                      setPrevPage(1)
                    }}
                  >
                    <SelectTrigger className="w-[150px] bg-white h-8 text-xs">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos os Status</SelectItem>
                      <SelectItem value="Pendente">Pendentes</SelectItem>
                      <SelectItem value="Parcial">Parciais</SelectItem>
                      <SelectItem value="Recebida">Recebidas</SelectItem>
                      <SelectItem value="Cancelada">Canceladas</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select
                    value={prevSeguradoraFilter}
                    onValueChange={(val) => {
                      setPrevSeguradoraFilter(val)
                      setPrevPage(1)
                    }}
                  >
                    <SelectTrigger className="w-[180px] bg-white h-8 text-xs">
                      <SelectValue placeholder="Seguradora" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todas as Seguradoras</SelectItem>
                      {seguradoras.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select
                    value={prevProdutoFilter}
                    onValueChange={(val) => {
                      setPrevProdutoFilter(val)
                      setPrevPage(1)
                    }}
                  >
                    <SelectTrigger className="w-[180px] bg-white h-8 text-xs">
                      <SelectValue placeholder="Produto" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos os Produtos</SelectItem>
                      {produtos.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs px-2.5"
                    onClick={() => {
                      setPrevStatusFilter('ALL')
                      setPrevSeguradoraFilter('ALL')
                      setPrevProdutoFilter('ALL')
                      setPrevPage(1)
                    }}
                  >
                    Limpar
                  </Button>
                </div>

                {/* Tabela de Previsões por Competência (ITEM 7) */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-slate-100 text-slate-600 font-semibold border-b">
                      <tr>
                        <th className="p-3">Origem</th>
                        <th className="p-3">Cliente</th>
                        <th className="p-3">Seguradora</th>
                        <th className="p-3">Produto</th>
                        <th className="p-3">Competência</th>
                        <th className="p-3 text-right">Previsto (Bruto)</th>
                        <th className="p-3 text-right">Recebido</th>
                        <th className="p-3 text-right">Saldo</th>
                        <th className="p-3 text-center">Situação</th>
                        <th className="p-3 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {prevLoading ? (
                        <tr>
                          <td colSpan={10} className="text-center p-8 text-slate-500">
                            Carregando previsões...
                          </td>
                        </tr>
                      ) : prevPaginatedData.items.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="text-center p-8 text-slate-500">
                            Nenhuma comissão prevista encontrada para os filtros selecionados.
                          </td>
                        </tr>
                      ) : (
                        prevPaginatedData.items.map((prev) => {
                          // Usar o resultado da reconciliação unificada ou calcular diretamente
                          const recsDesta = recebimentos.filter((r) => {
                            if (r.comissao_prevista === prev.id) return true
                            if (r.policy === prev.policy) {
                              const cRec =
                                r.competencia?.trim() ||
                                inferirCompetenciaRecebimento(r.data_recebimento)
                              const cPrev = prev.competencia?.trim()
                              return Boolean(cRec && cPrev && cRec === cPrev)
                            }
                            return false
                          })
                          const recBrutoDesta =
                            Math.round(
                              recsDesta.reduce((acc, r) => acc + (Number(r.valor_bruto) || 0), 0) *
                                100,
                            ) / 100
                          const vPrev = Number(prev.valor_previsto) || 0
                          const saldoDesta = Math.max(
                            0,
                            Math.round((vPrev - recBrutoDesta) * 100) / 100,
                          )
                          const targetPolicy =
                            (prev as any).expand?.policy ||
                            allPolicies.find((p) => p.id === prev.policy)
                          const segDaPrevisao =
                            (prev as any).expand?.policy?.expand?.seguradora ||
                            targetPolicy?.expand?.seguradora ||
                            seguradoras.find(
                              (s) =>
                                s.id === targetPolicy?.seguradora ||
                                s.nome === targetPolicy?.insurance_company,
                            )
                          const temImpostoNaSegDesta = getSeguradoraImpostoPct(segDaPrevisao) > 0
                          const vPrevBrutoDesta = brutoExibidoDaPrevisao(vPrev, targetPolicy)
                          const vPrevLiquido = aplicarImpostoSeguradora(vPrev, segDaPrevisao)
                          const saldoBrutoDesta = Math.max(
                            0,
                            Math.round((vPrevBrutoDesta - recBrutoDesta) * 100) / 100,
                          )
                          const saldoLiquidoDesta = aplicarImpostoSeguradora(
                            saldoBrutoDesta,
                            segDaPrevisao,
                          )

                          const clientName =
                            (prev as any).expand?.policy?.expand?.client?.name ||
                            targetPolicy?.expand?.client?.name ||
                            '-'
                          const segNome =
                            (prev as any).expand?.policy?.expand?.seguradora?.nome ||
                            targetPolicy?.expand?.seguradora?.nome ||
                            targetPolicy?.insurance_company ||
                            '-'
                          const prodNome =
                            (prev as any).expand?.policy?.expand?.produto?.nome ||
                            targetPolicy?.expand?.produto?.nome ||
                            targetPolicy?.tipo_de_seguro ||
                            '-'

                          return (
                            <tr key={prev.id} className="hover:bg-slate-50/80">
                              <td className="p-3">
                                {prev.endorsement ? (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] bg-blue-50 text-blue-700 border-blue-200"
                                  >
                                    Endosso
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] bg-slate-50 text-slate-700 border-slate-200"
                                  >
                                    Apólice
                                  </Badge>
                                )}
                              </td>
                              <td className="p-3 font-semibold text-slate-900">{clientName}</td>
                              <td className="p-3">{segNome}</td>
                              <td className="p-3">{prodNome}</td>
                              <td className="p-3 font-bold text-slate-800">
                                {prev.competencia || `Parc. ${prev.parcela_numero}`}
                              </td>
                              <td className="p-3 text-right whitespace-nowrap">
                                <span className="font-bold text-slate-900 block">
                                  R$ {fmtMoney(vPrevBrutoDesta)}
                                </span>
                                {temImpostoNaSegDesta && vPrevLiquido > 0 && (
                                  <span
                                    className="text-[11px] text-blue-600 block"
                                    title="Comissão prevista líquida (imposto da seguradora)"
                                  >
                                    Líq: R$ {fmtMoney(vPrevLiquido)}
                                  </span>
                                )}
                              </td>
                              <td className="p-3 text-right font-semibold text-emerald-700">
                                R$ {fmtMoney(recBrutoDesta)}
                              </td>
                              <td className="p-3 text-right whitespace-nowrap">
                                <span className="font-bold text-amber-700 block">
                                  R$ {fmtMoney(saldoBrutoDesta)}
                                </span>
                                {temImpostoNaSegDesta && saldoLiquidoDesta > 0 && (
                                  <span
                                    className="text-[11px] text-blue-600 block"
                                    title="Saldo líquido (imposto da seguradora)"
                                  >
                                    Líq: R$ {fmtMoney(saldoLiquidoDesta)}
                                  </span>
                                )}
                              </td>
                              <td className="p-3 text-center">
                                <Badge
                                  className={
                                    prev.status === 'Recebida' || saldoDesta === 0
                                      ? 'bg-emerald-600 text-white'
                                      : prev.status === 'Parcial' || recBrutoDesta > 0
                                        ? 'bg-blue-600 text-white'
                                        : prev.status === 'Cancelada'
                                          ? 'bg-red-500 text-white'
                                          : 'bg-amber-500 text-white'
                                  }
                                >
                                  {saldoDesta === 0 && vPrev > 0
                                    ? 'Recebida'
                                    : recBrutoDesta > 0
                                      ? 'Parcial'
                                      : prev.status || 'Pendente'}
                                </Badge>
                              </td>
                              <td className="p-3 text-right">
                                {targetPolicy && (
                                  <Button
                                    size="sm"
                                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-7 px-2 shadow-xs"
                                    onClick={() =>
                                      handleOpenRegistrarRecebimento(
                                        targetPolicy,
                                        prev.competencia,
                                        prev.id,
                                        saldoDesta > 0 ? saldoDesta : Number(prev.valor_previsto),
                                        prev.endorsement,
                                      )
                                    }
                                  >
                                    <ArrowDownCircle className="w-3.5 h-3.5 mr-1" />
                                    Receber
                                  </Button>
                                )}
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Paginação server-side das previsões */}
                <div className="p-3 border-t flex flex-col sm:flex-row items-center justify-between gap-2 bg-slate-50 text-xs text-slate-600">
                  <span>
                    Página {prevPaginatedData.page} de {prevPaginatedData.totalPages} (
                    {prevPaginatedData.totalItems} previsões no total)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs"
                      disabled={prevPage <= 1 || prevLoading}
                      onClick={() => setPrevPage((p) => Math.max(1, p - 1))}
                    >
                      Anterior
                    </Button>
                    <span className="font-semibold px-1">
                      {prevPage} / {prevPaginatedData.totalPages || 1}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs"
                      disabled={prevPage >= prevPaginatedData.totalPages || prevLoading}
                      onClick={() =>
                        setPrevPage((p) => Math.min(prevPaginatedData.totalPages, p + 1))
                      }
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm text-slate-700">
                    <thead className="bg-slate-100 text-slate-600 font-semibold border-b text-xs">
                      <tr>
                        <th className="p-3 w-8"></th>
                        <th className="p-3">Apólice / Cliente</th>
                        <th className="p-3">Seguradora</th>
                        <th className="p-3 text-right">Valor Líquido Seguro</th>
                        <th className="p-3 text-right">Comissão (%)</th>
                        <th className="p-3 text-right">Comissão Prevista (Bruto)</th>
                        <th className="p-3 text-right">Já Recebido</th>
                        <th className="p-3 text-right">Saldo a Receber</th>
                        <th className="p-3 text-center">Status</th>
                        <th className="p-3 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {tablePolicies.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="text-center p-6 text-slate-500">
                            Nenhuma apólice encontrada.
                          </td>
                        </tr>
                      ) : (
                        paginatedCommPolicies.map((p) => {
                          const hasActiveEndorsement = policiesWithActiveEndorsementInPeriod.has(
                            p.id,
                          )
                          const policyPrevisoes = allComissoesPrevistasList.filter(
                            (prev) => prev.policy === p.id && prev.status !== 'Cancelada',
                          )
                          const isExpanded = expandedPolicyIds.has(p.id)

                          // Fallback padrão se não houver previsões cadastradas
                          const fallbackPrevisto =
                            p.commission != null
                              ? Number(p.commission)
                              : Math.round(
                                  (((p.valor_liquido || p.premium_amount || 0) *
                                    (p.commission_percent || 0)) /
                                    100) *
                                    100,
                                ) / 100
                          const fallbackPrevistoLiquido = Math.max(
                            0,
                            Math.round((fallbackPrevisto - Number(p.iss || 0)) * 100) / 100,
                          )

                          // 1. Previsto consolidado da apólice (padrão bruto/líquido do diálogo):
                          // BRUTO = maior entre a soma das previsões gravadas e a comissão bruta da
                          // apólice (mesma base do diálogo Registrar Recebimento); LÍQUIDO derivado
                          // na hora com o imposto_percentual da seguradora (helper único).
                          let previsto = 0
                          let saldo = 0
                          const segDaApolice =
                            p.expand?.seguradora ||
                            seguradoras.find(
                              (s) => s.id === p.seguradora || s.nome === p.insurance_company,
                            )

                          if (policyPrevisoes.length > 0) {
                            for (const prev of policyPrevisoes) {
                              const vPrev = brutoExibidoDaPrevisao(
                                Number(prev.valor_previsto) || 0,
                                p,
                              )
                              previsto = Math.round((previsto + vPrev) * 100) / 100

                              // 2. Saldo: soma dos saldos reconciliados por previsão
                              const recRes = reconciliacaoMap.get(prev.id)
                              const s = recRes
                                ? recRes.saldo
                                : Math.max(
                                    0,
                                    Math.round(
                                      (vPrev - (recRes ? recRes.valorRecebidoBruto : 0)) * 100,
                                    ) / 100,
                                  )
                              saldo = Math.round((saldo + s) * 100) / 100
                            }
                            // Previsões de modelo "Por saldo/esgotamento" gravam a base LÍQUIDA
                            // (commission − iss); o bruto exibido nunca pode ficar abaixo disso.
                            const brutoDaApolice = Number(p.commission) || fallbackPrevisto
                            if (brutoDaApolice > previsto) previsto = brutoDaApolice
                          } else {
                            // Sem previsões cadastradas: mesma base bruta do diálogo
                            previsto = fallbackPrevisto
                          }
                          const previstoLiquido = brutoLiquidoPrevisto(previsto, segDaApolice)
                          // Mostrar a linha líquida só quando a seguradora tem imposto configurado
                          const temImpostoNaSeg = getSeguradoraImpostoPct(segDaApolice) > 0
                          // 3. Já Recebido: conta cada comissao_recebimento UMA única vez
                          const hasRawGross = receivedGrossByPolicy.has(p.id)
                          const rawRecBruto = receivedGrossByPolicy.get(p.id) || 0
                          const recBrutoTotal = hasRawGross
                            ? rawRecBruto
                            : p.comissao_recebida
                              ? previsto
                              : 0

                          const hasRawNet = receivedNetByPolicy.has(p.id)
                          const rawRecLiquido = receivedNetByPolicy.get(p.id) || 0
                          const recLiquidoTotal = hasRawNet
                            ? rawRecLiquido
                            : p.comissao_recebida
                              ? previstoLiquido.liquido
                              : 0

                          // Fallback do saldo para quando não há previsões cadastradas
                          if (policyPrevisoes.length === 0) {
                            saldo = Math.max(0, Math.round((previsto - recBrutoTotal) * 100) / 100)
                          }
                          // Saldo na MESMA base bruta do diálogo (previsto bruto − recebido bruto),
                          // com o líquido derivado pelo imposto da seguradora — fim da mistura de bases.
                          const saldoBrutoLiquidoLinha = saldoBrutoLiquido(
                            previsto,
                            recBrutoTotal,
                            segDaApolice,
                          )

                          // 4. Status:
                          const quitada =
                            saldo <= 0.009 &&
                            (recBrutoTotal > 0.009 || Boolean(p.comissao_recebida))
                          const parcial = !quitada && recBrutoTotal > 0.009
                          const totalBrutoEsperado = Math.max(
                            previsto + Number(p.iss || 0),
                            fallbackPrevisto,
                          )
                          const acima =
                            quitada && previsto > 0 && recBrutoTotal > totalBrutoEsperado + 0.01
                          const policyRecCount = recebimentos.filter(
                            (r) => r.policy === p.id,
                          ).length
                          const clientName = p.expand?.client?.name || 'Cliente não identificado'
                          const docNumber = p.numero_proposta || p.policy_number || '-'
                          const segNome = p.expand?.seguradora?.nome || p.insurance_company || '-'
                          const tipoSeguro = p.tipo_de_seguro || p.coverage_type || '-'

                          // Valor líquido cadastrado do seguro e taxa % cadastrada
                          const valorLiquidoSeguro =
                            p.valor_liquido != null && Number(p.valor_liquido) > 0
                              ? Number(p.valor_liquido)
                              : p.premium_amount != null && Number(p.premium_amount) > 0
                                ? Number(p.premium_amount)
                                : 0

                          const taxaCadastrada =
                            p.commission_percent != null && Number(p.commission_percent) > 0
                              ? Number(p.commission_percent)
                              : valorLiquidoSeguro > 0 && previsto > 0
                                ? Math.round(
                                    ((previsto + Number(p.iss || 0)) / valorLiquidoSeguro) *
                                      100 *
                                      100,
                                  ) / 100
                                : 0

                          return (
                            <React.Fragment key={p.id}>
                              {/* LINHA PRINCIPAL ESSENCIAL */}
                              <tr
                                className={`hover:bg-slate-50/80 transition-colors cursor-pointer ${
                                  isExpanded ? 'bg-slate-50/60' : ''
                                }`}
                                onClick={() => togglePolicyExpanded(p.id)}
                              >
                                <td className="p-3 text-center text-slate-400">
                                  <button
                                    type="button"
                                    className="p-1 hover:text-slate-800 rounded transition-colors"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      togglePolicyExpanded(p.id)
                                    }}
                                    title={isExpanded ? 'Recolher detalhes' : 'Expandir detalhes'}
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="w-4 h-4 text-blue-600" />
                                    ) : (
                                      <ChevronRight className="w-4 h-4" />
                                    )}
                                  </button>
                                </td>
                                <td className="p-3">
                                  <div className="flex flex-col">
                                    <span className="font-bold text-slate-900">{clientName}</span>
                                    <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-500">
                                      <span>Doc: {docNumber}</span>
                                      {p.policy_number &&
                                        p.numero_proposta &&
                                        p.policy_number !== p.numero_proposta && (
                                          <span className="text-[10px] text-slate-400">
                                            (Apólice: {p.policy_number})
                                          </span>
                                        )}
                                      {hasActiveEndorsement && (
                                        <Badge className="bg-blue-600 hover:bg-blue-600 text-white text-[10px] px-1 py-0 font-medium">
                                          Endosso
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="p-3 font-medium text-slate-800">{segNome}</td>
                                <td className="p-3 text-right font-medium text-slate-900 whitespace-nowrap">
                                  {valorLiquidoSeguro > 0
                                    ? `R$ ${fmtMoney(valorLiquidoSeguro)}`
                                    : '—'}
                                </td>
                                <td className="p-3 text-right font-medium text-slate-700 whitespace-nowrap">
                                  {taxaCadastrada > 0 ? `${fmtPercent(taxaCadastrada)}%` : '—'}
                                </td>
                                <td className="p-3 text-right whitespace-nowrap">
                                  <span className="font-bold text-slate-900 block">
                                    R$ {fmtMoney(previsto)}
                                  </span>
                                  {temImpostoNaSeg && previstoLiquido.liquido > 0 && (
                                    <span
                                      className="text-[11px] text-blue-600 block"
                                      title="Comissão prevista líquida (imposto da seguradora)"
                                    >
                                      Líq: R$ {fmtMoney(previstoLiquido.liquido)}
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-right">
                                  <span className="font-semibold text-emerald-700 block">
                                    R$ {fmtMoney(recBrutoTotal)}
                                  </span>
                                  {recLiquidoTotal > 0 && (
                                    <span
                                      className="text-[11px] text-blue-600 block"
                                      title="Receita líquida creditada"
                                    >
                                      Líq: R$ {fmtMoney(recLiquidoTotal)}
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-right whitespace-nowrap">
                                  <span className="font-bold text-amber-700 block">
                                    R$ {fmtMoney(saldoBrutoLiquidoLinha.bruto)}
                                  </span>
                                  {temImpostoNaSeg && saldoBrutoLiquidoLinha.liquido > 0 && (
                                    <span
                                      className="text-[11px] text-blue-600 block"
                                      title="Saldo a receber líquido (imposto da seguradora)"
                                    >
                                      Líq: R$ {fmtMoney(saldoBrutoLiquidoLinha.liquido)}
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-center">
                                  {quitada ? (
                                    <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white font-medium">
                                      {acima ? 'Recebida (Acima)' : 'Recebida'}
                                    </Badge>
                                  ) : parcial ? (
                                    <Badge className="bg-blue-600 hover:bg-blue-600 text-white font-medium">
                                      Parcial
                                    </Badge>
                                  ) : (
                                    <Badge className="bg-amber-500 hover:bg-amber-500 text-white font-medium">
                                      Pendente
                                    </Badge>
                                  )}
                                </td>
                                <td className="p-3 text-right" onClick={(e) => e.stopPropagation()}>
                                  <div className="flex items-center justify-end gap-1">
                                    {can('policies', 'update') && (
                                      <Button
                                        size="sm"
                                        className={
                                          quitada
                                            ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border text-xs h-8 px-2'
                                            : 'bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-8 px-2 shadow-xs'
                                        }
                                        title="Registrar recebimento de comissão"
                                        onClick={() => {
                                          // Se houver previsão de endosso pendente no período, priorizar preenchimento
                                          if (hasActiveEndorsement) {
                                            const activeEndorsementPrev =
                                              allComissoesPrevistasList.find((prev) => {
                                                if (
                                                  prev.policy !== p.id ||
                                                  !prev.endorsement ||
                                                  prev.status === 'Cancelada'
                                                )
                                                  return false
                                                if (
                                                  !isCompetenciaInPeriod(
                                                    period,
                                                    prev.competencia,
                                                    prev.data_prevista,
                                                  )
                                                )
                                                  return false
                                                const recRes = reconciliacaoMap.get(prev.id)
                                                const s = recRes
                                                  ? recRes.saldo
                                                  : Number(prev.valor_previsto) || 0
                                                return s > 0.009
                                              })
                                            if (activeEndorsementPrev) {
                                              const recRes = reconciliacaoMap.get(
                                                activeEndorsementPrev.id,
                                              )
                                              const s = recRes
                                                ? recRes.saldo
                                                : Number(activeEndorsementPrev.valor_previsto) || 0
                                              handleOpenRegistrarRecebimento(
                                                p,
                                                activeEndorsementPrev.competencia,
                                                activeEndorsementPrev.id,
                                                s,
                                                activeEndorsementPrev.endorsement,
                                              )
                                              return
                                            }
                                          }
                                          handleOpenRegistrarRecebimento(p)
                                        }}
                                      >
                                        <ArrowDownCircle className="w-3.5 h-3.5 mr-1" />
                                        Registrar
                                      </Button>
                                    )}
                                    {policyRecCount > 0 && (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="text-slate-600 hover:text-slate-900 h-8 px-2"
                                        title={`Ver/Editar histórico de recebimentos (${policyRecCount})`}
                                        onClick={() => setHistoryPolicy(p)}
                                      >
                                        <History className="w-3.5 h-3.5 mr-1" />
                                        <span className="text-xs">{policyRecCount}</span>
                                      </Button>
                                    )}
                                    {can('policies', 'update') && (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        title="Editar Repasse Parceiro"
                                        onClick={() => setEditPolicy(p)}
                                      >
                                        <Edit2 className="w-3.5 h-3.5" />
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              </tr>

                              {/* LINHA EXPANSÍVEL: DETALHAMENTO COMPLETO (PARCELAS, IMPOSTOS, DATAS, PRÊMIO, REPASSE) */}
                              {isExpanded && (
                                <tr className="bg-slate-50/90 border-b border-slate-200">
                                  <td colSpan={10} className="p-4 pl-11">
                                    <div className="space-y-3 text-xs text-slate-700">
                                      {/* Grid de Detalhes Cadastrais e Financeiros */}
                                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 p-3 bg-white rounded-md border border-slate-200/80">
                                        <div>
                                          <span className="text-[11px] text-slate-500 block">
                                            Ramo / Tipo
                                          </span>
                                          <strong className="text-slate-800 font-medium">
                                            {tipoSeguro}
                                          </strong>
                                        </div>
                                        <div>
                                          <span className="text-[11px] text-slate-500 block">
                                            Prêmio Líquido
                                          </span>
                                          <strong className="text-slate-800 font-medium">
                                            R$ {fmtMoney(p.valor_liquido || p.premium_amount || 0)}
                                          </strong>
                                        </div>
                                        <div>
                                          <span className="text-[11px] text-slate-500 block">
                                            % Comissão
                                          </span>
                                          <strong className="text-slate-800 font-medium">
                                            {p.commission_percent || 0}%
                                          </strong>
                                        </div>
                                        <div>
                                          <span className="text-[11px] text-slate-500 block">
                                            ISS / Deduções
                                          </span>
                                          <strong className="text-slate-800 font-medium">
                                            R$ {fmtMoney(Number(p.iss || 0))}
                                          </strong>
                                        </div>
                                        <div>
                                          <span className="text-[11px] text-slate-500 block">
                                            Início de Vigência
                                          </span>
                                          <strong className="text-slate-800 font-medium">
                                            {formatDateDisplay(p.start_date) || '-'}
                                          </strong>
                                        </div>
                                        <div>
                                          <span className="text-[11px] text-slate-500 block">
                                            Fim de Vigência
                                          </span>
                                          <strong className="text-slate-800 font-medium">
                                            {formatDateDisplay(p.end_date) || '-'}
                                          </strong>
                                        </div>
                                        {p.tipo_de_venda === 'Parceiro' && (
                                          <>
                                            <div>
                                              <span className="text-[11px] text-slate-500 block">
                                                Parceiro
                                              </span>
                                              <strong className="text-blue-700 font-medium">
                                                {p.expand?.parceiro?.nome || '-'}
                                              </strong>
                                            </div>
                                            <div>
                                              <span className="text-[11px] text-slate-500 block">
                                                Repasse (R$)
                                              </span>
                                              <strong className="text-blue-700 font-medium">
                                                R$ {fmtMoney(p.valor_repasse || 0)}
                                              </strong>
                                            </div>
                                          </>
                                        )}
                                      </div>

                                      {/* Subtabela de Parcelas / Previsões / Competências Vinculadas */}
                                      {policyPrevisoes.length > 0 && (
                                        <div className="border rounded-md overflow-hidden bg-white">
                                          <div className="bg-slate-100/90 px-3 py-1.5 font-semibold text-slate-700 text-[11px] border-b flex items-center justify-between">
                                            <span>
                                              Previsões / Parcelas Cadastradas (
                                              {policyPrevisoes.length})
                                            </span>
                                            <span className="text-[10px] text-slate-500 font-normal">
                                              Reconciliação direta por parcela
                                            </span>
                                          </div>
                                          <table className="w-full text-left text-xs text-slate-700">
                                            <thead className="bg-slate-50 border-b text-[11px] text-slate-500">
                                              <tr>
                                                <th className="p-2">Parcela / Origem</th>
                                                <th className="p-2">Competência</th>
                                                <th className="p-2">Data Prevista</th>
                                                <th className="p-2 text-right">
                                                  Valor Previsto (Bruto)
                                                </th>
                                                <th className="p-2 text-right">Valor Recebido</th>
                                                <th className="p-2 text-right">Saldo</th>
                                                <th className="p-2 text-center">Status</th>
                                                <th className="p-2 text-right">Ação</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                              {policyPrevisoes.map((prev) => {
                                                const recRes = reconciliacaoMap.get(prev.id)
                                                const vPrev = Number(prev.valor_previsto) || 0
                                                const rBruto = recRes
                                                  ? recRes.valorRecebidoBruto
                                                  : 0
                                                const sParc = recRes
                                                  ? recRes.saldo
                                                  : Math.max(
                                                      0,
                                                      Math.round((vPrev - rBruto) * 100) / 100,
                                                    )
                                                const isQuitadaParc = sParc <= 0.009

                                                return (
                                                  <tr
                                                    key={prev.id}
                                                    className="hover:bg-slate-50/60"
                                                  >
                                                    <td className="p-2 font-medium">
                                                      {prev.endorsement ? (
                                                        <Badge
                                                          variant="outline"
                                                          className="text-[10px] px-1 py-0 border-blue-200 bg-blue-50 text-blue-700 mr-1"
                                                        >
                                                          Endosso
                                                        </Badge>
                                                      ) : (
                                                        <span className="text-slate-600">
                                                          Parcela {prev.parcela_numero || 1}
                                                        </span>
                                                      )}
                                                    </td>
                                                    <td className="p-2 font-bold text-slate-800">
                                                      {prev.competencia || '-'}
                                                    </td>
                                                    <td className="p-2 text-slate-600">
                                                      {formatDateDisplay(prev.data_prevista) || '-'}
                                                    </td>
                                                    <td className="p-2 text-right whitespace-nowrap">
                                                      <span className="font-medium block">
                                                        R$ {fmtMoney(vPrev)}
                                                      </span>
                                                      {temImpostoNaSeg &&
                                                        brutoLiquidoPrevisto(vPrev, segDaApolice)
                                                          .liquido > 0 && (
                                                          <span className="text-[10px] text-blue-600 block">
                                                            Líq: R${' '}
                                                            {fmtMoney(
                                                              aplicarImpostoSeguradora(
                                                                vPrev,
                                                                segDaApolice,
                                                              ),
                                                            )}
                                                          </span>
                                                        )}
                                                    </td>
                                                    <td className="p-2 text-right font-semibold text-emerald-700">
                                                      R$ {fmtMoney(rBruto)}
                                                    </td>
                                                    <td className="p-2 text-right whitespace-nowrap">
                                                      <span className="font-bold text-amber-700 block">
                                                        R$ {fmtMoney(sParc)}
                                                      </span>
                                                      {temImpostoNaSeg &&
                                                        aplicarImpostoSeguradora(
                                                          sParc,
                                                          segDaApolice,
                                                        ) > 0 && (
                                                          <span className="text-[10px] text-blue-600 block">
                                                            Líq: R${' '}
                                                            {fmtMoney(
                                                              aplicarImpostoSeguradora(
                                                                sParc,
                                                                segDaApolice,
                                                              ),
                                                            )}
                                                          </span>
                                                        )}
                                                    </td>
                                                    <td className="p-2 text-center">
                                                      <Badge
                                                        className={`text-[10px] px-1.5 py-0 ${
                                                          isQuitadaParc
                                                            ? 'bg-emerald-600 text-white'
                                                            : rBruto > 0
                                                              ? 'bg-blue-600 text-white'
                                                              : 'bg-amber-500 text-white'
                                                        }`}
                                                      >
                                                        {isQuitadaParc
                                                          ? 'Recebida'
                                                          : rBruto > 0
                                                            ? 'Parcial'
                                                            : 'Pendente'}
                                                      </Badge>
                                                    </td>
                                                    <td className="p-2 text-right">
                                                      {!isQuitadaParc && (
                                                        <Button
                                                          size="sm"
                                                          className="h-6 text-[11px] px-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                                                          onClick={() =>
                                                            handleOpenRegistrarRecebimento(
                                                              p,
                                                              prev.competencia,
                                                              prev.id,
                                                              sParc > 0 ? sParc : vPrev,
                                                              prev.endorsement,
                                                            )
                                                          }
                                                        >
                                                          Baixar
                                                        </Button>
                                                      )}
                                                    </td>
                                                  </tr>
                                                )
                                              })}
                                            </tbody>
                                          </table>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="p-3 border-t flex flex-col sm:flex-row items-center justify-between gap-2 bg-slate-50 text-xs text-slate-600">
                  <span>
                    Exibindo {tablePolicies.length === 0 ? 0 : (commPage - 1) * ITEMS_PER_PAGE + 1}{' '}
                    a {Math.min(commPage * ITEMS_PER_PAGE, tablePolicies.length)} de{' '}
                    {tablePolicies.length} registros
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs"
                      disabled={commPage <= 1}
                      onClick={() => setCommPage((p) => Math.max(1, p - 1))}
                    >
                      Anterior
                    </Button>
                    <span className="font-semibold px-1">
                      Página {commPage} de {totalCommPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs"
                      disabled={commPage >= totalCommPages}
                      onClick={() => setCommPage((p) => Math.min(totalCommPages, p + 1))}
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
              </>
            )}
          </Card>
        </div>
      </AbaContainer>

      {/* ABA 3: REPASSES */}
      <AbaContainer active={activeTab === 'repasses'}>
        <div className="space-y-6">
          {/* Seletor de Período da Aba Repasses */}
          <FinancialPeriodSelector
            filters={filters}
            onFilterChange={setFilters}
            period={period}
            titulo="Período dos Repasses"
            subtitulo="Filtre as propostas e apólices de parceiros pendentes ou pagas pelo período selecionado"
          />

          <Card className="shadow-sm overflow-hidden border">
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="text-base font-bold">Repasses de Parceiros</CardTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  Acompanhe as comissões devidas aos parceiros e gerencie repasses e fechamentos.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="text-xs text-slate-700 hover:text-blue-600 h-8"
                onClick={() => navigate('/relatorio-comissoes')}
              >
                Abrir Relatório & Histórico de Fechamentos
              </Button>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-slate-700">
                <thead className="bg-slate-100 text-slate-600 font-semibold border-b">
                  <tr>
                    <th className="p-3">Proposta</th>
                    <th className="p-3">Cliente</th>
                    <th className="p-3">Parceiro</th>
                    <th className="p-3 text-right">Líquido</th>
                    <th className="p-3 text-right">Repasse (R$)</th>
                    <th className="p-3 text-right">Repasse (%)</th>
                    <th className="p-3 text-center">Pago</th>
                    <th className="p-3">Data Pagto</th>
                    <th className="p-3">Forma</th>
                    <th className="p-3 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics.partnerPols.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="text-center p-6 text-slate-500">
                        Nenhuma proposta/apólice de parceiro encontrada.
                      </td>
                    </tr>
                  ) : (
                    paginatedPartnerPols.map((p) => {
                      const valorLiquido = Number(p.valor_liquido || p.premium_amount || 0)
                      const valorRepasse = Number(p.valor_repasse || 0)
                      const pctGravado =
                        p.percentual_repasse != null && Number(p.percentual_repasse) > 0
                          ? Number(p.percentual_repasse)
                          : null
                      const pctCalculado =
                        pctGravado != null
                          ? pctGravado
                          : valorLiquido > 0 && valorRepasse > 0
                            ? Math.round((valorRepasse / valorLiquido) * 100 * 10) / 10
                            : null

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/80">
                          <td
                            className="p-3 font-bold text-slate-900"
                            title={p.policy_number ? `Apólice: ${p.policy_number}` : undefined}
                          >
                            <div className="flex flex-col">
                              <span>{p.numero_proposta || p.policy_number || '-'}</span>
                              {p.policy_number &&
                                p.numero_proposta &&
                                p.policy_number !== p.numero_proposta && (
                                  <span className="text-[10px] text-slate-400 font-normal">
                                    Apólice: {p.policy_number}
                                  </span>
                                )}
                            </div>
                          </td>{' '}
                          <td className="p-3">{p.expand?.client?.name || '-'}</td>
                          <td className="p-3">{p.expand?.parceiro?.nome || '-'}</td>
                          <td className="p-3 text-right font-bold">R$ {fmtMoney(valorLiquido)}</td>
                          <td className="p-3 text-right font-bold text-blue-600">
                            R$ {fmtMoney(valorRepasse)}
                          </td>
                          <td className="p-3 text-right font-medium text-slate-700 whitespace-nowrap">
                            {pctCalculado != null ? `${fmtPercent(pctCalculado)}%` : '—'}
                          </td>
                          <td className="p-3 text-center">
                            <Badge className={p.pago_parceiro ? 'bg-emerald-500' : 'bg-amber-500'}>
                              {p.pago_parceiro ? 'Pago' : 'Pendente'}
                            </Badge>
                          </td>
                          <td className="p-3 text-xs">
                            {formatDateDisplay(p.data_pagamento_parceiro)}
                          </td>
                          <td className="p-3 text-xs">{p.forma_pagamento_repasse || '-'}</td>
                          <td className="p-3 text-right">
                            <div className="flex items-center justify-end gap-1">
                              {can('policies', 'update') && !p.pago_parceiro && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-emerald-600"
                                  title="Pagar Repasse"
                                  onClick={() => handleQuickPayRepasse(p.id)}
                                >
                                  <Check className="w-4 h-4" />
                                </Button>
                              )}
                              {can('policies', 'update') && (
                                <Button size="sm" variant="ghost" onClick={() => setEditPolicy(p)}>
                                  <Edit2 className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="p-3 border-t flex flex-col sm:flex-row items-center justify-between gap-2 bg-slate-50 text-xs text-slate-600">
              <span>
                Exibindo{' '}
                {metrics.partnerPols.length === 0 ? 0 : (repassePage - 1) * ITEMS_PER_PAGE + 1} a{' '}
                {Math.min(repassePage * ITEMS_PER_PAGE, metrics.partnerPols.length)} de{' '}
                {metrics.partnerPols.length} registros
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  disabled={repassePage <= 1}
                  onClick={() => setRepassePage((p) => Math.max(1, p - 1))}
                >
                  Anterior
                </Button>
                <span className="font-semibold px-1">
                  Página {repassePage} de {totalRepassePages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  disabled={repassePage >= totalRepassePages}
                  onClick={() => setRepassePage((p) => Math.min(totalRepassePages, p + 1))}
                >
                  Próxima
                </Button>
              </div>
            </div>
          </Card>

          {/* Modal Informativo de Débitos Pendentes na Baixa Rápida de Repasse */}
          <Dialog
            open={isQuickPayModalOpen}
            onOpenChange={(open) => {
              if (!open) {
                setIsQuickPayModalOpen(false)
                setQuickPayPolicy(null)
                setQuickPayDebitos([])
              }
            }}
          >
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-amber-700">
                  <AlertCircle className="w-5 h-5 text-amber-600" />
                  <span>Atenção: Débitos / Adiantamentos Pendentes</span>
                </DialogTitle>
              </DialogHeader>

              {quickPayPolicy && (
                <div className="space-y-3 text-xs text-slate-700 py-1">
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-amber-900 leading-relaxed">
                    Este parceiro possui{' '}
                    <strong>
                      {quickPayDebitos.length} débito(s) / adiantamento(s) pendente(s)
                    </strong>{' '}
                    registrado(s). A baixa deste repasse aplicará a dedução da dívida de forma
                    rastreável e atômica.
                  </div>

                  <div>
                    <span className="font-semibold text-slate-800 block mb-1">
                      Parceiro:{' '}
                      <span className="font-bold text-blue-700">
                        {quickPayPolicy.expand?.parceiro?.nome || 'Parceiro'}
                      </span>
                    </span>
                    <span className="text-slate-500 block">
                      Proposta / Apólice:{' '}
                      {quickPayPolicy.numero_proposta || quickPayPolicy.policy_number || '-'} —
                      Cliente: {quickPayPolicy.expand?.client?.name || '-'}
                    </span>
                  </div>

                  {/* Lista dos Débitos */}
                  <div className="border rounded-md overflow-hidden bg-white">
                    <div className="bg-slate-100 p-2 font-semibold text-slate-700 border-b flex justify-between">
                      <span>Descrição do Débito / Adiantamento</span>
                      <span>Valor</span>
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-100">
                      {quickPayDebitos.map((deb, idx) => (
                        <div key={deb.id || idx} className="p-2 flex justify-between items-center">
                          <div className="truncate pr-2">
                            <span className="font-medium text-slate-800">{deb.descricao}</span>
                            {deb.data && (
                              <span className="text-slate-600 text-[11px] ml-1.5">
                                ({formatDateDisplay(deb.data)})
                              </span>
                            )}
                          </div>
                          <span className="font-bold text-red-600 whitespace-nowrap">
                            - R$ {fmtMoney(deb.valor)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Resumo do Cálculo: Comissão - Débitos - Taxa PIX = Líquido */}
                  {(() => {
                    const resCalc = computeQuickPayLiquidacao(
                      Number(quickPayPolicy.valor_repasse) || 0,
                      quickPayDebitos,
                    )
                    const {
                      comissaoRepasse,
                      debitoAbatidoEfetivo,
                      taxaPix,
                      liquidoFinal,
                      saldoDevedorRemanescente,
                    } = resCalc

                    return (
                      <div className="p-3 bg-slate-50 border rounded space-y-1.5 text-xs">
                        <div className="flex justify-between">
                          <span className="text-slate-600">Comissão de Repasse:</span>
                          <strong className="text-slate-800">R$ {fmtMoney(comissaoRepasse)}</strong>
                        </div>
                        <div className="flex justify-between text-red-600">
                          <span>(-) Débitos a Compensar:</span>
                          <strong>- R$ {fmtMoney(debitoAbatidoEfetivo)}</strong>
                        </div>
                        {taxaPix > 0 && (
                          <div className="flex justify-between text-red-600">
                            <span>(-) Taxa PIX (1% s/ líquido após dedução):</span>
                            <strong>- R$ {fmtMoney(taxaPix)}</strong>
                          </div>
                        )}
                        <div className="flex justify-between font-bold text-sm text-blue-700 border-t pt-1.5">
                          <span>Valor Líquido a Pagar:</span>
                          <span>R$ {fmtMoney(liquidoFinal)}</span>
                        </div>

                        {liquidoFinal === 0 && (
                          <div className="p-2 bg-blue-50 border border-blue-200 rounded text-blue-800 text-[11px] font-medium mt-1">
                            {saldoDevedorRemanescente > 0 ? (
                              <>
                                <strong>Nada a transferir:</strong> O adiantamento é maior que a
                                comissão. A comissão de R$ {fmtMoney(comissaoRepasse)} abaterá parte
                                da dívida. O saldo devedor remanescente de{' '}
                                <strong>R$ {fmtMoney(saldoDevedorRemanescente)}</strong> permanecerá
                                pendente.
                              </>
                            ) : (
                              <>
                                <strong>Nada a transferir:</strong> A comissão quita exatamente o
                                valor do adiantamento. O débito será marcado como Pago e nenhum
                                valor adicional precisa ser transferido via PIX.
                              </>
                            )}
                          </div>
                        )}

                        {saldoDevedorRemanescente > 0 && liquidoFinal > 0 && (
                          <div className="text-amber-700 text-[11px] font-medium pt-1">
                            Saldo devedor remanescente do parceiro: R${' '}
                            {fmtMoney(saldoDevedorRemanescente)}
                          </div>
                        )}
                      </div>
                    )
                  })()}

                  <p className="text-[11px] text-slate-500 italic">
                    Ao confirmar, o repasse será baixado e o débito será liquidado/abatido vinculado
                    ao fechamento permanente, de forma idempotente.
                  </p>
                </div>
              )}

              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsQuickPayModalOpen(false)
                    setQuickPayPolicy(null)
                    setQuickPayDebitos([])
                  }}
                  disabled={quickPayLoading}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  onClick={handleConfirmQuickPayComDebitos}
                  disabled={quickPayLoading}
                >
                  {quickPayLoading ? 'Processando...' : 'Confirmar Baixa com Débitos'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </AbaContainer>

      {/* ABA 4: EXTRATO */}
      <AbaContainer active={activeTab === 'extrato'}>
        <ExtratoTabContent onAbrirImportador={() => setIsImportarExtratoOpen(true)} />
      </AbaContainer>

      {/* ABA 5: NOTAS FISCAIS */}
      <AbaContainer active={activeTab === 'notas-fiscais'}>
        <NotasFiscaisTab />
      </AbaContainer>

      <CommissionEditDialog
        open={!!editPolicy}
        onOpenChange={(open) => !open && setEditPolicy(null)}
        policy={editPolicy}
        onSave={handleSave}
        saving={saving}
      />

      <RegistrarRecebimentoModal
        open={!!recebimentoPolicy}
        onOpenChange={(open) => {
          if (!open) {
            isOperationInProgressRef.current = false
            setRecebimentoPolicy(null)
            setRecebimentoInitialComp(undefined)
            setRecebimentoInitialPrevId(undefined)
            setRecebimentoInitialValor(undefined)
            setRecebimentoInitialEndorsementId(undefined)
          }
        }}
        onSubmittingChange={(submitting) => {
          isOperationInProgressRef.current = submitting
        }}
        policy={recebimentoPolicy}
        seguradoras={seguradoras}
        initialCompetencia={recebimentoInitialComp}
        comissaoPrevistaId={recebimentoInitialPrevId}
        initialValorBruto={recebimentoInitialValor}
        endorsementId={recebimentoInitialEndorsementId}
        alreadyReceived={
          recebimentoPolicy
            ? (receivedGrossByPolicy.get(recebimentoPolicy.id) ??
              (recebimentoPolicy.comissao_recebida ? recebimentoPolicy.commission || 0 : 0))
            : 0
        }
        onSuccess={() => {
          setRecebimentoPolicy(null)
          setRecebimentoInitialComp(undefined)
          setRecebimentoInitialPrevId(undefined)
          setRecebimentoInitialValor(undefined)
          setRecebimentoInitialEndorsementId(undefined)
          // Aguarda pequeno delay para garantir que eventos em trânsito no realtime sejam ignorados
          setTimeout(() => {
            isOperationInProgressRef.current = false
            loadData(true)
            loadPrevisoesServerSide()
          }, 150)
        }}
      />
      {/* MODAL DE IMPORTAÇÃO DE EXTRATOS */}
      <ImportarExtratoModal
        open={isImportarExtratoOpen}
        onOpenChange={setIsImportarExtratoOpen}
        onSuccess={() => {
          loadData()
          loadPrevisoesServerSide()
        }}
      />

      {/* Modal para Gerenciar/Ver/Editar Recebimentos no Financeiro */}
      <Dialog open={!!historyPolicy} onOpenChange={(open) => !open && setHistoryPolicy(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Histórico de Recebimentos da Venda</DialogTitle>
            {historyPolicy && (
              <p className="text-xs text-slate-500">
                {historyPolicy.numero_proposta
                  ? `Proposta ${historyPolicy.numero_proposta}`
                  : historyPolicy.policy_number
                    ? `Apólice ${historyPolicy.policy_number}`
                    : 'Venda'}{' '}
                {historyPolicy.policy_number && historyPolicy.numero_proposta
                  ? `(Apólice: ${historyPolicy.policy_number}) `
                  : ''}
                — {historyPolicy.expand?.client?.name || 'Cliente'}
              </p>
            )}
          </DialogHeader>

          {historyPolicy && (
            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-3 gap-2 p-3 bg-slate-50 rounded-lg border text-center text-xs">
                <div>
                  <span className="text-slate-500 block">Comissão Prevista</span>
                  <strong className="text-slate-800 text-sm">
                    R$ {fmtMoney(historyPolicy.commission || 0)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Já Recebido (Bruto)</span>
                  <strong className="text-emerald-700 text-sm">
                    R$ {fmtMoney(receivedGrossByPolicy.get(historyPolicy.id) || 0)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Receita Líquida</span>
                  <strong className="text-blue-700 text-sm">
                    R$ {fmtMoney(receivedNetByPolicy.get(historyPolicy.id) || 0)}
                  </strong>
                </div>
              </div>

              <div className="overflow-x-auto border rounded-lg">
                <table className="w-full text-left text-xs text-slate-700">
                  <thead className="bg-slate-100 text-slate-600 font-semibold border-b">
                    <tr>
                      <th className="p-2.5">Origem</th>
                      <th className="p-2.5">Data</th>
                      <th className="p-2.5">Valor Bruto</th>
                      <th className="p-2.5">Imposto</th>
                      <th className="p-2.5">Valor Líquido</th>
                      <th className="p-2.5">Detalhes / Obs</th>
                      <th className="p-2.5 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recebimentos
                      .filter((r) => r.policy === historyPolicy.id)
                      .map((rec) => (
                        <tr key={rec.id} className="hover:bg-slate-50">
                          <td className="p-2.5">
                            {rec.endorsement ? (
                              <Badge
                                variant="outline"
                                className="text-[10px] bg-blue-50 text-blue-700 border-blue-200"
                              >
                                Endosso
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="text-[10px] bg-slate-50 text-slate-600 border-slate-200"
                              >
                                Apólice
                              </Badge>
                            )}
                          </td>
                          <td className="p-2.5 font-medium">
                            {formatDateDisplay(rec.data_recebimento)}
                          </td>
                          <td
                            className={`p-2.5 font-bold ${rec.is_estorno || rec.valor_bruto < 0 ? 'text-rose-600' : ''}`}
                          >
                            {rec.valor_bruto < 0
                              ? `- R$ ${fmtMoney(Math.abs(rec.valor_bruto))}`
                              : `R$ ${fmtMoney(rec.valor_bruto)}`}
                          </td>
                          <td className="p-2.5 text-slate-500">
                            {rec.descontos_impostos
                              ? `R$ ${fmtMoney(rec.descontos_impostos)}`
                              : '-'}
                          </td>
                          <td
                            className={`p-2.5 font-bold ${rec.is_estorno || (rec.valor_liquido || 0) < 0 ? 'text-rose-600' : 'text-emerald-700'}`}
                          >
                            {(rec.valor_liquido || 0) < 0
                              ? `- R$ ${fmtMoney(Math.abs(rec.valor_liquido || 0))}`
                              : `R$ ${fmtMoney(rec.valor_liquido)}`}
                          </td>
                          <td className="p-2.5">
                            <div className="flex items-center gap-1.5">
                              {rec.is_estorno && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] bg-rose-50 text-rose-700 border-rose-200"
                                >
                                  Estorno
                                </Badge>
                              )}
                              <span className="font-semibold block">{rec.origem || 'Manual'}</span>
                            </div>
                            {rec.observacao && (
                              <span className="text-[11px] text-slate-500 block">
                                {rec.observacao}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 text-right">
                            <div className="flex items-center justify-end gap-1">
                              {can('policies', 'update') && !rec.is_estorno && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-rose-600 hover:text-rose-700 hover:bg-rose-50 h-7 px-2"
                                  title="Estornar recebimento"
                                  onClick={() => {
                                    setEstornandoRecebimento(rec)
                                    setIsEstornoOpen(true)
                                  }}
                                >
                                  <RotateCcw className="w-3.5 h-3.5 mr-1" /> Estornar
                                </Button>
                              )}
                              {can('policies', 'update') && !rec.is_estorno && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-blue-600 h-7 px-2"
                                  title="Editar recebimento"
                                  onClick={() => {
                                    setEditingRecebimento(rec)
                                    setIsEditRecebimentoOpen(true)
                                  }}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </Button>
                              )}
                              {can('policies', 'delete') && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-red-600 h-7 px-2"
                                  title="Desfazer / Excluir"
                                  onClick={() => {
                                    setDeletingRecebimento(rec)
                                    setIsDeleteRecebimentoOpen(true)
                                  }}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setHistoryPolicy(null)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de Estorno de Recebimento no Financeiro */}
      <EstornoRecebimentoModal
        open={isEstornoOpen}
        onOpenChange={(open) => {
          setIsEstornoOpen(open)
          if (!open) setEstornandoRecebimento(null)
        }}
        recebimento={estornandoRecebimento}
        onSuccess={() => {
          setTimeout(() => {
            loadData()
          }, 50)
        }}
      />

      {/* Modal de Edição de Recebimento no Financeiro */}
      <EditRecebimentoModal
        open={isEditRecebimentoOpen}
        onOpenChange={(open) => {
          setIsEditRecebimentoOpen(open)
        }}
        recebimento={editingRecebimento}
        comissaoPrevista={
          editingRecebimento
            ? allPolicies.find((p) => p.id === editingRecebimento.policy)?.commission || 0
            : 0
        }
        totalOutrosRecebimentosBrutos={
          editingRecebimento
            ? Math.round(
                recebimentos
                  .filter(
                    (r) => r.policy === editingRecebimento.policy && r.id !== editingRecebimento.id,
                  )
                  .reduce((sum, r) => sum + (Number(r.valor_bruto) || 0), 0) * 100,
              ) / 100
            : 0
        }
        onSuccess={() => {
          setTimeout(() => {
            loadData()
          }, 50)
        }}
      />

      {/* Diálogo de Confirmação para Desfazer Recebimento */}
      <Dialog
        open={isDeleteRecebimentoOpen}
        onOpenChange={(open) => {
          setIsDeleteRecebimentoOpen(open)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5 text-red-600" />
              <span>Desfazer / Excluir Recebimento?</span>
            </DialogTitle>
          </DialogHeader>

          {deletingRecebimento && (
            <div className="space-y-3 text-sm text-slate-600 py-1">
              <p>Tem certeza de que deseja desfazer e excluir este recebimento de comissão?</p>
              <div className="p-3 bg-slate-50 border rounded text-xs space-y-1">
                <div>
                  <span className="text-slate-500">Data:</span>{' '}
                  <span className="font-semibold">
                    {formatDateDisplay(deletingRecebimento.data_recebimento)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Valor Bruto:</span>{' '}
                  <span className="font-semibold">
                    R$ {fmtMoney(deletingRecebimento.valor_bruto)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Valor Líquido:</span>{' '}
                  <span className="font-semibold text-emerald-700">
                    R$ {fmtMoney(deletingRecebimento.valor_liquido)}
                  </span>
                </div>
                {deletingRecebimento.origem === 'Legado' && (
                  <div className="pt-1 text-amber-700 font-medium">
                    Aviso: Registro marcado como Legado. A exclusão devolverá o saldo pendente à
                    apólice.
                  </div>
                )}
              </div>
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsDeleteRecebimentoOpen(false)}
              disabled={deleteLoading}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmDeleteRecebimento}
              disabled={deleteLoading}
            >
              {deleteLoading ? 'Excluindo...' : 'Confirmar e Desfazer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de Detalhamento do Saldo a Receber por Seguradora */}
      <Dialog
        open={isSeguradorasModalOpen}
        onOpenChange={(open) => {
          setIsSeguradorasModalOpen(open)
          if (!open) setSelectedSeguradoraDetail(null)
        }}
      >
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2">
              {selectedSeguradoraDetail && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0 mr-1"
                  onClick={() => setSelectedSeguradoraDetail(null)}
                  title="Voltar para todas as seguradoras"
                >
                  <ArrowLeft className="w-4 h-4" />
                </Button>
              )}
              <div>
                <DialogTitle className="flex items-center gap-2 text-slate-900">
                  <Building2 className="w-5 h-5 text-amber-600" />
                  <span>
                    {selectedSeguradoraDetail
                      ? `Apólices Pendentes — ${selectedSeguradoraDetail.nome}`
                      : 'Composição do Saldo a Receber por Seguradora'}
                  </span>
                </DialogTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  Período: {period.label} • Saldo Geral a Receber: R${' '}
                  {fmtMoney(metrics.pendingCommissions)}
                </p>
              </div>
            </div>
          </DialogHeader>

          {!selectedSeguradoraDetail ? (
            // VISÃO 1 (NÍVEL 1): LISTAGEM DAS SEGURADORAS ORDENADA POR MAIOR SALDO A RECEBER
            <div className="space-y-4 pt-2">
              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg flex items-center justify-between text-xs">
                <div>
                  <span className="text-amber-800 font-semibold block">Total Geral a Receber</span>
                  <span className="text-amber-700">
                    Soma exata das {metrics.seguradorasBreakdown.length} seguradora
                    {metrics.seguradorasBreakdown.length !== 1 ? 's' : ''} com pendência (inclui
                    apólices e endossos)
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-lg font-bold text-amber-900">
                    R$ {fmtMoney(metrics.totalSeguradorasSaldo)}
                  </span>
                  <span className="block text-[11px] text-slate-600 font-medium">
                    {metrics.seguradorasBreakdown.reduce((sum, s) => sum + s.itens.length, 0)}{' '}
                    pendência(s) no total
                  </span>
                </div>
              </div>

              {metrics.seguradorasBreakdown.length === 0 ? (
                <div className="text-center py-8 text-slate-500 text-sm">
                  Nenhuma pendência ou saldo a receber para seguradoras no momento.
                </div>
              ) : (
                <div className="overflow-x-auto border rounded-lg bg-white">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b">
                      <tr>
                        <th className="p-3">Seguradora</th>
                        <th className="p-3 text-center">Pendências</th>
                        <th className="p-3 text-right">Saldo a Receber (Bruto)</th>
                        <th className="p-3 text-right">Saldo Líquido</th>
                        <th className="p-3 text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {metrics.seguradorasBreakdown.map((seg) => (
                        <tr
                          key={seg.id}
                          className="hover:bg-amber-50/40 cursor-pointer transition-colors"
                          onClick={() =>
                            setSelectedSeguradoraDetail({ id: seg.id, nome: seg.nome })
                          }
                        >
                          <td className="p-3 font-semibold text-slate-900 flex items-center gap-2">
                            <Building2 className="w-4 h-4 text-slate-400" />
                            {seg.nome}
                          </td>
                          <td className="p-3 text-center">
                            <Badge variant="secondary" className="font-semibold text-xs">
                              {seg.itens.length} pendência{seg.itens.length !== 1 ? 's' : ''}
                            </Badge>
                          </td>
                          <td className="p-3 text-right font-bold text-amber-700 text-sm">
                            R$ {fmtMoney(seg.saldoTotal)}
                          </td>
                          <td className="p-3 text-right text-slate-600 text-sm">
                            R${' '}
                            {fmtMoney(
                              aplicarImpostoSeguradora(
                                seg.saldoTotal,
                                seguradoras.find((sx) => sx.id === seg.id),
                              ),
                            )}
                          </td>
                          <td className="p-3 text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 text-xs text-blue-600 hover:text-blue-800"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedSeguradoraDetail({ id: seg.id, nome: seg.nome })
                              }}
                            >
                              Ver clientes <ChevronRight className="w-3.5 h-3.5 ml-1" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 font-bold border-t">
                      <tr>
                        <td className="p-3 text-slate-800">Total Consolidado</td>
                        <td className="p-3 text-center text-slate-800">
                          {metrics.seguradorasBreakdown.reduce((sum, s) => sum + s.itens.length, 0)}{' '}
                          pendências
                        </td>
                        <td className="p-3 text-right text-amber-800 text-sm">
                          R$ {fmtMoney(metrics.totalSeguradorasSaldo)}
                        </td>
                        <td className="p-3 text-right text-slate-600 text-sm">
                          R${' '}
                          {fmtMoney(
                            Math.round(
                              metrics.seguradorasBreakdown.reduce(
                                (sumSeg, segL) =>
                                  sumSeg +
                                  aplicarImpostoSeguradora(
                                    segL.saldoTotal,
                                    seguradoras.find((sxL) => sxL.id === segL.id),
                                  ),
                                0,
                              ) * 100,
                            ) / 100,
                          )}
                        </td>
                        <td className="p-3"></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          ) : (
            // VISÃO 2 (NÍVEL 2): LISTAGEM POR CLIENTE COM DETALHAMENTO DE PROPOSTA, PARCELA E ENDOSSOS
            <div className="space-y-4 pt-2">
              {(() => {
                const segData = metrics.seguradorasBreakdown.find(
                  (s) => s.id === selectedSeguradoraDetail.id,
                )
                if (!segData || segData.itens.length === 0) {
                  return (
                    <div className="p-4 text-center text-slate-500">
                      Nenhum item pendente encontrado para esta seguradora.
                    </div>
                  )
                }

                const totalPrevisto =
                  Math.round(segData.itens.reduce((sum, it) => sum + it.valorPrevisto, 0) * 100) /
                  100
                const totalRecebido =
                  Math.round(segData.itens.reduce((sum, it) => sum + it.valorRecebido, 0) * 100) /
                  100

                return (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 rounded-lg border text-xs">
                      <div>
                        <span className="text-slate-500 block">Seguradora</span>
                        <strong className="text-slate-900 text-sm">{segData.nome}</strong>
                      </div>
                      <div className="text-center">
                        <span className="text-slate-500 block">Pendências</span>
                        <strong className="text-slate-800 text-sm">
                          {segData.itens.length} registro
                          {segData.itens.length !== 1 ? 's' : ''}
                        </strong>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-500 block">Saldo a Receber (Bruto)</span>
                        <strong className="text-amber-700 text-sm">
                          R$ {fmtMoney(segData.saldoTotal)}
                        </strong>
                        <span className="block text-[11px] text-slate-500">
                          Líquido: R${' '}
                          {fmtMoney(
                            aplicarImpostoSeguradora(
                              segData.saldoTotal,
                              seguradoras.find((sx) => sx.id === segData.id),
                            ),
                          )}
                        </span>
                      </div>
                    </div>

                    <div className="overflow-x-auto border rounded-lg bg-white">
                      <table className="w-full text-left text-xs text-slate-700">
                        <thead className="bg-slate-50 text-slate-600 font-semibold border-b">
                          <tr>
                            <th className="p-2.5">Tipo</th>
                            <th className="p-2.5">Cliente</th>
                            <th className="p-2.5">Nº Proposta</th>
                            <th className="p-2.5">Competência / Parcela</th>
                            <th className="p-2.5 text-right">Previsto (Bruto)</th>
                            <th className="p-2.5 text-right">Recebido</th>
                            <th className="p-2.5 text-right">Saldo Bruto / Líquido</th>
                            <th className="p-2.5 text-center">Situação</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {segData.itens.map((item) => (
                            <tr key={item.id} className="hover:bg-slate-50">
                              <td className="p-2.5">
                                <Badge
                                  variant="outline"
                                  className={`text-[11px] font-semibold ${
                                    item.tipo === 'Endosso'
                                      ? 'border-purple-300 text-purple-700 bg-purple-50'
                                      : 'border-blue-300 text-blue-700 bg-blue-50'
                                  }`}
                                >
                                  {item.tipo}
                                </Badge>
                              </td>
                              <td className="p-2.5 font-medium text-slate-900">
                                {item.clienteNome}
                              </td>
                              <td className="p-2.5 text-slate-700 font-mono text-[11px]">
                                {item.propostaNumero}
                              </td>
                              <td className="p-2.5 text-slate-700">{item.competenciaOuOrigem}</td>
                              <td className="p-2.5 text-right text-slate-800">
                                R$ {fmtMoney(item.valorPrevisto)}
                              </td>
                              <td className="p-2.5 text-right text-emerald-700 font-medium">
                                R$ {fmtMoney(item.valorRecebido)}
                              </td>
                              <td className="p-2.5 text-right font-bold text-amber-700">
                                R$ {fmtMoney(item.saldo)}
                                <span className="block text-[10px] font-medium text-slate-500">
                                  Líq. R${' '}
                                  {fmtMoney(
                                    aplicarImpostoSeguradora(
                                      item.saldo,
                                      seguradoras.find((sx) => sx.id === segData.id),
                                    ),
                                  )}
                                </span>
                              </td>
                              <td className="p-2.5 text-center">
                                <Badge
                                  className={
                                    item.status === 'Parcial'
                                      ? 'bg-amber-100 text-amber-800 hover:bg-amber-100 border border-amber-300 text-[11px]'
                                      : 'bg-slate-100 text-slate-700 hover:bg-slate-100 border border-slate-300 text-[11px]'
                                  }
                                >
                                  {item.status}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-slate-50 font-bold border-t">
                          <tr>
                            <td className="p-2.5 text-slate-800" colSpan={4}>
                              Subtotal da Seguradora ({segData.itens.length} itens)
                            </td>
                            <td className="p-2.5 text-right text-slate-800">
                              R$ {fmtMoney(totalPrevisto)}
                            </td>
                            <td className="p-2.5 text-right text-emerald-700">
                              R$ {fmtMoney(totalRecebido)}
                            </td>
                            <td className="p-2.5 text-right text-amber-700">
                              R$ {fmtMoney(segData.saldoTotal)}
                              <span className="block text-[10px] font-medium text-slate-500">
                                Líq. R${' '}
                                {fmtMoney(
                                  aplicarImpostoSeguradora(
                                    segData.saldoTotal,
                                    seguradoras.find((sx) => sx.id === segData.id),
                                  ),
                                )}
                              </span>
                            </td>
                            <td></td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </>
                )
              })()}
            </div>
          )}
          <DialogFooter className="pt-2">
            {selectedSeguradoraDetail ? (
              <Button variant="outline" onClick={() => setSelectedSeguradoraDetail(null)}>
                Voltar às Seguradoras
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => setIsSeguradorasModalOpen(false)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL BLOCO 1: DETALHAMENTO DA PRODUÇÃO (Prêmio, Bruta, ISS, Líquida) */}
      <ProducaoDetailModal
        open={producaoModalType !== null}
        onOpenChange={(open) => !open && setProducaoModalType(null)}
        type={producaoModalType}
        policies={metrics.periodStartPolicies || []}
        periodLabel={period.label}
      />

      {/* MODAL BLOCO 2: DETALHAMENTO DE RECEBIMENTOS (Recebida, Saldo Parcial, Não Recebida, Saldo Total) */}
      <RecebimentoDetailModal
        open={recebimentoModalType !== null}
        onOpenChange={(open) => !open && setRecebimentoModalType(null)}
        type={recebimentoModalType}
        periodLabel={period.label}
        recsInPeriod={metrics.recsInPeriod || []}
        allPolicies={allPolicies}
        periodStartPolicies={metrics.periodStartPolicies || []}
        receivedGrossByPolicy={receivedGrossByPolicy}
        lastReceiptDateByPolicy={lastReceiptDateByPolicy}
        systemReceivedCommissions={metrics.systemReceivedCommissions}
        legacyReceivedCommissions={metrics.legacyReceivedCommissions}
        allComissoesPrevistasList={allComissoesPrevistasList}
        recebimentos={recebimentos}
        receivedNetByPolicy={receivedNetByPolicy}
        period={period}
        seguradoras={seguradoras}
      />

      {/* MODAL BLOCO 3: PROJEÇÃO POR COMPETÊNCIA */}
      <ProjecaoCompetenciaModal
        open={selectedProjecaoComp !== null}
        onOpenChange={(open) => !open && setSelectedProjecaoComp(null)}
        competencia={selectedProjecaoComp}
        items={metrics.projecaoItemsList || []}
        totalPrevistoCompetencia={
          metrics.sortedCompCards?.find((c) => c.competenciaRaw === selectedProjecaoComp)
            ?.saldoPrevisto || 0
        }
      />

      {/* MODAL RESULTADO PROJETADO (MEMÓRIA SIMPLES) */}
      <ResultadoProjetadoModal
        isOpen={isResultadoProjetadoOpen}
        onClose={() => setIsResultadoProjetadoOpen(false)}
        periodLabel={period.label}
        expectedCommission={metrics.expectedCommissions || 0}
        expectedRepasses={metrics.expectedRepasses || 0}
        expectedCosts={metrics.totalCustos || 0}
        expectedProfit={metrics.expectedProfit || 0}
      />

      {/* MODAL BLOCO 4: MEMÓRIA DE CÁLCULO DO LUCRO LÍQUIDO REALIZADO */}
      <LucroRealizadoModal
        open={isLucroRealModalOpen}
        onOpenChange={setIsLucroRealModalOpen}
        receivedCommissions={metrics.receivedCommissions}
        systemReceivedCommissions={metrics.systemReceivedCommissions}
        legacyReceivedCommissions={metrics.legacyReceivedCommissions}
        paidRepasses={metrics.paidRepasses}
        paidCosts={metrics.paidCosts}
        realProfit={metrics.realProfit}
        periodLabel={period.label}
        onOpenRecebimentos={() => setRecebimentoModalType('recebida')}
        onOpenRepassesPagos={() =>
          navigate(`/relatorio-comissoes?status=pago&year=${filters.year}&month=${filters.month}`)
        }
        onOpenCustosPagos={() =>
          navigate(`/custos-fixos?status=pago&year=${filters.year}&month=${filters.month}`)
        }
      />
    </div>
  )
}
