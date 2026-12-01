import { NfFechamento, Seguradora } from '@/types'
import { DatePeriod, formatBRDate, computePeriod } from '@/lib/date-filter'
import { exportFinancialListingPDF, SummaryCardItem } from '@/lib/financial-pdf'
import { downloadMultiSheetXlsx, ExcelSheet } from '@/lib/excel-export'
import { formatCurrency } from '@/lib/utils'

export interface NfSeguradoraResumo {
  seguradoraId: string
  nome: string
  cnpj: string
  valorBruto: number
  valorIss: number
  valorLiquido: number
  nfEmitida: boolean
  dataEmissao: string
  observacao: string
}

export interface NfReportData {
  fechamentos: NfFechamento[]
  seguradoras: Seguradora[]
  competencia: string // "MM/YYYY"
  period: DatePeriod
  seguradoraFiltro?: string
}

export function brl(value: number): string {
  return `R$ ${formatCurrency(value)}`
}

/** Competência "MM/YYYY" → período com o ÚLTIMO dia real do mês (31/30, fev 28-29). */
export function periodoDaCompetencia(competencia: string): DatePeriod {
  const [mm, yyyy] = competencia.split('/').map((v) => parseInt(v, 10))
  if (!mm || !yyyy || mm < 1 || mm > 12) {
    const now = new Date()
    return computePeriod(String(now.getMonth() + 1), String(now.getFullYear()))
  }
  return computePeriod(String(mm), String(yyyy))
}

function resolveSeguradoraNomeCnpj(
  fechamento: NfFechamento,
  seguradoras: Seguradora[],
): { nome: string; cnpj: string } {
  const exp = fechamento.expand?.seguradora
  const byRef = (fechamento.seguradora || '').trim()
  const found =
    (exp && exp.id ? exp : undefined) ||
    (byRef && seguradoras.length > 0 ? seguradoras.find((s) => s.id === byRef) : undefined)
  return {
    nome: found?.nome || 'Seguradora removida',
    cnpj: found?.cnpj || '',
  }
}

export function computeNfPorSeguradora(
  fechamentos: NfFechamento[],
  seguradoras: Seguradora[],
): NfSeguradoraResumo[] {
  return fechamentos
    .map((f) => {
      const { nome, cnpj } = resolveSeguradoraNomeCnpj(f, seguradoras)
      return {
        seguradoraId: f.seguradora,
        nome,
        cnpj,
        valorBruto: Number(f.valor_bruto) || 0,
        valorIss: Number(f.valor_iss) || 0,
        valorLiquido: Number(f.valor_liquido) || 0,
        nfEmitida: Boolean(f.nf_emitida),
        dataEmissao: f.data_emissao_nf ? formatBRDate(f.data_emissao_nf) : '',
        observacao: f.observacao || '',
      }
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}

export function computeNfTotais(fechamentos: NfFechamento[]) {
  const round = (v: number) => Math.round(v * 100) / 100
  return {
    quantidade: fechamentos.length,
    bruto: round(fechamentos.reduce((s, f) => s + (Number(f.valor_bruto) || 0), 0)),
    iss: round(fechamentos.reduce((s, f) => s + (Number(f.valor_iss) || 0), 0)),
    liquido: round(fechamentos.reduce((s, f) => s + (Number(f.valor_liquido) || 0), 0)),
  }
}

function competenciaLabel(competencia: string): string {
  const [mm, yyyy] = competencia.split('/')
  const meses = [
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
  const idx = parseInt(mm, 10) - 1
  if (!yyyy || idx < 0 || idx > 11) return competencia
  return `${meses[idx]} ${yyyy}`
}

export async function exportNfFechamentoPDF(data: NfReportData): Promise<void> {
  const porSeguradora = computeNfPorSeguradora(data.fechamentos, data.seguradoras)
  const totais = computeNfTotais(data.fechamentos)
  const periodLabel = `${formatBRDate(data.period.start)} a ${formatBRDate(data.period.end)}`
  const compLabel = competenciaLabel(data.competencia)

  const summaryCards: SummaryCardItem[] = [
    { label: 'Seguradoras', value: String(totais.quantidade), variant: 'blue' },
    { label: 'Valor Bruto Acumulado', value: brl(totais.bruto), variant: 'default' },
    { label: 'ISS Acumulado', value: brl(totais.iss), variant: 'amber' },
    { label: 'Valor Líquido Acumulado', value: brl(totais.liquido), variant: 'green' },
  ]

  // Uma seção por seguradora: cabeçalho de grupo com nome + CNPJ + status da NF,
  // linha com os valores lançados manualmente.
  const rows: Record<string, any>[] = []
  for (const r of porSeguradora) {
    rows.push({
      _isGroupHeader: true,
      _groupTitle: `${r.nome}${r.cnpj ? ` — CNPJ ${r.cnpj}` : ''}${
        r.nfEmitida ? `  ✅ NF emitida${r.dataEmissao ? ` em ${r.dataEmissao}` : ''}` : ''
      }`,
    })
    rows.push({
      seguradora: r.nome,
      cnpj: r.cnpj || '—',
      valor_bruto: brl(r.valorBruto),
      valor_iss: brl(r.valorIss),
      valor_liquido: brl(r.valorLiquido),
      nf_emitida: r.nfEmitida ? `Sim${r.dataEmissao ? ` — ${r.dataEmissao}` : ''}` : 'Não',
      observacao: r.observacao || '',
    })
  }

  const totalRow = {
    seguradora: 'TOTAL ACUMULADO',
    cnpj: `${totais.quantidade} seguradora(s)`,
    valor_bruto: brl(totais.bruto),
    valor_iss: brl(totais.iss),
    valor_liquido: brl(totais.liquido),
    nf_emitida: '',
    observacao: '',
  }

  await exportFinancialListingPDF({
    title: 'Fechamento para Emissão de Nota Fiscal',
    subtitle: `Valores lançados manualmente — competência ${compLabel}`,
    periodLabel,
    summaryCards,
    columns: [
      { header: 'Seguradora', dataKey: 'seguradora', align: 'left' },
      { header: 'CNPJ', dataKey: 'cnpj', align: 'left' },
      { header: 'Valor Bruto', dataKey: 'valor_bruto', align: 'right' },
      { header: 'ISS', dataKey: 'valor_iss', align: 'right' },
      { header: 'Valor Líquido', dataKey: 'valor_liquido', align: 'right' },
      { header: 'NF Emitida', dataKey: 'nf_emitida', align: 'center' },
      { header: 'Observação', dataKey: 'observacao', align: 'left' },
    ],
    rows,
    totalRow,
    orientation: 'landscape',
    filters: data.seguradoraFiltro ? { seguradora: data.seguradoraFiltro } : undefined,
    infoNotes: [
      'Valores informados manualmente pelo usuário (conforme portal da seguradora) — não derivados das comissões do sistema.',
    ],
    filename: `nf-fechamento-${data.competencia.replace('/', '-')}.pdf`,
  })
}

export function exportNfFechamentoExcel(data: NfReportData): void {
  const porSeguradora = computeNfPorSeguradora(data.fechamentos, data.seguradoras)
  const totais = computeNfTotais(data.fechamentos)

  const sheets: ExcelSheet[] = [
    {
      name: 'Notas Fiscais',
      columns: [
        { header: 'Seguradora', type: 'text' },
        { header: 'CNPJ', type: 'text' },
        { header: 'Valor Bruto', type: 'currency' },
        { header: 'ISS', type: 'currency' },
        { header: 'Valor Líquido', type: 'currency' },
        { header: 'NF Emitida', type: 'text' },
        { header: 'Data de Emissão', type: 'text' },
        { header: 'Observação', type: 'text' },
      ],
      rows: [
        ...porSeguradora.map((r) => [
          r.nome,
          r.cnpj,
          r.valorBruto,
          r.valorIss,
          r.valorLiquido,
          r.nfEmitida ? 'Sim' : 'Não',
          r.dataEmissao,
          r.observacao,
        ]),
        [
          'TOTAL ACUMULADO',
          `${totais.quantidade} seguradora(s)`,
          totais.bruto,
          totais.iss,
          totais.liquido,
          '',
          '',
          '',
        ],
      ],
    },
  ]

  downloadMultiSheetXlsx(`nf-fechamento-${data.competencia.replace('/', '-')}.xlsx`, sheets)
}
