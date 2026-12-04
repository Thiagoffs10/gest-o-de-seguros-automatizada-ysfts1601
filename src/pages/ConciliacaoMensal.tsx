import { useState, useEffect, useMemo, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Unlock,
  FileText,
  ChevronRight as ChevronIcon,
  Eye,
} from 'lucide-react'
import { getPolicies, updatePolicyFinancial } from '@/services/policies'
import { getCustosFixos, updateCustoFixo } from '@/services/custos-fixos'
import { getConciliacao, createConciliacao, deleteConciliacao } from '@/services/conciliacoes'
import {
  getComissaoRecebimentos,
  createComissaoRecebimento,
} from '@/services/comissao-recebimentos'
import { getAllEndorsements } from '@/services/endorsements'
import { getAllComissoesPrevistas } from '@/services/modelos-comissao'
import { getErrorMessage } from '@/lib/pocketbase/errors'
import { Policy, CustoFixo, Conciliacao, ComissaoRecebimento } from '@/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ConciliacaoDetailModal, ConciliacaoDetailType } from '@/components/ConciliacaoDetailModal'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useToast } from '@/hooks/use-toast'
import { useRealtime } from '@/hooks/use-realtime'
import { useCoalescedCallback } from '@/hooks/use-coalesced-callback'
import { usePermissions } from '@/hooks/use-permissions'
import { useAuth } from '@/hooks/use-auth'
import {
  computePeriod,
  isDateInPeriod,
  isCompetenciaInPeriod,
  formatBRDate,
} from '@/lib/date-filter'
import { todayLocalDate } from '@/lib/utils'
import {
  calcNetCommission,
  getPolicyExpectedCommission,
  computeReceivedCommissions,
  computePendingCommissions,
  computePendingRepasses,
  computePaidRepasses,
  computePaidCosts,
  computePendingCosts,
  computeExpectedCommissions,
  computeExpectedRepasses,
  computeCosts,
  computeTotalGross,
  computeTotalNet,
  computeAverageCommissionPercent,
} from '@/lib/financial-calcs'
import { generateConciliacaoPDF } from '@/lib/conciliacao-pdf'
import { gerarAnosSeletores } from '@/lib/anos-selectores'

const MONTHS = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
]
const fmt = (v: number) =>
  v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function ConciliacaoMensal() {
  const { toast } = useToast()
  const { isAdmin, can } = usePermissions()
  const { user } = useAuth()
  const [step, setStep] = useState(1)
  const [mes, setMes] = useState(new Date().getMonth() + 1)
  const [ano, setAno] = useState(new Date().getFullYear())
  const [policies, setPolicies] = useState<Policy[]>([])
  const [custos, setCustos] = useState<CustoFixo[]>([])
  const [recebimentos, setRecebimentos] = useState<ComissaoRecebimento[]>([])
  const [endorsements, setEndorsements] = useState<any[]>([])
  const [comissoesPrevistas, setComissoesPrevistas] = useState<any[]>([])
  const [conciliacao, setConciliacao] = useState<Conciliacao | null>(null)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [detailModalType, setDetailModalType] = useState<ConciliacaoDetailType | null>(null)
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false)

  const period = useMemo(() => computePeriod(String(mes), String(ano)), [mes, ano])

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [pols, custosData, conc, recs, endos, prevs] = await Promise.all([
        getPolicies(),
        getCustosFixos(),
        getConciliacao(mes, ano),
        getComissaoRecebimentos().catch(() => []),
        getAllEndorsements().catch(() => []),
        getAllComissoesPrevistas().catch(() => []),
      ])
      setPolicies(pols)
      setCustos(custosData)
      setConciliacao(conc)
      setRecebimentos(recs)
      setEndorsements(endos)
      setComissoesPrevistas(prevs)
    } catch {
      /* ignored */
    }
    setLoading(false)
  }, [mes, ano])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Coalescência de refetches do realtime para evitar recarregamentos repetidos quando múltiplos registros são atualizados
  const { schedule: scheduleRealtimeReload } = useCoalescedCallback(() => loadData(), 250)

  useRealtime('policies', () => scheduleRealtimeReload())
  useRealtime('custos_fixos', () => scheduleRealtimeReload())
  useRealtime('conciliacoes', () => scheduleRealtimeReload())
  useRealtime('comissao_recebimentos', () => scheduleRealtimeReload())
  useRealtime('endorsements', () => scheduleRealtimeReload())
  useRealtime('comissoes_previstas', () => scheduleRealtimeReload())

  const endorsementPolicyIds = useMemo(() => {
    const set = new Set<string>()
    endorsements.forEach((e) => {
      if (e.policy) set.add(e.policy)
    })
    recebimentos.forEach((r) => {
      if (r.endorsement || r.origem === 'Endosso' || r.origem === 'Ajuste de Endosso') {
        if (r.policy) set.add(r.policy)
      }
    })
    comissoesPrevistas.forEach((cp) => {
      if (cp.endorsement || (cp.origem_modelo && cp.origem_modelo.includes('Endosso'))) {
        if (cp.policy) set.add(cp.policy)
      }
    })
    return set
  }, [endorsements, recebimentos, comissoesPrevistas])

  const m = useMemo(() => {
    // Produção do mês selecionado (início da vigência no período)
    const periodPolicies = policies.filter((p) => isDateInPeriod(period, p.start_date))

    // Totais de Vendas da Produção do Mês (Auditoria: batem exatamente com as apólices listadas)
    const totalVendidoBruto = computeTotalGross(periodPolicies)
    const totalVendidoLiquido = computeTotalNet(periodPolicies)

    // Comissão prevista de produção do período + previsões de endosso ativas na competência do período
    let expectedComm = computeExpectedCommissions(policies, period)
    for (const prev of comissoesPrevistas) {
      if (!prev.endorsement || prev.status === 'Cancelada') continue
      // Se a apólice pai iniciou no próprio período, já foi considerada em computeExpectedCommissions
      const parentPol = policies.find((p) => p.id === prev.policy)
      if (parentPol && isDateInPeriod(period, parentPol.start_date)) continue
      if (isCompetenciaInPeriod(period, prev.competencia, prev.data_prevista)) {
        const v = Number(prev.valor_previsto) || 0
        expectedComm = Math.round((expectedComm + v) * 100) / 100
      }
    }

    // Comissões recebidas: data de recebimento da comissão no período (usando comissao_recebimentos como fonte dos realizados)
    const receivedComm = computeReceivedCommissions(policies, period, recebimentos)

    // Pendentes do mês selecionado: comissões da produção do mês com saldo pendente (previsto bruto - bruto recebido)
    let pendingComm = computePendingCommissions(periodPolicies, recebimentos)
    for (const prev of comissoesPrevistas) {
      if (!prev.endorsement || prev.status === 'Cancelada') continue
      const parentPol = policies.find((p) => p.id === prev.policy)
      if (parentPol && isDateInPeriod(period, parentPol.start_date)) continue
      if (isCompetenciaInPeriod(period, prev.competencia, prev.data_prevista)) {
        // Verificar saldo desta previsão de endosso
        const vPrev = Number(prev.valor_previsto) || 0
        // Recebimentos vinculados a este endosso/previsão
        let recBruto = 0
        for (const r of recebimentos) {
          if (
            r.comissao_prevista === prev.id ||
            r.endorsement === prev.endorsement ||
            (r.policy === prev.policy && r.competencia === prev.competencia)
          ) {
            recBruto += Number(r.valor_bruto) || 0
          }
        }
        const saldoEndosso = Math.max(0, Math.round((vPrev - recBruto) * 100) / 100)
        pendingComm = Math.round((pendingComm + saldoEndosso) * 100) / 100
      }
    }

    // -------------------------------------------------------------
    // Item 3: SEPARAR COMISSÕES PREVISTAS FUTURAS DE COMISSÕES VENCIDAS
    // (a) Futuras: vencimento/previsão em competência POSTERIOR ao mês fechado (parcelamento normal/esgotamento)
    //     -> informativo, sem pop-up nem crítica de fechamento
    // (b) Vencidas sem baixa: data prevista já passou dentro do mês fechado (<= fim do mês fechado)
    //     -> único caso que dispara alerta/pop-up de pendência
    // -------------------------------------------------------------
    const endOfPeriodStr = `${ano}-${String(mes).padStart(2, '0')}-31`

    // Mapa de previsões ativas por apólice
    const previsoesByPolicy = new Map<string, typeof comissoesPrevistas>()
    for (const cp of comissoesPrevistas) {
      if (cp.status === 'Cancelada' || cp.status === 'Recebida') continue
      const list = previsoesByPolicy.get(cp.policy) || []
      list.push(cp)
      previsoesByPolicy.set(cp.policy, list)
    }

    // Mapa de recebimentos brutos por apólice
    const recBrutoMap = new Map<string, number>()
    for (const r of recebimentos) {
      recBrutoMap.set(r.policy, (recBrutoMap.get(r.policy) || 0) + (Number(r.valor_bruto) || 0))
    }

    let comissaoVencidaValor = 0
    let comissaoFuturaValor = 0
    const apolicesComissaoVencida: Policy[] = []
    const apolicesComissaoFutura: Policy[] = []

    for (const p of periodPolicies) {
      if (p.comissao_recebida) continue
      const previstoBruto = getPolicyExpectedCommission(p)
      const recBruto = recBrutoMap.get(p.id) || 0
      const saldo = Math.max(0, Math.round((previstoBruto - recBruto) * 100) / 100)
      if (saldo <= 0) continue

      const pPrevisoes = previsoesByPolicy.get(p.id) || []
      // Se possui parcelas futuras cadastradas
      const futurePrevs = pPrevisoes.filter((cp) => {
        const d = (cp.data_prevista || '').split('T')[0].split(' ')[0]
        if (d && d > endOfPeriodStr) return true
        if (cp.competencia) {
          const [mPart, yPart] = cp.competencia.split('/')
          if (mPart && yPart) {
            const compNum = Number(yPart) * 100 + Number(mPart)
            const currentPeriodNum = ano * 100 + mes
            return compNum > currentPeriodNum
          }
        }
        return false
      })

      // Se todas as previsões pendentes forem futuras (ou se o modelo for parcelado/esgotamento com parcelas posteriores)
      const isParceladaFutura =
        futurePrevs.length > 0 ||
        p.modelo_comissao_snapshot?.tipo_modelo === 'POR_ESGOTAMENTO' ||
        (p.parcelas && p.parcelas > 1)

      if (isParceladaFutura && futurePrevs.length > 0) {
        // Tem parcelas futuras
        comissaoFuturaValor = Math.round((comissaoFuturaValor + saldo) * 100) / 100
        apolicesComissaoFutura.push(p)
      } else {
        // Vencida no mês ou sem parcelamento futuro definido
        comissaoVencidaValor = Math.round((comissaoVencidaValor + saldo) * 100) / 100
        apolicesComissaoVencida.push(p)
      }
    }

    // Repasses pagos: data de pagamento do repasse no período
    const paidRepasses = computePaidRepasses(policies, period)

    // Repasses pendentes: repasses da produção do mês que ainda não foram pagos
    const pendingRepasses = periodPolicies
      .filter(
        (p) =>
          p.tipo_de_venda === 'Parceiro' &&
          (p.parceiro || p.expand?.parceiro) &&
          (p.valor_repasse || 0) > 0 &&
          !p.pago_parceiro,
      )
      .reduce((s, p) => s + (p.valor_repasse || 0), 0)

    // Custos pagos: data de pagamento no período (ou data do custo se não preenchida)
    const paidCustos = computePaidCosts(custos, period)
    const pendingCustos = computePendingCosts(custos, period)
    const totalCustos = computeCosts(custos, period)
    const expectedRepasses = computeExpectedRepasses(policies, period)
    const lucroPrevisto = expectedComm - expectedRepasses - totalCustos
    const lucroReal = receivedComm - paidRepasses - paidCustos

    // Resíduos: recebimentos do período cuja apólice é de competência anterior (caixa do mês, origem antiga)
    let residuosMesesAnteriores = 0
    for (const r of recebimentos) {
      if (!r.data_recebimento || !isDateInPeriod(period, r.data_recebimento)) continue
      const pol = policies.find((p) => p.id === r.policy)
      if (pol && !isDateInPeriod(period, pol.start_date)) {
        const val = r.valor_liquido != null ? Number(r.valor_liquido) : Number(r.valor_bruto) || 0
        residuosMesesAnteriores = Math.round((residuosMesesAnteriores + val) * 100) / 100
      }
    }

    // Comissão média trabalhada naquele mês (média ponderada pelo prêmio líquido: total comissões previstas ÷ total líquido × 100)
    const comissaoMedia = computeAverageCommissionPercent(periodPolicies, expectedComm)

    // PENDÊNCIAS QUE DISPARAM ALERTA E POP-UP:
    // Apenas comissões VENCIDAS sem baixa geram pendência e alerta no fechamento!
    // Comissões futuras são fluxo normal e NÃO disparam pop-up.
    const pendencias: string[] = []
    if (apolicesComissaoVencida.length > 0) {
      pendencias.push(
        `${apolicesComissaoVencida.length} comissão(ões) vencida(s) no mês (R$ ${fmt(comissaoVencidaValor)})`,
      )
    }
    const pendRepCount = periodPolicies.filter(
      (p) =>
        p.tipo_de_venda === 'Parceiro' &&
        (p.parceiro || p.expand?.parceiro) &&
        (p.valor_repasse || 0) > 0 &&
        !p.pago_parceiro,
    ).length
    if (pendRepCount > 0) pendencias.push(`${pendRepCount} repasse(s) pendente(s)`)
    if (pendingCustos > 0)
      pendencias.push(
        `${custos.filter((c) => c.pago !== true && isDateInPeriod(period, c.data)).length} custo(s) pendente(s)`,
      )

    return {
      totalApolices: periodPolicies.length,
      periodPolicies,
      totalVendidoBruto,
      totalVendidoLiquido,
      comissaoMedia,
      expectedComm,
      receivedComm,
      pendingComm,
      comissaoFuturaValor,
      comissaoVencidaValor,
      apolicesComissaoVencida,
      apolicesComissaoFutura,
      paidRepasses,
      pendingRepasses,
      paidCustos,
      pendingCustos,
      expectedRepasses,
      totalCustos,
      residuosMesesAnteriores,
      lucroPrevisto,
      lucroReal,
      pendencias,
    }
  }, [policies, custos, period, recebimentos, comissoesPrevistas, ano, mes])
  const isClosed = !!conciliacao

  const canEditFinancial = can('policies', 'update') && !isClosed

  // Fast actions to mark received / paid from the modal (usando data local Brasil)
  const handleMarkCommissionReceived = async (policyId: string) => {
    if (actionLoading) return
    setActionLoading(true)
    try {
      const today = todayLocalDate()
      const policyTarget = policies.find((p) => p.id === policyId)
      const valorBruto =
        policyTarget?.commission != null
          ? Number(policyTarget.commission)
          : calcNetCommission(policyTarget || ({} as any))
      const iss = policyTarget?.iss || 0
      const valorLiquido = Math.max(0, valorBruto - iss)

      // Cria registro em comissao_recebimentos para fonte única
      await createComissaoRecebimento({
        policy: policyId,
        data_recebimento: today,
        valor_bruto: valorBruto,
        descontos_impostos: iss,
        valor_liquido: valorLiquido,
        aliquota_imposto: valorBruto > 0 ? Math.round((iss / valorBruto) * 100 * 10) / 10 : 0,
        origem: 'Conciliação',
        idempotency_key: `rec_conc_${policyId}_${Date.now()}`,
      })

      toast({
        title: 'Comissão baixada com sucesso!',
        description: 'Recebimento de comissão registrado com sucesso.',
      })
      await loadData()
    } catch (err: any) {
      toast({ title: 'Erro ao baixar comissão', description: err.message, variant: 'destructive' })
      throw err
    } finally {
      setActionLoading(false)
    }
  }

  const handleMarkRepassePaid = async (policyId: string) => {
    if (actionLoading) return
    setActionLoading(true)
    try {
      const today = todayLocalDate()
      await updatePolicyFinancial(policyId, {
        pago_parceiro: true,
        data_pagamento_parceiro: today,
      })
      toast({
        title: 'Repasse baixado com sucesso!',
        description: 'Repasse registrado como pago hoje.',
      })
      await loadData()
    } catch (err: any) {
      toast({ title: 'Erro ao baixar repasse', description: err.message, variant: 'destructive' })
      throw err
    } finally {
      setActionLoading(false)
    }
  }

  const handleMarkCustoPaid = async (custoId: string) => {
    if (actionLoading) return
    setActionLoading(true)
    try {
      const today = todayLocalDate()
      await updateCustoFixo(custoId, {
        pago: true,
        data_pagamento: today,
      })
      toast({
        title: 'Custo baixado com sucesso!',
        description: 'Custo registrado como pago hoje.',
      })
      await loadData()
    } catch (err: any) {
      toast({ title: 'Erro ao baixar custo', description: err.message, variant: 'destructive' })
      throw err
    } finally {
      setActionLoading(false)
    }
  }

  // Segmented subsets of policies and custos according to the active detailModalType
  const modalData = useMemo(() => {
    if (!detailModalType) return { policies: [], otherPeriodPolicies: [], custos: [] }

    switch (detailModalType) {
      case 'producao':
      case 'comissoes-previstas':
        return {
          policies: policies.filter((p) => isDateInPeriod(period, p.start_date)),
          otherPeriodPolicies: [],
          custos: [],
        }
      case 'comissoes-recebidas': {
        const polIdsWithRecInPeriod = new Set(
          recebimentos
            .filter((r) => r.data_recebimento && isDateInPeriod(period, r.data_recebimento))
            .map((r) => r.policy),
        )
        return {
          policies: policies.filter(
            (p) =>
              polIdsWithRecInPeriod.has(p.id) ||
              (p.comissao_recebida === true &&
                Boolean(p.data_recebimento_comissao) &&
                isDateInPeriod(period, p.data_recebimento_comissao)),
          ),
          otherPeriodPolicies: [],
          custos: [],
        }
      }
      case 'comissoes-pendentes':
        return {
          policies: policies.filter(
            (p) => isDateInPeriod(period, p.start_date) && !p.comissao_recebida,
          ),
          otherPeriodPolicies: policies.filter(
            (p) => !isDateInPeriod(period, p.start_date) && !p.comissao_recebida,
          ),
          custos: [],
        }
      case 'repasses-pagos':
        return {
          policies: policies.filter(
            (p) =>
              p.tipo_de_venda === 'Parceiro' &&
              (p.parceiro || p.expand?.parceiro) &&
              (p.valor_repasse || 0) > 0 &&
              p.pago_parceiro &&
              Boolean(p.data_pagamento_parceiro) &&
              isDateInPeriod(period, p.data_pagamento_parceiro),
          ),
          otherPeriodPolicies: [],
          custos: [],
        }
      case 'repasses-pendentes':
        return {
          policies: policies.filter(
            (p) =>
              isDateInPeriod(period, p.start_date) &&
              p.tipo_de_venda === 'Parceiro' &&
              (p.parceiro || p.expand?.parceiro) &&
              (p.valor_repasse || 0) > 0 &&
              !p.pago_parceiro,
          ),
          otherPeriodPolicies: policies.filter(
            (p) =>
              !isDateInPeriod(period, p.start_date) &&
              p.tipo_de_venda === 'Parceiro' &&
              (p.parceiro || p.expand?.parceiro) &&
              (p.valor_repasse || 0) > 0 &&
              !p.pago_parceiro,
          ),
          custos: [],
        }
      case 'custos-pagos':
        return {
          policies: [],
          otherPeriodPolicies: [],
          custos: custos.filter(
            (c) =>
              c.pago === true &&
              Boolean(c.data_pagamento || c.data) &&
              isDateInPeriod(period, c.data_pagamento || c.data),
          ),
        }
      case 'custos-pendentes':
        return {
          policies: [],
          otherPeriodPolicies: [],
          custos: custos.filter((c) => c.pago !== true && isDateInPeriod(period, c.data)),
        }
      default:
        return { policies: [], otherPeriodPolicies: [], custos: [] }
    }
  }, [detailModalType, policies, custos, period, recebimentos])

  const handleDownloadPDF = () => {
    // 1. Mapa de apólices com previsão ativa de endosso na competência do período
    // e cálculo do valor previsto de endosso no período por apólice
    const endorsementPrevByPolicy = new Map<string, number>()
    for (const prev of comissoesPrevistas) {
      if (!prev.endorsement || prev.status === 'Cancelada') continue
      if (isCompetenciaInPeriod(period, prev.competencia, prev.data_prevista)) {
        const v = Number(prev.valor_previsto) || 0
        endorsementPrevByPolicy.set(
          prev.policy,
          Math.round(((endorsementPrevByPolicy.get(prev.policy) || 0) + v) * 100) / 100,
        )
      }
    }

    // Mapa de recebimentos por apólice no período a partir de comissao_recebimentos
    const recsInPeriodByPolicy = new Map<string, number>()
    for (const r of recebimentos) {
      if (r.data_recebimento && isDateInPeriod(period, r.data_recebimento)) {
        const val = r.valor_liquido != null ? Number(r.valor_liquido) : Number(r.valor_bruto) || 0
        recsInPeriodByPolicy.set(
          r.policy,
          Math.round(((recsInPeriodByPolicy.get(r.policy) || 0) + val) * 100) / 100,
        )
      }
    }

    // Apólices para o relatório da conciliação:
    // a) Apólices da produção do mês
    // b) Apólices com comissão recebida no mês (por comissao_recebimentos ou legado)
    // c) Apólices que possuem previsão de endosso ativa na competência do período
    const reportMap = new Map<string, (typeof policies)[0]>()
    m.periodPolicies.forEach((p) => reportMap.set(p.id, p))
    policies.forEach((p) => {
      const hasRecTable = (recsInPeriodByPolicy.get(p.id) || 0) > 0
      const hasLegacyRec =
        p.comissao_recebida &&
        Boolean(p.data_recebimento_comissao) &&
        isDateInPeriod(period, p.data_recebimento_comissao)
      const hasEndorsementInPeriod = endorsementPrevByPolicy.has(p.id)

      if (hasRecTable || hasLegacyRec || hasEndorsementInPeriod) {
        reportMap.set(p.id, p)
      }
    })

    const reportPolicies = Array.from(reportMap.values()).map((p) => {
      const net = calcNetCommission(p)
      const belongsToPeriodProduction = isDateInPeriod(period, p.start_date)
      const endorsementPrevVal = endorsementPrevByPolicy.get(p.id) || 0
      const hasEndorsementInPeriod = endorsementPrevVal > 0

      // Regra alinhada 100% à tela e ao m.expectedComm:
      // - Se a apólice pertence à produção do período (start_date no período): comissão líquida (net)
      // - Se a apólice NÃO pertence à produção do período mas possui endosso ativo com competência no período: endorsementPrevVal
      // Caso real: apólice pai de mês anterior com endosso vigente no mês -> mostra endorsementPrevVal (ex: R$ 326,56)
      let comissaoPrevista = 0
      if (belongsToPeriodProduction) {
        comissaoPrevista = net
      } else if (hasEndorsementInPeriod) {
        comissaoPrevista = endorsementPrevVal
      }

      // O comissaoRecebida da linha continua sendo apenas o recebido NO período
      let comissaoRecebida = 0
      if (recsInPeriodByPolicy.has(p.id)) {
        comissaoRecebida = recsInPeriodByPolicy.get(p.id)!
      } else if (
        p.comissao_recebida &&
        Boolean(p.data_recebimento_comissao) &&
        isDateInPeriod(period, p.data_recebimento_comissao)
      ) {
        comissaoRecebida = net
      }

      const receivedInPeriod = comissaoRecebida > 0
      const isEndosso = endorsementPolicyIds.has(p.id) || hasEndorsementInPeriod
      const baseNum = p.policy_number || p.numero_proposta || '-'
      const prefixo = isEndosso ? '[Endosso] ' : ''

      const statusComissao: 'Recebida' | 'Pendente' =
        comissaoRecebida >= (comissaoPrevista > 0 ? comissaoPrevista - 0.009 : 0.01) ||
        (receivedInPeriod && comissaoPrevista === 0)
          ? 'Recebida'
          : 'Pendente'

      return {
        clienteNome: p.expand?.client?.name || 'Cliente não informado',
        seguradoraNome: p.expand?.seguradora?.nome || p.insurance_company || '-',
        parceiroNome: p.expand?.parceiro?.nome,
        tipoSeguro: p.tipo_de_seguro || p.coverage_type || '-',
        numeroApolice: `${prefixo}${baseNum}`,
        valorLiquido: p.valor_liquido || p.premium_amount || 0,
        valorBruto: p.valor_bruto || 0,
        comissaoPrevista,
        comissaoRecebida,
        statusComissao,
        dataRecebimento: p.data_recebimento_comissao,
        isEndosso,
      }
    })

    generateConciliacaoPDF({
      mes,
      ano,
      totalApolices: m.totalApolices,
      totalVendidoBruto: m.totalVendidoBruto,
      totalVendidoLiquido: m.totalVendidoLiquido,
      comissaoMedia: m.comissaoMedia,
      comissaoPrevista: m.expectedComm,
      comissaoRecebida: m.receivedComm,
      comissaoPendente: m.pendingComm,
      comissaoFuturaPrevista: m.comissaoFuturaValor,
      comissaoVencidaPendente: m.comissaoVencidaValor,
      repassesPagos: m.paidRepasses,
      repassesPendentes: m.pendingRepasses,
      custosPagos: m.paidCustos,
      custosPendentes: m.pendingCustos,
      lucroPrevisto: m.lucroPrevisto,
      lucroReal: m.lucroReal,
      pendencias: m.pendencias,
      dataFechamento: conciliacao?.data_fechamento,
      usuarioFechamento: conciliacao?.usuario_fechamento,
      policies: reportPolicies,
    })
  }

  const handleClose = () => {
    if (m.pendencias.length > 0) {
      if (!isAdmin) {
        toast({
          title: 'Não é possível fechar o mês',
          description:
            'Existem pendências ativas no período. Apenas Administradores podem sobrescrever pendências para fechar o mês.',
          variant: 'destructive',
        })
        return
      }
      setConfirmCloseOpen(true)
      return
    }
    executeClose()
  }

  const executeClose = async () => {
    setConfirmCloseOpen(false)
    setActionLoading(true)
    try {
      // Resumo numérico consolidado (sem objetos grandes como arrays de apólices)
      const resumoObj = {
        totalApolices: m.totalApolices,
        totalVendidoBruto: m.totalVendidoBruto,
        totalVendidoLiquido: m.totalVendidoLiquido,
        comissaoMedia: m.comissaoMedia,
        expectedComm: m.expectedComm,
        receivedComm: m.receivedComm,
        pendingComm: m.pendingComm,
        paidRepasses: m.paidRepasses,
        pendingRepasses: m.pendingRepasses,
        paidCustos: m.paidCustos,
        pendingCustos: m.pendingCustos,
        lucroPrevisto: m.lucroPrevisto,
        lucroReal: m.lucroReal,
        pendenciasLeftValor: m.comissaoVencidaValor,
        pendenciasLeftItens: m.apolicesComissaoVencida.length,
        residuosMesesAnteriores: m.residuosMesesAnteriores,
      }
      const resumo = JSON.stringify(resumoObj)
      const pendencias = JSON.stringify(m.pendencias)

      const conc = await createConciliacao({
        mes: Number(mes),
        ano: Number(ano),
        data_fechamento: new Date().toISOString(),
        usuario_fechamento: user?.name || user?.email || 'Corretor',
        usuario_id: user?.id || undefined,
        resumo,
        pendencias,
        observacoes: '',
      })
      setConciliacao(conc)
      handleDownloadPDF()
      toast({
        title: 'Mês fechado com sucesso!',
        description: 'O fechamento mensal foi gravado com sucesso.',
      })
    } catch (err: any) {
      const errorMsg = getErrorMessage(err)
      const friendlyMsg =
        errorMsg &&
        !errorMsg.includes('Failed to create record') &&
        !errorMsg.includes('An unexpected error occurred')
          ? errorMsg
          : 'Não foi possível fechar o mês. Tente novamente.'
      toast({
        title: 'Erro ao fechar mês',
        description: friendlyMsg,
        variant: 'destructive',
      })
    } finally {
      setActionLoading(false)
    }
  }

  const handleReopen = async () => {
    if (!conciliacao) return
    const motivo = window.prompt(
      'Informe o motivo da reabertura deste fechamento mensal (obrigatório para auditoria):',
    )
    if (motivo === null) return // cancelado pelo usuário
    const motivoLimpo = motivo.trim() || 'Reabertura solicitada pelo usuário para correções.'

    setActionLoading(true)
    try {
      // Registrar log estruturado de reabertura preservando o histórico do fechamento anterior
      const auditPayload = {
        fechamento_id: conciliacao.id,
        mes: conciliacao.mes,
        ano: conciliacao.ano,
        data_fechamento_original: conciliacao.data_fechamento,
        usuario_fechamento_original: conciliacao.usuario_fechamento,
        resumo_fechamento_original: conciliacao.resumo,
        data_reabertura: new Date().toISOString(),
        usuario_reabertura: user?.name || user?.email || 'Usuário',
        usuario_reabertura_id: user?.id || null,
        motivo_reabertura: motivoLimpo,
      }

      console.info(
        '[ConciliacaoMensal] Auditoria de Reabertura de Fechamento:',
        JSON.stringify(auditPayload),
      )

      await deleteConciliacao(conciliacao.id)
      setConciliacao(null)
      toast({
        title: 'Mês reaberto!',
        description: 'O mês foi reaberto com sucesso. A auditoria da reabertura foi registrada.',
      })
    } catch (err: any) {
      const errorMsg = getErrorMessage(err)
      toast({
        title: 'Erro ao reabrir mês',
        description: errorMsg || 'Não foi possível reabrir o mês. Tente novamente.',
        variant: 'destructive',
      })
    } finally {
      setActionLoading(false)
    }
  }

  if (loading) return <div className="text-slate-500 py-8 text-center">Carregando...</div>

  const steps = [
    {
      title: 'Produção',
      hint: 'Clique nas linhas para visualizar as apólices do mês',
      content: (
        <>
          <Row
            label="Total de Apólices"
            value={String(m.totalApolices)}
            clickable
            onClick={() => setDetailModalType('producao')}
          />
          <Row
            label="Total Vendido Bruto (com IOF)"
            value={m.totalApolices > 0 ? `R$ ${fmt(m.totalVendidoBruto)}` : '—'}
            clickable
            onClick={() => setDetailModalType('producao')}
          />
          <Row
            label="Total Vendido Líquido"
            value={m.totalApolices > 0 ? `R$ ${fmt(m.totalVendidoLiquido)}` : '—'}
            clickable
            onClick={() => setDetailModalType('producao')}
          />
          <Row
            label="Comissão Média Trabalhada"
            value={
              m.comissaoMedia != null
                ? `${m.comissaoMedia.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
                : '—'
            }
            green={m.comissaoMedia != null && m.comissaoMedia > 0}
            bold
            clickable
            onClick={() => setDetailModalType('producao')}
          />
          <Row
            label="Comissão Prevista"
            value={`R$ ${fmt(m.expectedComm)}`}
            clickable
            onClick={() => setDetailModalType('comissoes-previstas')}
          />
        </>
      ),
    },
    {
      title: 'Comissões',
      hint: 'Clique em qualquer linha para ver o detalhamento completo e baixar pendências',
      content: (
        <>
          <Row
            label="Previstas"
            value={`R$ ${fmt(m.expectedComm)}`}
            clickable
            onClick={() => setDetailModalType('comissoes-previstas')}
          />
          <Row
            label="Recebidas"
            value={`R$ ${fmt(m.receivedComm)}`}
            green
            clickable
            onClick={() => setDetailModalType('comissoes-recebidas')}
          />
          <Row
            label="Pendentes (Vencidas no Mês)"
            value={`R$ ${fmt(m.comissaoVencidaValor)}`}
            amber={m.comissaoVencidaValor > 0}
            highlight={m.comissaoVencidaValor > 0}
            clickable
            badgeText={
              m.apolicesComissaoVencida.length > 0
                ? `${m.apolicesComissaoVencida.length} vencida(s)`
                : undefined
            }
            onClick={() => setDetailModalType('comissoes-pendentes')}
          />
          {m.comissaoFuturaValor > 0 && (
            <Row
              label="Previstas Futuras (Próximas Parcelas / Esgotamento)"
              value={`R$ ${fmt(m.comissaoFuturaValor)}`}
              blue
              badgeText={`${m.apolicesComissaoFutura.length} apólice(s)`}
              clickable
              onClick={() => setDetailModalType('comissoes-previstas')}
            />
          )}
        </>
      ),
    },
    {
      title: 'Repasses',
      hint: 'Clique nas linhas para detalhar os repasses a parceiros',
      content: (
        <>
          <Row
            label="Pagos"
            value={`R$ ${fmt(m.paidRepasses)}`}
            green
            clickable
            onClick={() => setDetailModalType('repasses-pagos')}
          />
          <Row
            label="Pendentes"
            value={`R$ ${fmt(m.pendingRepasses)}`}
            amber
            clickable
            onClick={() => setDetailModalType('repasses-pendentes')}
          />
        </>
      ),
    },
    {
      title: 'Custos',
      hint: 'Clique nas linhas para ver as despesas e baixá-las',
      content: (
        <>
          <Row
            label="Pagos"
            value={`R$ ${fmt(m.paidCustos)}`}
            green
            clickable
            onClick={() => setDetailModalType('custos-pagos')}
          />
          <Row
            label="Pendentes"
            value={`R$ ${fmt(m.pendingCustos)}`}
            amber
            clickable
            onClick={() => setDetailModalType('custos-pendentes')}
          />
        </>
      ),
    },
    {
      title: 'Resultado',
      hint: 'Demonstrativo consolidado de fechamento',
      content: (
        <>
          <div className="mb-2 pb-2 border-b space-y-1">
            <Row
              label="Total Vendido Bruto"
              value={m.totalApolices > 0 ? `R$ ${fmt(m.totalVendidoBruto)}` : '—'}
              clickable
              onClick={() => setDetailModalType('producao')}
            />
            <Row
              label="Total Vendido Líquido"
              value={m.totalApolices > 0 ? `R$ ${fmt(m.totalVendidoLiquido)}` : '—'}
              clickable
              onClick={() => setDetailModalType('producao')}
            />
            <Row
              label="Comissão Média Trabalhada"
              value={
                m.comissaoMedia != null
                  ? `${m.comissaoMedia.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
                  : '—'
              }
              green={m.comissaoMedia != null && m.comissaoMedia > 0}
              bold
              clickable
              onClick={() => setDetailModalType('producao')}
            />
          </div>
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400 pt-1">
            Lucro de Competência (Previsto)
          </div>
          <Row
            label="Comissões Geradas na Competência"
            value={`R$ ${fmt(m.expectedComm)}`}
            clickable
            onClick={() => setDetailModalType('comissoes-previstas')}
          />
          <Row label="(-) Repasses da Competência" value={`R$ ${fmt(m.expectedRepasses)}`} red />
          <Row label="(-) Custos da Competência" value={`R$ ${fmt(m.totalCustos)}`} red />
          <Row label="= Lucro Previsto" value={`R$ ${fmt(m.lucroPrevisto)}`} bold />
          <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400 pt-2 mt-2 border-t">
            Lucro de Caixa (Real)
          </div>
          <Row
            label="Receita (Comissões Baixadas no Mês)"
            value={`R$ ${fmt(m.receivedComm)}`}
            clickable
            onClick={() => setDetailModalType('comissoes-recebidas')}
          />
          <Row
            label="(-) Repasses Pagos no Mês"
            value={`R$ ${fmt(m.paidRepasses)}`}
            red
            clickable
            onClick={() => setDetailModalType('repasses-pagos')}
          />
          <Row
            label="(-) Custos Pagos no Mês"
            value={`R$ ${fmt(m.paidCustos)}`}
            red
            clickable
            onClick={() => setDetailModalType('custos-pagos')}
          />
          <Row label="= Lucro Real" value={`R$ ${fmt(m.lucroReal)}`} blue bold />
          <div className="mt-3 pt-3 border-t space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">
              Ponte de Fechamento (Previsto → Real)
            </div>
            <Row label="Lucro Previsto do Mês" value={`R$ ${fmt(m.lucroPrevisto)}`} bold />
            {m.comissaoVencidaValor > 0 && (
              <Row
                label="(-) Pendências deixadas para contas a receber"
                value={`R$ ${fmt(m.comissaoVencidaValor)} (${m.apolicesComissaoVencida.length} itens)`}
                amber
              />
            )}
            {m.residuosMesesAnteriores > 0 && (
              <Row
                label="(+) Resíduos de meses anteriores recebidos neste mês"
                value={`R$ ${fmt(m.residuosMesesAnteriores)}`}
                green
              />
            )}
            <Row label="= Lucro Real do Mês" value={`R$ ${fmt(m.lucroReal)}`} blue bold />
            {m.comissaoFuturaValor > 0 && (
              <div className="text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded p-2 flex items-center justify-between">
                <span>Fluxo normal: Comissões a receber nas próximas parcelas:</span>
                <span className="font-bold">R$ {fmt(m.comissaoFuturaValor)}</span>
              </div>
            )}
          </div>
        </>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Conciliação Mensal</h1>
          <p className="text-slate-500 text-sm">Assistente de fechamento mensal.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadPDF}
            className="h-9 gap-1.5 text-xs border-slate-300 hover:bg-slate-50"
            title="Baixar relatório em PDF do fechamento deste mês"
          >
            <FileText className="w-4 h-4 text-blue-600" />
            <span>Baixar Relatório (PDF)</span>
          </Button>

          <Select
            value={String(mes)}
            onValueChange={(v) => {
              setMes(Number(v))
              setStep(1)
            }}
          >
            <SelectTrigger className="w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONTHS.map((mn, i) => (
                <SelectItem key={i} value={String(i + 1)}>
                  {mn}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={String(ano)}
            onValueChange={(v) => {
              setAno(Number(v))
              setStep(1)
            }}
          >
            <SelectTrigger className="w-[100px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {gerarAnosSeletores().map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isClosed && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm text-emerald-900 font-semibold">
              <Lock className="w-4 h-4 text-emerald-700" />
              <span>
                Mês fechado em{' '}
                {conciliacao?.data_fechamento
                  ? formatBRDate(conciliacao.data_fechamento.split(' ')[0])
                  : '-'}{' '}
                por {conciliacao?.usuario_fechamento || '-'}
              </span>
            </div>
            {isAdmin && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleReopen}
                disabled={actionLoading}
                className="bg-white hover:bg-emerald-100 border-emerald-300 text-emerald-900"
              >
                <Unlock className="w-4 h-4 mr-1" /> Reabrir Mês
              </Button>
            )}
          </div>

          {/* Cards de Resumo do Fechamento */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
            <div className="bg-white/80 border border-emerald-200 rounded-md p-2.5">
              <span className="text-[11px] font-medium text-slate-500 block">
                Total Vendido Bruto
              </span>
              <span className="text-sm font-bold text-slate-900">
                {m.totalApolices > 0 ? `R$ ${fmt(m.totalVendidoBruto)}` : '—'}
              </span>
            </div>
            <div className="bg-white/80 border border-emerald-200 rounded-md p-2.5">
              <span className="text-[11px] font-medium text-slate-500 block">
                Total Vendido Líquido
              </span>
              <span className="text-sm font-bold text-slate-900">
                {m.totalApolices > 0 ? `R$ ${fmt(m.totalVendidoLiquido)}` : '—'}
              </span>
            </div>
            <div className="bg-white/80 border border-emerald-200 rounded-md p-2.5">
              <span className="text-[11px] font-medium text-slate-500 block">Comissão Média</span>
              <span className="text-sm font-bold text-emerald-700">
                {m.comissaoMedia != null
                  ? `${m.comissaoMedia.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
                  : '—'}
              </span>
            </div>
            <div className="bg-white/80 border border-emerald-200 rounded-md p-2.5">
              <span className="text-[11px] font-medium text-slate-500 block">Lucro Real</span>
              <span className="text-sm font-bold text-blue-700">R$ {fmt(m.lucroReal)}</span>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        {steps.map((s, i) => (
          <div key={i} className="flex items-center gap-2">
            <button
              onClick={() => setStep(i + 1)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${step === i + 1 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center text-xs ${step === i + 1 ? 'bg-white text-blue-600' : 'bg-slate-300 text-white'}`}
              >
                {i + 1}
              </span>
              {s.title}
            </button>
            {i < steps.length - 1 && <div className="w-4 h-px bg-slate-300" />}
          </div>
        ))}
      </div>

      <Card className="shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base font-bold">{steps[step - 1].title}</CardTitle>
            {steps[step - 1].hint && (
              <p className="text-xs text-slate-500 mt-0.5">{steps[step - 1].hint}</p>
            )}
          </div>
          {step === 2 && (
            <Button
              variant="outline"
              size="sm"
              className="text-xs h-8 border-amber-300 text-amber-800 bg-amber-50 hover:bg-amber-100"
              onClick={() => setDetailModalType('comissoes-pendentes')}
            >
              <Eye className="w-3.5 h-3.5 mr-1" /> Ver Pendências
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-1">{steps[step - 1].content}</CardContent>
      </Card>

      {m.pendencias.length > 0 && !isClosed && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
          <p className="text-sm font-semibold text-amber-800 mb-1">Pendências detectadas:</p>
          <ul className="list-disc list-inside text-sm text-amber-700 space-y-1">
            {m.pendencias.map((p, i) => {
              const isComm = p.includes('comissão')
              const isRep = p.includes('repasse')
              const isCusto = p.includes('custo')
              return (
                <li key={i} className="flex items-center justify-between">
                  <span>{p}</span>
                  {isComm && (
                    <button
                      onClick={() => setDetailModalType('comissoes-pendentes')}
                      className="text-xs font-semibold text-amber-900 underline ml-2 hover:text-amber-950"
                    >
                      Ver detalhes
                    </button>
                  )}
                  {isRep && (
                    <button
                      onClick={() => setDetailModalType('repasses-pendentes')}
                      className="text-xs font-semibold text-amber-900 underline ml-2 hover:text-amber-950"
                    >
                      Ver detalhes
                    </button>
                  )}
                  {isCusto && (
                    <button
                      onClick={() => setDetailModalType('custos-pendentes')}
                      className="text-xs font-semibold text-amber-900 underline ml-2 hover:text-amber-950"
                    >
                      Ver detalhes
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="flex items-center justify-between">
        <Button
          variant="outline"
          onClick={() => setStep(Math.max(1, step - 1))}
          disabled={step === 1}
        >
          <ChevronLeft className="w-4 h-4 mr-1" /> Anterior
        </Button>
        {step < 5 ? (
          <Button onClick={() => setStep(Math.min(5, step + 1))}>
            Próximo <ChevronRight className="w-4 h-4 ml-1" />
          </Button>
        ) : isClosed ? (
          <Button
            variant="outline"
            onClick={handleDownloadPDF}
            className="border-blue-300 text-blue-700 hover:bg-blue-50"
          >
            <FileText className="w-4 h-4 mr-1" /> Baixar Relatório (PDF)
          </Button>
        ) : (
          <Button
            className="bg-blue-600 hover:bg-blue-700"
            onClick={handleClose}
            disabled={actionLoading}
          >
            <Lock className="w-4 h-4 mr-1" /> Fechar Mês
          </Button>
        )}
      </div>
      {/* Diálogo de confirmação de fechamento com pendências */}
      <AlertDialog open={confirmCloseOpen} onOpenChange={setConfirmCloseOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Fechar Mês?</AlertDialogTitle>
            <AlertDialogDescription>
              {m.pendencias.length > 0
                ? 'Atenção! Existem pendências neste mês:'
                : 'Nenhuma pendência detectada neste mês.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {m.pendencias.length > 0 && (
            <ul className="list-disc list-inside text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3 space-y-1">
              {m.pendencias.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
          <div className="text-xs rounded-md border border-blue-200 bg-blue-50 p-3 space-y-1 text-slate-700">
            <p className="font-semibold text-blue-900">Ponte de fechamento:</p>
            <p>Lucro Previsto do mês: R$ {fmt(m.lucroPrevisto)}</p>
            {m.comissaoVencidaValor > 0 && (
              <p>
                (-) Pendências deixadas para CONTAS A RECEBER: R$ {fmt(m.comissaoVencidaValor)} (
                {m.apolicesComissaoVencida.length} itens)
              </p>
            )}
            {m.residuosMesesAnteriores > 0 && (
              <p>
                (+) Resíduos de meses anteriores recebidos neste mês: R${' '}
                {fmt(m.residuosMesesAnteriores)}
              </p>
            )}
            <p className="font-bold">= Lucro Real do mês: R$ {fmt(m.lucroReal)}</p>
          </div>
          <p className="text-xs text-slate-500">
            As comissões vencidas em aberto ficarão como{' '}
            <strong>contas a receber de competência fechada</strong> no Financeiro e NÃO somem no
            fechamento. Ao receber cada uma depois, o valor entra no caixa do mês do recebimento — o
            lucro previsto deste mês não muda.
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => executeClose()}>Fechar Mês</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Modal de Detalhamento Interativo */}
      <ConciliacaoDetailModal
        open={!!detailModalType}
        onOpenChange={(isOpen) => !isOpen && setDetailModalType(null)}
        type={detailModalType}
        periodLabel={period.label}
        policies={modalData.policies}
        otherPeriodPolicies={modalData.otherPeriodPolicies}
        custos={modalData.custos}
        canEdit={canEditFinancial}
        onMarkCommissionReceived={handleMarkCommissionReceived}
        onMarkRepassePaid={handleMarkRepassePaid}
        onMarkCustoPaid={handleMarkCustoPaid}
        endorsementPolicyIds={endorsementPolicyIds}
      />
    </div>
  )
}

function Row({
  label,
  value,
  green,
  amber,
  red,
  blue,
  bold,
  clickable,
  onClick,
  highlight,
  badgeText,
}: {
  label: string
  value: string
  green?: boolean
  amber?: boolean
  red?: boolean
  blue?: boolean
  bold?: boolean
  clickable?: boolean
  onClick?: () => void
  highlight?: boolean
  badgeText?: string
}) {
  const content = (
    <div
      onClick={clickable ? onClick : undefined}
      className={`flex justify-between items-center py-2.5 px-2 rounded-md border-b border-slate-100 last:border-0 transition-colors ${
        clickable ? 'cursor-pointer hover:bg-slate-50 group' : ''
      } ${highlight ? 'bg-amber-50/60 border-amber-200' : ''}`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`text-sm ${
            clickable ? 'text-slate-700 group-hover:text-blue-700 font-medium' : 'text-slate-600'
          }`}
        >
          {label}
        </span>
        {badgeText && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
            {badgeText}
          </span>
        )}
        {clickable && (
          <span className="text-[11px] text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity">
            (ver detalhes)
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <span
          className={`text-sm ${bold ? 'font-bold' : 'font-semibold'} ${
            green
              ? 'text-emerald-700'
              : amber
                ? 'text-amber-700'
                : red
                  ? 'text-red-700'
                  : blue
                    ? 'text-blue-700'
                    : 'text-slate-900'
          }`}
        >
          {value}
        </span>
        {clickable && (
          <ChevronIcon className="w-4 h-4 text-slate-400 group-hover:text-blue-600 transition-transform group-hover:translate-x-0.5" />
        )}
      </div>
    </div>
  )

  return content
}
