import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Users, FileCheck, Target, BarChart3, TrendingUp } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Client, Policy } from '@/types'
import { apoliceEhDaOferta, computeOportunidadeCarteira } from '@/lib/cross-sell-ofertas'
import {
  PeriodoSelecionado,
  contarProducaoPorPeriodo,
  descricaoPeriodo,
  periodoPadrao,
} from '@/lib/dashboard-periodo'
import { PeriodoProducaoFiltro } from '@/components/dashboard/PeriodoProducaoFiltro'
import { ResumoPeriodo } from '@/components/dashboard/ResumoPeriodo'

interface VisaoGeralTabProps {
  clients: Client[]
  policies: Policy[]
  loading: boolean
  formatValue: (v: number) => string
}

export function VisaoGeralTab({ clients, policies, loading, formatValue }: VisaoGeralTabProps) {
  // Consórcio é financiamento (cota), não apólice de vigência anual — fica fora do card
  // "Total de Apólices" (decisão do usuário). Os demais cards/gráficos não mudam.
  const apolicesCard = useMemo(
    () => policies.filter((p) => !apoliceEhDaOferta(p, 'consorcio')),
    [policies],
  )
  const activePolicies = useMemo(
    () => apolicesCard.filter((p) => p.status === 'Ativa'),
    [apolicesCard],
  )

  const oportunidades = useMemo(
    () => computeOportunidadeCarteira(clients, policies),
    [clients, policies],
  )

  /** Apólices por seguradora (todas as apólices da org) */
  const apolicesPorSeguradora = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of policies) {
      const nome = p.expand?.seguradora?.nome || p.insurance_company || 'Não informada'
      counts.set(nome, (counts.get(nome) || 0) + 1)
    }
    return Array.from(counts.entries())
      .map(([nome, count]) => ({ nome, count }))
      .sort((a, b) => b.count - a.count)
  }, [policies])

  // Período da produção (vendas): padrão = últimos 12 meses. Consórcio fica fora, como no card de total.
  const [periodo, setPeriodo] = useState<PeriodoSelecionado>(() => periodoPadrao())

  /** Vendas por início de vigência no período selecionado (mês, ano ou dia do mês) */
  const serieVendas = useMemo(
    () => contarProducaoPorPeriodo(apolicesCard, periodo),
    [apolicesCard, periodo],
  )
  const vendasPorMes = serieVendas.buckets
  const totalVendas12m = vendasPorMes.reduce((s, b) => s + b.count, 0)
  const tituloPeriodo = descricaoPeriodo(periodo)
  // No modo "Ano + mês" o gráfico diário não ajuda na análise (feedback do usuário):
  // a leitura do mês fica no card "Resumo do período", então o gráfico fica de fora.
  const mostrarGraficoVendas = serieVendas.granularidade !== 'dia'

  const premioCarteira = useMemo(
    () => activePolicies.reduce((s, p) => s + (p.premium_amount || 0), 0),
    [activePolicies],
  )

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-xl" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Cards principais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link
          to="/clientes"
          className="group block rounded-xl border bg-card shadow-sm hover:border-blue-400 hover:shadow-md transition-all focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <Card className="border-0 shadow-none">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-slate-600 group-hover:text-blue-600 transition-colors">
                Total de Clientes
              </CardTitle>
              <Users className="w-5 h-5 text-blue-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-slate-900">{clients.length}</div>
              <p className="text-xs text-slate-500 mt-1">Segurados cadastrados · Ver clientes →</p>
            </CardContent>
          </Card>
        </Link>

        <Link
          to="/apolices"
          className="group block rounded-xl border bg-card shadow-sm hover:border-emerald-400 hover:shadow-md transition-all focus-visible:outline-2 focus-visible:outline-emerald-600"
        >
          <Card className="border-0 shadow-none">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-slate-600 group-hover:text-emerald-600 transition-colors">
                Total de Apólices
              </CardTitle>
              <FileCheck className="w-5 h-5 text-emerald-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-slate-900">{apolicesCard.length}</div>
              <p className="text-xs text-slate-500 mt-1">
                {activePolicies.length} ativa(s) · Prêmio {formatValue(premioCarteira)} · Ver
                apólices →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link
          to="/pipeline"
          className="group block rounded-xl border bg-card shadow-sm hover:border-violet-400 hover:shadow-md transition-all focus-visible:outline-2 focus-visible:outline-violet-600"
        >
          <Card className="border-0 shadow-none">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-slate-600 group-hover:text-violet-700 transition-colors">
                Oportunidade de Carteira
              </CardTitle>
              <Target className="w-5 h-5 text-violet-600" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-violet-700">
                {oportunidades.clientesComOportunidade}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                de {oportunidades.totalClientes} clientes sem ao menos uma oferta · Pipeline →
              </p>
            </CardContent>
          </Card>
        </Link>

        <Card className="shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-slate-600">Vendas (12 meses)</CardTitle>
            <TrendingUp className="w-5 h-5 text-amber-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-700">{totalVendas12m}</div>
            <p className="text-xs text-slate-500 mt-1">Apólices emitidas nos últimos 12 meses</p>
          </CardContent>
        </Card>
      </div>

      {/* Oportunidade por produto faltante */}
      <Card className="shadow-sm">
        <CardHeader className="flex flex-row items-center gap-2">
          <Target className="w-5 h-5 text-violet-600" />
          <CardTitle className="text-base font-bold text-slate-800">
            Oportunidade de Carteira por Produto
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-slate-500 mb-3">
            Contagem de clientes que NÃO possuem apólice <strong>ativa</strong> em cada oferta
            (cross-sell: Saúde, Consórcio, Equipamentos/celular e Residencial).
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {oportunidades.porProduto.map((prod) => (
              <div
                key={prod.chave}
                className="rounded-lg border bg-slate-50 p-3 text-center"
                role="group"
                aria-label={`Clientes sem ${prod.label}`}
              >
                <p className="text-2xl font-bold text-slate-900">{prod.count}</p>
                <Badge variant="outline" className="mt-1 text-[10px] font-medium">
                  {prod.label}
                </Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Gráficos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-4 shadow-sm">
          <div className="flex flex-col gap-3 mb-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-blue-600" />
                {periodo.modo === 'ultimos12'
                  ? 'Vendas por Mês (últimos 12 meses)'
                  : serieVendas.granularidade === 'dia'
                    ? `Vendas por Dia · ${tituloPeriodo}`
                    : `Vendas por Mês · ${tituloPeriodo}`}
              </h3>
              <span className="text-xs text-slate-500">
                {totalVendas12m} apólice(s) · início de vigência
              </span>
            </div>
            <PeriodoProducaoFiltro periodo={periodo} onChange={setPeriodo} />
          </div>
          {mostrarGraficoVendas && (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={vendasPorMes} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" stroke="#64748b" fontSize={11} />
                  <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    formatter={(value: number | string) => [`${value} apólice(s)`, 'Emitidas']}
                  />
                  <Bar dataKey="count" fill="#2563eb" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-4 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-emerald-600" />
              Apólices por Seguradora
            </h3>
            <span className="text-xs text-slate-500">
              {apolicesPorSeguradora.length} seguradora(s)
            </span>
          </div>
          <div className="h-64">
            {apolicesPorSeguradora.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                Nenhuma apólice cadastrada.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={apolicesPorSeguradora.slice(0, 10)}
                  layout="vertical"
                  margin={{ top: 4, right: 16, bottom: 0, left: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis type="number" stroke="#64748b" fontSize={11} allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="nome"
                    stroke="#64748b"
                    fontSize={11}
                    width={110}
                  />
                  <Tooltip
                    formatter={(value: number | string) => [`${value} apólice(s)`, 'Total']}
                  />
                  <Bar dataKey="count" fill="#10b981" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      {/* Resumo do período (mês específico ou ano inteiro): quebra por produto e seguradora */}
      <ResumoPeriodo policies={apolicesCard} periodo={periodo} formatValue={formatValue} />
    </div>
  )
}
