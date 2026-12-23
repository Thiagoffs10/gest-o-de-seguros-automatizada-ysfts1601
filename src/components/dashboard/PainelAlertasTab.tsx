import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  BellOff,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileWarning,
  RefreshCw,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  SistemaAlerta,
  getSistemaAlertas,
  resolverSistemaAlerta,
} from '@/services/importacao/sistema-alertas'
import { getComissaoRecebimentos } from '@/services/comissao-recebimentos'
import { getAllComissoesPrevistas } from '@/services/modelos-comissao'
import { computePendenciasComissao60 } from '@/lib/financial-calcs'
import { Policy, ComissaoRecebimento, ComissaoPrevista } from '@/types'
import { formatCurrency } from '@/lib/utils'
import { formatBRDate } from '@/lib/date-filter'
import { useToast } from '@/hooks/use-toast'

type FiltroCategoria = 'todos' | 'sistema' | 'comissao60' | 'renovacao' | 'extrato'

const TIPOS_EXTRATO = [
  'CHECKSUM_DIVERGENTE',
  'VALOR_DIVERGENTE',
  'COMISSAO_JA_BAIXADA',
  'SEM_PREVISAO',
]

const categoriaDoAlerta = (a: SistemaAlerta): Exclude<FiltroCategoria, 'todos'> => {
  if (TIPOS_EXTRATO.includes(a.tipo)) return 'extrato'
  if (a.modulo === 'FINANCEIRO') return 'comissao60'
  if (a.modulo === 'APOLICES') return 'renovacao'
  return 'sistema'
}

const NIVEL_STYLES: Record<string, { label: string; className: string }> = {
  CRITICO: {
    label: 'Crítico',
    className: 'bg-rose-100 text-rose-800 border-rose-200',
  },
  ALERTA: {
    label: 'Alerta',
    className: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  INFO: {
    label: 'Info',
    className: 'bg-blue-100 text-blue-800 border-blue-200',
  },
}

interface PainelAlertasTabProps {
  policies: Policy[]
  loading: boolean
}

export function PainelAlertasTab({ policies, loading: policiesLoading }: PainelAlertasTabProps) {
  const navigate = useNavigate()
  const { toast } = useToast()
  const [alertas, setAlertas] = useState<SistemaAlerta[]>([])
  const [recebimentos, setRecebimentos] = useState<ComissaoRecebimento[]>([])
  const [previstas, setPrevistas] = useState<ComissaoPrevista[]>([])
  const [loading, setLoading] = useState(true)
  const [filtro, setFiltro] = useState<FiltroCategoria>('todos')

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const [alertasData, recs, prevs] = await Promise.all([
        getSistemaAlertas().catch(() => [] as SistemaAlerta[]),
        getComissaoRecebimentos().catch(() => [] as ComissaoRecebimento[]),
        getAllComissoesPrevistas().catch(() => [] as ComissaoPrevista[]),
      ])
      setAlertas(alertasData)
      setRecebimentos(recs)
      setPrevistas(prevs)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const pendencias60 = useMemo(
    () => computePendenciasComissao60(policies, recebimentos, previstas),
    [policies, recebimentos, previstas],
  )

  const renovacoesProximas = useMemo(() => {
    const hojeStr = new Date().toISOString().split('T')[0]
    const em30 = new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]
    return policies
      .filter((p) => {
        if (p.status !== 'Ativa' || !p.end_date) return false
        const end = p.end_date.split('T')[0].split(' ')[0]
        return end >= hojeStr && end <= em30
      })
      .sort((a, b) => (a.end_date || '').localeCompare(b.end_date || ''))
  }, [policies])

  const alertasExtrato = useMemo(
    () => alertas.filter((a) => categoriaDoAlerta(a) === 'extrato'),
    [alertas],
  )

  const contagens = useMemo(
    () => ({
      sistema: alertas.filter((a) => categoriaDoAlerta(a) === 'sistema').length,
      comissao60: pendencias60.countApolices,
      renovacao: renovacoesProximas.length,
      extrato: alertasExtrato.length,
    }),
    [alertas, pendencias60.countApolices, renovacoesProximas.length, alertasExtrato.length],
  )

  const totalAlertas =
    contagens.sistema + contagens.comissao60 + contagens.renovacao + contagens.extrato

  const handleResolver = async (alerta: SistemaAlerta) => {
    const ok = await resolverSistemaAlerta(alerta.id)
    if (ok) {
      toast({ title: 'Alerta resolvido', description: 'O alerta foi marcado como resolvido.' })
      setAlertas((prev) => prev.filter((a) => a.id !== alerta.id))
    } else {
      toast({
        title: 'Erro ao resolver',
        description: 'Não foi possível resolver o alerta. Tente novamente.',
        variant: 'destructive',
      })
    }
  }

  const isLoading = loading || policiesLoading

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Resumo de contagem por categoria + filtro */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" className="text-xs py-1.5 px-3">
            {contagens.sistema} sistema
          </Badge>
          <Badge variant="outline" className="text-xs py-1.5 px-3 border-rose-200 text-rose-700">
            {contagens.comissao60} comissão +60 dias
          </Badge>
          <Badge variant="outline" className="text-xs py-1.5 px-3 border-amber-200 text-amber-700">
            {contagens.renovacao} renovações próximas
          </Badge>
          <Badge variant="outline" className="text-xs py-1.5 px-3 border-blue-200 text-blue-700">
            {contagens.extrato} divergências de extrato
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <Select value={filtro} onValueChange={(v) => setFiltro(v as FiltroCategoria)}>
            <SelectTrigger className="w-[220px] h-9 text-xs" aria-label="Filtrar alertas por tipo">
              <SelectValue placeholder="Filtrar" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos ({totalAlertas})</SelectItem>
              <SelectItem value="sistema">Sistema ({contagens.sistema})</SelectItem>
              <SelectItem value="comissao60">Comissão +60 dias ({contagens.comissao60})</SelectItem>
              <SelectItem value="renovacao">Renovações próximas ({contagens.renovacao})</SelectItem>
              <SelectItem value="extrato">Divergências de extrato ({contagens.extrato})</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={carregar} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        </div>
      </div>

      {/* COMISSÕES +60 DIAS */}
      {(filtro === 'todos' || filtro === 'comissao60') && (
        <Card
          className={`shadow-sm ${contagens.comissao60 > 0 ? 'border-rose-200' : 'opacity-70'}`}
        >
          <CardHeader className="flex flex-row items-center gap-2 pb-3">
            <Clock className="w-5 h-5 text-rose-600" />
            <CardTitle className="text-base font-bold text-slate-800">
              Comissões sem baixa há mais de 60 dias
            </CardTitle>
            <Badge
              variant="outline"
              className="ml-auto text-xs border-rose-200 text-rose-700 font-semibold"
            >
              {contagens.comissao60} {contagens.comissao60 === 1 ? 'apólice' : 'apólices'} · R${' '}
              {formatCurrency(pendencias60.totalValorPendente)}
            </Badge>
          </CardHeader>
          <CardContent>
            {contagens.comissao60 === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                titulo="Nenhuma comissão pendente"
                descricao="Todas as comissões tiveram baixa registrada dentro do prazo de 60 dias."
              />
            ) : (
              <div className="space-y-2">
                {pendencias60.itens.map((item) => (
                  <div
                    key={item.policy.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-rose-100 bg-rose-50/40 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {item.policy.expand?.client?.name || 'Cliente não identificado'}
                        <span className="text-xs text-slate-500 font-normal">
                          {' '}
                          · Apólice{' '}
                          {item.policy.policy_number || item.policy.numero_proposta || '-'}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500">
                        Ref.:{' '}
                        {item.origemReferencia === 'ultimo_recebimento'
                          ? `última baixa ${formatBRDate(item.dataReferencia)}`
                          : item.origemReferencia === 'competencia'
                            ? `competência ${item.competenciaSugerida || item.dataReferencia}`
                            : item.origemReferencia === 'start_date'
                              ? `início de vigência ${formatBRDate(item.dataReferencia)}`
                              : `cadastro ${formatBRDate(item.dataReferencia)}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <Badge
                        className={`text-[10px] font-bold ${
                          item.diasParados > 90 ? 'bg-rose-600' : 'bg-amber-500'
                        } text-white`}
                      >
                        {item.diasParados} dias
                      </Badge>
                      <span className="font-bold text-rose-700">
                        R$ {formatCurrency(item.saldoPendente)}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => navigate(`/apolices/${item.policy.id}`)}
                      >
                        Ver
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* RENOVAÇÕES PRÓXIMAS */}
      {(filtro === 'todos' || filtro === 'renovacao') && (
        <Card
          className={`shadow-sm ${contagens.renovacao > 0 ? 'border-amber-200' : 'opacity-70'}`}
        >
          <CardHeader className="flex flex-row items-center gap-2 pb-3">
            <CalendarClock className="w-5 h-5 text-amber-600" />
            <CardTitle className="text-base font-bold text-slate-800">
              Renovações próximas (30 dias)
            </CardTitle>
            <Badge
              variant="outline"
              className="ml-auto text-xs border-amber-200 text-amber-700 font-semibold"
            >
              {contagens.renovacao} {contagens.renovacao === 1 ? 'apólice' : 'apólices'}
            </Badge>
          </CardHeader>
          <CardContent>
            {contagens.renovacao === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                titulo="Nenhuma renovação nos próximos 30 dias"
                descricao="Nenhuma apólice ativa vence nos próximos 30 dias."
              />
            ) : (
              <div className="space-y-2">
                {renovacoesProximas.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-amber-100 bg-amber-50/40 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {p.expand?.client?.name || 'Cliente não identificado'}
                        <span className="text-xs text-slate-500 font-normal">
                          {' '}
                          · {p.expand?.seguradora?.nome || p.insurance_company || '-'}
                        </span>
                      </p>
                      <p className="text-xs text-slate-500">
                        Apólice {p.policy_number || p.numero_proposta || '-'} ·{' '}
                        {p.tipo_de_seguro || p.coverage_type || '-'}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs text-slate-600">
                        Vence em <strong>{formatBRDate(p.end_date)}</strong>
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => navigate(`/apolices/${p.id}`)}
                      >
                        Ver
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* DIVERGÊNCIAS DE EXTRATO + OUTROS ALERTAS DO SISTEMA */}
      {(filtro === 'todos' || filtro === 'extrato' || filtro === 'sistema') && (
        <Card className="shadow-sm">
          <CardHeader className="flex flex-row items-center gap-2 pb-3">
            <FileWarning className="w-5 h-5 text-blue-600" />
            <CardTitle className="text-base font-bold text-slate-800">
              Divergências de extrato e inconsistências registradas
            </CardTitle>
            <Badge variant="outline" className="ml-auto text-xs font-semibold">
              {alertas.length}
            </Badge>
          </CardHeader>
          <CardContent>
            {alertas.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                titulo="Nenhum alerta registrado"
                descricao="Nenhuma divergência de extrato ou inconsistência pendente."
              />
            ) : (
              <div className="space-y-2">
                {alertas
                  .filter((a) => (filtro === 'todos' ? true : categoriaDoAlerta(a) === filtro))
                  .map((alerta) => {
                    const nivel = NIVEL_STYLES[alerta.nivel] || NIVEL_STYLES.INFO
                    return (
                      <div
                        key={alerta.id}
                        className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 p-3 rounded-lg border bg-white text-sm"
                      >
                        <div className="flex items-start gap-2">
                          <AlertCircle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900">{alerta.titulo}</span>
                              <Badge variant="outline" className={`text-[10px] ${nivel.className}`}>
                                {nivel.label}
                              </Badge>
                              <Badge variant="outline" className="text-[10px]">
                                {alerta.modulo}
                              </Badge>
                              <Badge variant="outline" className="text-[10px]">
                                {alerta.tipo.replace(/_/g, ' ')}
                              </Badge>
                              {alerta.created && (
                                <span className="text-[10px] text-slate-400">
                                  {formatBRDate(alerta.created)}
                                </span>
                              )}
                            </div>
                            <p className="text-slate-600 mt-0.5">{alerta.motivo}</p>
                            {alerta.acao_sugerida && (
                              <p className="text-slate-500 italic text-xs mt-0.5">
                                Sugestão: {alerta.acao_sugerida}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
                          {alerta.referencia_id && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => navigate(`/apolices/${alerta.referencia_id}`)}
                            >
                              Ver apólice
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-slate-600 hover:text-emerald-700 hover:bg-emerald-50"
                            onClick={() => handleResolver(alerta)}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                            Dispensar
                          </Button>
                        </div>
                      </div>
                    )
                  })}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function EmptyState({
  icon: Icon,
  titulo,
  descricao,
}: {
  icon: React.ComponentType<{ className?: string }>
  titulo: string
  descricao: string
}) {
  return (
    <div className="flex flex-col items-center justify-center py-8 text-center">
      <BellOff className="w-10 h-10 text-slate-300 mb-2" />
      <p className="text-sm font-semibold text-slate-700">{titulo}</p>
      <p className="text-xs text-slate-500 mt-0.5 max-w-sm">{descricao}</p>
    </div>
  )
}
