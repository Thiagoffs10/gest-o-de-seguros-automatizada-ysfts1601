import { CalendarRange } from 'lucide-react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  MESES_LONGOS,
  PeriodoModo,
  PeriodoSelecionado,
  anosDoPeriodo,
} from '@/lib/dashboard-periodo'

interface PeriodoProducaoFiltroProps {
  periodo: PeriodoSelecionado
  onChange: (periodo: PeriodoSelecionado) => void
}

/** Seletor de período da produção: últimos 12 meses, ano inteiro ou mês (de um ano). */
export function PeriodoProducaoFiltro({ periodo, onChange }: PeriodoProducaoFiltroProps) {
  const anos = anosDoPeriodo()

  const trocarModo = (modo: PeriodoModo) => onChange({ ...periodo, modo })

  return (
    <div className="flex flex-col sm:flex-row sm:items-end gap-3 flex-wrap">
      <div className="flex items-center gap-2 text-sm font-medium text-slate-700 sm:pb-2">
        <CalendarRange className="w-4 h-4 text-slate-500" aria-hidden="true" />
        Produção por período
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="periodo-producao-modo" className="text-xs text-slate-600">
          Tipo de período
        </Label>
        <Select value={periodo.modo} onValueChange={(v) => trocarModo(v as PeriodoModo)}>
          <SelectTrigger id="periodo-producao-modo" className="w-full sm:w-48 bg-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ultimos12">Últimos 12 meses</SelectItem>
            <SelectItem value="ano">Ano inteiro</SelectItem>
            <SelectItem value="mes">Mês específico</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {periodo.modo !== 'ultimos12' && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="periodo-producao-ano" className="text-xs text-slate-600">
            Ano
          </Label>
          <Select
            value={String(periodo.ano)}
            onValueChange={(v) => onChange({ ...periodo, ano: Number(v) })}
          >
            <SelectTrigger id="periodo-producao-ano" className="w-full sm:w-32 bg-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {anos.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {periodo.modo === 'mes' && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="periodo-producao-mes" className="text-xs text-slate-600">
            Mês
          </Label>
          <Select
            value={String(periodo.mes)}
            onValueChange={(v) => onChange({ ...periodo, mes: Number(v) })}
          >
            <SelectTrigger id="periodo-producao-mes" className="w-full sm:w-44 bg-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MESES_LONGOS.map((nome, i) => (
                <SelectItem key={nome} value={String(i + 1)}>
                  {nome}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  )
}
