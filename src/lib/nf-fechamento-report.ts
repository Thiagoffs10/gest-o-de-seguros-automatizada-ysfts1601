import { NfEmissor, NfFechamento } from '@/types'
import { DatePeriod, formatBRDate, computePeriod } from '@/lib/date-filter'
import { exportFinancialListingPDF, SummaryCardItem } from '@/lib/financial-pdf'
import { downloadMultiSheetXlsx, ExcelSheet } from '@/lib/excel-export'
import { formatCurrency } from '@/lib/utils'

export interface NfEmissorResumo {
  emissorId: string
  nome: string
  ramo: string
  cnpj: string
  valorBruto: number
  valorIss: number
  valorLiquido: number
  saiuImpressao: boolean
  nfEmitida: boolean
  numeroNf: string
  dataEmissao: string
  observacao: string
}

export interface NfReportData {
  fechamentos: NfFechamento[]
  emissores: NfEmissor[]
  competencia: string // "MM/YYYY"
  period: DatePeriod
  emissorFiltro?: string
  /** Quando true, o relatório mostra quem AINDA NÃO saiu na impressão. */
  somentePendentes?: boolean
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

function resolveEmissorNomeCnpj(
  fechamento: NfFechamento,
  emissores: NfEmissor[],
): { nome: string; ramo: string; cnpj: string } {
  const exp = fechamento.expand?.emissor
  const byRef = (fechamento.emissor || '').trim()
  const found =
    (exp && exp.id ? exp : undefined) ||
    (byRef && emissores.length > 0 ? emissores.find((e) => e.id === byRef) : undefined)
  return {
    nome: found?.nome || 'Emissor removido',
    ramo: found?.ramo || '',
    cnpj: found?.cnpj || '',
  }
}

/**
 * Consolida os lançamentos POR EMISSOR: se a mesma competência tiver mais de
 * um lançamento do mesmo emissor (ex.: lançamentos por ramo), soma os valores.
 * `saiuImpressao` = true quando qualquer linha do emissor está marcada.
 */
export function computeNfPorEmissor(
  fechamentos: NfFechamento[],
  emissores: NfEmissor[],
): NfEmissorResumo[] {
  const map = new Map<string, NfEmissorResumo>()
  for (const f of fechamentos) {
    const { nome, ramo, cnpj } = resolveEmissorNomeCnpj(f, emissores)
    const key = f.emissor
    const round = (v: number) => Math.round(v * 100) / 100
    const existing = map.get(key)
    if (existing) {
      existing.valorBruto = round(existing.valorBruto + (Number(f.valor_bruto) || 0))
      existing.valorIss = round(existing.valorIss + (Number(f.valor_iss) || 0))
      existing.valorLiquido = round(existing.valorLiquido + (Number(f.valor_liquido) || 0))
      existing.saiuImpressao = existing.saiuImpressao || Boolean(f.saiu_impressao)
      existing.nfEmitida = existing.nfEmitida || Boolean(f.nf_emitida)
      if (f.numero_nf && !existing.numeroNf) existing.numeroNf = f.numero_nf.trim()
      if (
        f.data_emissao_nf &&
        (!existing.dataEmissao || f.data_emissao_nf > existing.dataEmissao)
      ) {
        existing.dataEmissao = formatBRDate(f.data_emissao_nf)
      }
      if (f.observacao) {
        existing.observacao = existing.observacao
          ? `${existing.observacao} — ${f.observacao}`
          : f.observacao
      }
    } else {
      map.set(key, {
        emissorId: f.emissor,
        nome,
        ramo,
        cnpj,
        valorBruto: Number(f.valor_bruto) || 0,
        valorIss: Number(f.valor_iss) || 0,
        valorLiquido: Number(f.valor_liquido) || 0,
        saiuImpressao: Boolean(f.saiu_impressao),
        nfEmitida: Boolean(f.nf_emitida),
        numeroNf: (f.numero_nf || '').trim(),
        dataEmissao: f.data_emissao_nf ? formatBRDate(f.data_emissao_nf) : '',
        observacao: f.observacao || '',
      })
    }
  }
  return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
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

/** Só o que o usuário MARCOU como "saiu na impressão" vai para o relatório. */
export function filtrarMarcadosImpressao(fechamentos: NfFechamento[]): NfFechamento[] {
  return fechamentos.filter((f) => Boolean(f.saiu_impressao))
}

export async function exportNfFechamentoPDF(data: NfReportData): Promise<void> {
  const marcados = data.somentePendentes
    ? data.fechamentos.filter((f) => !f.saiu_impressao)
    : filtrarMarcadosImpressao(data.fechamentos)
  const porEmissor = computeNfPorEmissor(marcados, data.emissores)
  const totais = computeNfTotais(marcados)
  const periodLabel = `${formatBRDate(data.period.start)} a ${formatBRDate(data.period.end)}`
  const compLabel = competenciaLabel(data.competencia)

  const summaryCards: SummaryCardItem[] = [
    {
      label: data.somentePendentes ? 'Emissores pendentes' : 'Emissoras na impressão',
      value: String(porEmissor.length),
      variant: 'blue',
    },
    { label: 'Valor Bruto Acumulado', value: brl(totais.bruto), variant: 'default' },
    { label: 'ISS Acumulado', value: brl(totais.iss), variant: 'amber' },
    { label: 'Valor Líquido Acumulado', value: brl(totais.liquido), variant: 'green' },
  ]

  // Uma seção por emissor marcado: nome + ramo + CNPJ + NF nº + data de emissão.
  const rows: Record<string, any>[] = []
  for (const r of porEmissor) {
    const nfInfo =
      r.numeroNf && r.dataEmissao
        ? `NF nº ${r.numeroNf} — emitida em ${r.dataEmissao}`
        : r.numeroNf
          ? `NF nº ${r.numeroNf}`
          : r.dataEmissao
            ? `NF emitida em ${r.dataEmissao}`
            : ''
    rows.push({
      _isGroupHeader: true,
      _groupTitle: `${r.nome}${r.ramo ? ` — ${r.ramo}` : ''}${r.cnpj ? ` — CNPJ ${r.cnpj}` : ''}${
        nfInfo ? `  ${nfInfo}` : ''
      }`,
    })
    rows.push({
      emissor: r.nome,
      cnpj: r.cnpj || '—',
      numero_nf: r.numeroNf || '—',
      valor_bruto: brl(r.valorBruto),
      valor_iss: brl(r.valorIss),
      valor_liquido: brl(r.valorLiquido),
      data_emissao: r.dataEmissao || '—',
      observacao: r.observacao || '',
    })
  }

  const totalRow = {
    emissor: 'TOTAL ACUMULADO',
    cnpj: `${porEmissor.length} emissor(es)`,
    numero_nf: '',
    valor_bruto: brl(totais.bruto),
    valor_iss: brl(totais.iss),
    valor_liquido: brl(totais.liquido),
    data_emissao: '',
    observacao: '',
  }

  await exportFinancialListingPDF({
    title: 'Fechamento para Emissão de Nota Fiscal',
    subtitle: data.somentePendentes
      ? `Somente emissores PENDENTES de impressão — competência ${compLabel}`
      : `Somente emissores marcados como "saiu na impressão" — competência ${compLabel}`,
    periodLabel,
    summaryCards,
    columns: [
      { header: 'Emissor', dataKey: 'emissor', align: 'left' },
      { header: 'CNPJ', dataKey: 'cnpj', align: 'left' },
      { header: 'Nº da NF', dataKey: 'numero_nf', align: 'center' },
      { header: 'Valor Bruto', dataKey: 'valor_bruto', align: 'right' },
      { header: 'ISS', dataKey: 'valor_iss', align: 'right' },
      { header: 'Valor Líquido', dataKey: 'valor_liquido', align: 'right' },
      { header: 'Emissão da NF', dataKey: 'data_emissao', align: 'center' },
      { header: 'Observação', dataKey: 'observacao', align: 'left' },
    ],
    rows,
    totalRow,
    orientation: 'landscape',
    filters: data.emissorFiltro ? { emissor: data.emissorFiltro } : undefined,
    infoNotes: [
      'Valores informados manualmente pelo usuário — não derivados das comissões do sistema.',
      data.somentePendentes
        ? 'Inclui apenas os emissores AINDA NÃO marcados com "Saiu na impressão".'
        : 'Inclui apenas os emissores marcados com "Saiu na impressão" na aba Notas Fiscais.',
    ],
    filename: `nf-fechamento-${data.competencia.replace('/', '-')}.pdf`,
  })
}

export function exportNfFechamentoExcel(data: NfReportData): void {
  const marcados = data.somentePendentes
    ? data.fechamentos.filter((f) => !f.saiu_impressao)
    : filtrarMarcadosImpressao(data.fechamentos)
  const porEmissor = computeNfPorEmissor(marcados, data.emissores)
  const totais = computeNfTotais(marcados)

  const sheets: ExcelSheet[] = [
    {
      name: 'Notas Fiscais',
      columns: [
        { header: 'Emissor', type: 'text' },
        { header: 'Ramo', type: 'text' },
        { header: 'CNPJ', type: 'text' },
        { header: 'Nº da NF', type: 'text' },
        { header: 'Valor Bruto', type: 'currency' },
        { header: 'ISS', type: 'currency' },
        { header: 'Valor Líquido', type: 'currency' },
        { header: 'Data de Emissão', type: 'text' },
        { header: 'Observação', type: 'text' },
      ],
      rows: [
        ...porEmissor.map((r) => [
          r.nome,
          r.ramo,
          r.cnpj,
          r.numeroNf,
          r.valorBruto,
          r.valorIss,
          r.valorLiquido,
          r.dataEmissao,
          r.observacao,
        ]),
        [
          'TOTAL ACUMULADO',
          '',
          `${porEmissor.length} emissor(es)`,
          '',
          totais.bruto,
          totais.iss,
          totais.liquido,
          '',
          '',
        ],
      ],
    },
  ]

  downloadMultiSheetXlsx(`nf-fechamento-${data.competencia.replace('/', '-')}.xlsx`, sheets)
}
