import { useMemo } from 'react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { TableProperties, Package, Building2 } from 'lucide-react'
import { Policy } from '@/types'
import { apoliceEhDaOferta } from '@/lib/cross-sell-ofertas'
import { PeriodoSelecionado, descricaoPeriodo, dataVigenciaApolice } from '@/lib/dashboard-periodo'

interface ResumoPeriodoProps {
  policies: Policy[]
  periodo: PeriodoSelecionado
  formatValue: (v: number) => string
}

interface LinhaQuebra {
  nome: string
  count: number
  premio: number
}

/**
 * "Resumo do período": análise detalhada das vendas do recorte selecionado
 * (mês específico ou ano inteiro), por início de vigência — mesma regra do
 * gráfico. Consórcio fica FORA (mesma regra do card "Total de Apólices",
 * apoliceEhDaOferta(p, 'consorcio')).
 */
export function ResumoPeriodo({ policies, periodo, formatValue }: ResumoPeriodoProps) {
  const resumo = useMemo(() => {
    const recorte =
      periodo.modo === 'mes'
        ? `${periodo.ano}-${String(periodo.mes).padStart(2, '0')}`
        : periodo.modo === 'ano'
          ? String(periodo.ano)
          : null
    if (!recorte) return null

    const emPeriodo = policies.filter((p) => {
      if (apoliceEhDaOferta(p, 'consorcio')) return false
      const data = dataVigenciaApolice(p)
      return !!data && data.slice(0, recorte.length) === recorte
    })

    const produtoMap = new Map<string, LinhaQuebra>()
    const seguradoraMap = new Map<string, LinhaQuebra>()
    let premioTotal = 0

    for (const p of emPeriodo) {
      const premio = p.premium_amount || 0
      premioTotal += premio

      const produto = (p.tipo_de_seguro || p.coverage_type || '').trim() || 'Não informado'
      const prod = produtoMap.get(produto) || { nome: produto, count: 0, premio: 0 }
      prod.count++
      prod.premio += premio
      produtoMap.set(produto, prod)

      const nomeSeg = p.expand?.seguradora?.nome || p.insurance_company || 'Não informada'
      const seg = seguradoraMap.get(nomeSeg) || { nome: nomeSeg, count: 0, premio: 0 }
      seg.count++
      seg.premio += premio
      seguradoraMap.set(nomeSeg, seg)
    }

    const porProduto = [...produtoMap.values()].sort(
      (a, b) => b.count - a.count || b.premio - a.premio,
    )
    const porSeguradora = [...seguradoraMap.values()].sort(
      (a, b) => b.premio - a.premio || b.count - a.count,
    )

    return {
      total: emPeriodo.length,
      premioTotal,
      ticketMedio: emPeriodo.length > 0 ? premioTotal / emPeriodo.length : 0,
      porProduto,
      porSeguradora,
    }
  }, [policies, periodo])

  if (!resumo) return null // modo "Últimos 12 meses": mantém como está

  const titulo =
    periodo.modo === 'mes'
      ? `Resumo do mês · ${descricaoPeriodo(periodo)}`
      : `Resumo do ano · ${descricaoPeriodo(periodo)}`

  return (
    <Card className="shadow-sm">
      <CardHeader className="flex flex-row items-center gap-2">
        <TableProperties className="w-5 h-5 text-blue-600" />
        <CardTitle className="text-base font-bold text-slate-800">{titulo}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Destaques numéricos */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div
            className="rounded-lg border bg-slate-50 p-3 text-center"
            role="group"
            aria-label="Total de apólices vendidas no período"
          >
            <p className="text-2xl font-bold text-slate-900">{resumo.total}</p>
            <Badge variant="outline" className="mt-1 text-[10px] font-medium">
              Apólices vendidas
            </Badge>
          </div>
          <div
            className="rounded-lg border bg-slate-50 p-3 text-center"
            role="group"
            aria-label="Valor total vendido no período"
          >
            <p className="text-2xl font-bold text-emerald-700">{formatValue(resumo.premioTotal)}</p>
            <Badge variant="outline" className="mt-1 text-[10px] font-medium">
              Valor total vendido
            </Badge>
          </div>
          <div
            className="rounded-lg border bg-slate-50 p-3 text-center col-span-2 sm:col-span-1"
            role="group"
            aria-label="Ticket médio por apólice no período"
          >
            <p className="text-2xl font-bold text-amber-700">
              {resumo.total > 0 ? formatValue(resumo.ticketMedio) : '—'}
            </p>
            <Badge variant="outline" className="mt-1 text-[10px] font-medium">
              Ticket médio
            </Badge>
          </div>
        </div>

        {/* Quebra por produto/ramo */}
        <div>
          <h4 className="text-sm font-semibold text-slate-700 flex items-center gap-2 mb-2">
            <Package className="w-4 h-4 text-violet-600" />
            Vendas por Produto/Ramo
          </h4>
          {resumo.porProduto.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma apólice vendida no período.</p>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Produto/Ramo</TableHead>
                    <TableHead className="text-right">Qtd.</TableHead>
                    <TableHead className="text-right">Valor total (prêmio)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {resumo.porProduto.map((linha) => (
                    <TableRow key={linha.nome}>
                      <TableCell className="font-medium">{linha.nome}</TableCell>
                      <TableCell className="text-right">{linha.count}</TableCell>
                      <TableCell className="text-right">{formatValue(linha.premio)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-slate-50 font-semibold">
                    <TableCell>Total</TableCell>
                    <TableCell className="text-right">{resumo.total}</TableCell>
                    <TableCell className="text-right">{formatValue(resumo.premioTotal)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </div>

        {/* Quebra por seguradora */}
        <div>
          <h4 className="text-sm font-semibold text-slate-700 flex items-center gap-2 mb-2">
            <Building2 className="w-4 h-4 text-emerald-600" />
            Vendas por Seguradora
          </h4>
          {resumo.porSeguradora.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhuma apólice vendida no período.</p>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Seguradora</TableHead>
                    <TableHead className="text-right">Qtd.</TableHead>
                    <TableHead className="text-right">Valor total (prêmio)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {resumo.porSeguradora.map((linha) => (
                    <TableRow key={linha.nome}>
                      <TableCell className="font-medium">{linha.nome}</TableCell>
                      <TableCell className="text-right">{linha.count}</TableCell>
                      <TableCell className="text-right">{formatValue(linha.premio)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-slate-50 font-semibold">
                    <TableCell>Total</TableCell>
                    <TableCell className="text-right">{resumo.total}</TableCell>
                    <TableCell className="text-right">{formatValue(resumo.premioTotal)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
