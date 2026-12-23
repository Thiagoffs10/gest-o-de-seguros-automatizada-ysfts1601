import { Policy } from '@/types'
import { gerarAnosSeletoresStr } from '@/lib/anos-selectores'

/**
 * Período da produção exibida na aba Visão Geral do Dashboard.
 * A base é o início de vigência das apólices (mesma regra do gráfico anterior).
 */

export const MESES_CURTOS = [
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
export const MESES_LONGOS = [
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

export type PeriodoModo = 'ultimos12' | 'ano' | 'mes'

export interface PeriodoSelecionado {
  modo: PeriodoModo
  /** Ano usado quando modo = 'ano' ou 'mes' */
  ano: number
  /** Mês (1–12) usado quando modo = 'mes' */
  mes: number
}

export interface BucketProducao {
  chave: string
  label: string
  count: number
}

export interface SerieProducao {
  /** 'mes' = um bucket por mês; 'dia' = um bucket por dia do mês */
  granularidade: 'mes' | 'dia'
  buckets: BucketProducao[]
}

const pad = (n: number) => String(n).padStart(2, '0')

export function periodoPadrao(hoje: Date = new Date()): PeriodoSelecionado {
  return { modo: 'ultimos12', ano: hoje.getFullYear(), mes: hoje.getMonth() + 1 }
}

/** Anos oferecidos nos seletores — vem da lib central de anos. */
export function anosDoPeriodo(): string[] {
  return gerarAnosSeletoresStr()
}

export function descricaoPeriodo(periodo: PeriodoSelecionado): string {
  if (periodo.modo === 'ano') return `Ano de ${periodo.ano}`
  if (periodo.modo === 'mes') return `${MESES_LONGOS[periodo.mes - 1]} de ${periodo.ano}`
  return 'Últimos 12 meses'
}

/** Data de início de vigência no formato 'YYYY-MM-DD', ou null se ausente/inválida. */
export function dataVigenciaApolice(p: Policy): string | null {
  const raw = (p.start_date || '').split('T')[0].split(' ')[0]
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null
}

/** Série de buckets do período selecionado, já zerada. */
export function serieDoPeriodo(
  periodo: PeriodoSelecionado,
  hoje: Date = new Date(),
): SerieProducao {
  if (periodo.modo === 'mes') {
    const diasNoMes = new Date(periodo.ano, periodo.mes, 0).getDate()
    const base = `${periodo.ano}-${pad(periodo.mes)}`
    return {
      granularidade: 'dia',
      buckets: Array.from({ length: diasNoMes }, (_, i) => ({
        chave: `${base}-${pad(i + 1)}`,
        label: String(i + 1),
        count: 0,
      })),
    }
  }
  if (periodo.modo === 'ano') {
    return {
      granularidade: 'mes',
      buckets: MESES_CURTOS.map((m, i) => ({
        chave: `${periodo.ano}-${pad(i + 1)}`,
        label: m,
        count: 0,
      })),
    }
  }
  const buckets: BucketProducao[] = []
  for (let i = 11; i >= 0; i--) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1)
    buckets.push({
      chave: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`,
      label: MESES_CURTOS[d.getMonth()],
      count: 0,
    })
  }
  return { granularidade: 'mes', buckets }
}

function chaveNaSerie(data: string, granularidade: 'mes' | 'dia'): string {
  return granularidade === 'dia' ? data : data.slice(0, 7)
}

/** Conta apólices por bucket do período (início de vigência). */
export function contarProducaoPorPeriodo(
  policies: Policy[],
  periodo: PeriodoSelecionado,
  hoje: Date = new Date(),
): SerieProducao {
  const serie = serieDoPeriodo(periodo, hoje)
  const byKey = new Map(serie.buckets.map((b) => [b.chave, b]))
  for (const p of policies) {
    const data = dataVigenciaApolice(p)
    if (!data) continue
    const bucket = byKey.get(chaveNaSerie(data, serie.granularidade))
    if (bucket) bucket.count++
  }
  return serie
}
