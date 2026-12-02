import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { formatCurrencyDisplay } from '@/lib/utils'
import { NfEmissor, NfFechamento } from '@/types'
import { downloadMultiSheetXlsx } from '@/lib/excel-export'

export interface NfEmissorResumo {
  emissorId: string
  nome: string
  ramo: string
  cnpj: string
  valorBruto: number
  valorIss: number
  valorLiquido: number
  numeroNf: string
  dataNf: string
  /** Flag "sai na impressão" do lançamento da competência. */
  saiuImpressao: boolean
}

export interface NfReportData {
  competencias: { label: string; sublabel: string }
  linhas: NfEmissorResumo[]
  totais: { emissores: number; bruto: number; iss: number; liquido: number }
}

/** Shape que a aba NotasFiscaisTab passa para os exportadores. */
export interface NfReportInput {
  fechamentos: NfFechamento[]
  emissores: NfEmissor[]
  competencia: string // "MM/YYYY"
  period?: string
  emissorFiltro?: string
  somentePendentes?: boolean
}

export function brl(v: number): string {
  return formatCurrencyDisplay(v)
}

const MESES = [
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

export function periodoDaCompetencia(competencia: string): string {
  const [mes, ano] = competencia.split('/')
  const mi = Math.max(0, Math.min(11, parseInt(mes, 10) - 1))
  const ultimoDia = new Date(parseInt(ano, 10), parseInt(mes, 10), 0).getDate()
  return `01/${String(mi + 1).padStart(2, '0')}/${ano} a ${String(ultimoDia).padStart(2, '0')}/${String(mi + 1).padStart(2, '0')}/${ano}`
}

export function computeNfPorEmissor(
  fechamentos: NfFechamento[],
  emissores: NfEmissor[],
): NfEmissorResumo[] {
  const emissorById = new Map(emissores.map((e) => [e.id, e]))
  return fechamentos.map((f) => {
    const emissor = emissorById.get(f.emissor)
    return {
      emissorId: f.emissor,
      nome: emissor?.nome || '(emissor removido)',
      ramo: emissor?.ramo || '',
      cnpj: emissor?.cnpj || '',
      valorBruto: f.valor_bruto ?? 0,
      valorIss: f.valor_iss ?? 0,
      valorLiquido: f.valor_liquido ?? 0,
      numeroNf: f.numero_nf || '',
      dataNf: f.data_emissao_nf || '',
      saiuImpressao: Boolean(f.saiu_impressao),
    }
  })
}

export function computeNfTotais(linhas: NfEmissorResumo[]) {
  return linhas.reduce(
    (acc, l) => ({
      emissores: acc.emissores + 1,
      bruto: acc.bruto + l.valorBruto,
      iss: acc.iss + l.valorIss,
      liquido: acc.liquido + l.valorLiquido,
    }),
    { emissores: 0, bruto: 0, iss: 0, liquido: 0 },
  )
}

export function filtrarMarcadosImpressao(fechamentos: NfFechamento[]): NfFechamento[] {
  return fechamentos.filter((f) => f.saiu_impressao)
}

function competenciaLabel(competencia: string): string {
  const [mes, ano] = competencia.split('/')
  const mi = Math.max(0, Math.min(11, parseInt(mes, 10) - 1))
  return `${MESES[mi]} ${ano}`
}

/** Aplica o filtro de emissor (por nome) e "somente pendentes" comuns aos relatórios. */
function linhasFiltradas(input: NfReportInput): NfEmissorResumo[] {
  let base = input.fechamentos
  if (input.somentePendentes) base = base.filter((f) => !f.saiu_impressao)
  const linhas = computeNfPorEmissor(base, input.emissores)
  if (input.emissorFiltro) {
    return linhas.filter((l) => l.nome === input.emissorFiltro)
  }
  return linhas
}

/** Monta o relatório: PDF usa só os MARCADOS (com fallback p/ todos quando nada marcado). */
function montarRelatorio(input: NfReportInput): NfReportData {
  const candidatos = linhasFiltradas(input)
  const marcados = candidatos.filter((l) => l.saiuImpressao)
  const linhasPdf = marcados.length > 0 ? marcados : candidatos
  return {
    competencias: {
      label: competenciaLabel(input.competencia),
      sublabel: input.period || periodoDaCompetencia(input.competencia),
    },
    linhas: linhasPdf,
    totais: computeNfTotais(linhasPdf),
  }
}

const SLATE_900: [number, number, number] = [15, 23, 42]
const SLATE_500: [number, number, number] = [100, 116, 139]

/**
 * PDF do fechamento. A célula Emissor recebe APENAS o nome (negrito via
 * columnStyles) — nenhum marcador de formatação existe no texto, então nada
 * de «» pode vazar para o papel. O ramo é ACRESCENTADO em didDrawCell, em
 * itálico menor e cinza, logo após o nome pintado pelo autoTable.
 */
export function exportNfFechamentoPDF(input: NfReportInput, filename?: string): void {
  const data = montarRelatorio(input)
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()

  // ---- Cabeçalho ----------------------------------------------------------
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.setTextColor(...SLATE_900)
  doc.text('CRED10MIX CORRETORA DE SEGUROS', 14, 15)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(71, 85, 105)
  doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')}`, pageWidth - 14, 15, {
    align: 'right',
  })

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.setTextColor(37, 99, 235)
  doc.text('Fechamento para Emissão de Nota Fiscal', 14, 22)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(71, 85, 105)
  doc.text(
    `Somente emissores marcados como "sai na impressão" — competência ${data.competencias.label}`,
    14,
    27.5,
  )
  doc.text(`Total de registros: ${data.linhas.length}`, pageWidth - 14, 27.5, { align: 'right' })

  doc.setDrawColor(226, 232, 240)
  doc.setLineWidth(0.3)
  doc.line(14, 30.5, pageWidth - 14, 30.5)

  // ---- Cartões de resumo --------------------------------------------------
  const cardY = 34
  const cardH = 15
  const cardW = (pageWidth - 28 - 12) / 4
  const cards: {
    titulo: string
    valor: string
    cor: [number, number, number]
    fundo: [number, number, number]
  }[] = [
    {
      titulo: 'Emissores na impressão',
      valor: String(data.totais.emissores),
      cor: [37, 99, 235],
      fundo: [239, 246, 255],
    },
    {
      titulo: 'Valor Bruto Acumulado',
      valor: brl(data.totais.bruto),
      cor: [15, 23, 42],
      fundo: [248, 250, 252],
    },
    {
      titulo: 'ISS Acumulado',
      valor: brl(data.totais.iss),
      cor: [180, 83, 9],
      fundo: [255, 251, 235],
    },
    {
      titulo: 'Valor Líquido Acumulado',
      valor: brl(data.totais.liquido),
      cor: [21, 128, 61],
      fundo: [240, 253, 244],
    },
  ]
  cards.forEach((c, i) => {
    const x = 14 + i * (cardW + 4)
    doc.setFillColor(...c.fundo)
    doc.roundedRect(x, cardY, cardW, cardH, 1.5, 1.5, 'F')
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(100, 116, 139)
    doc.text(c.titulo, x + 3, cardY + 5.5)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(...c.cor)
    doc.text(c.valor, x + 3, cardY + 11.5)
  })

  // ---- Notas de rodapé do cabeçalho --------------------------------------
  doc.setFont('helvetica', 'italic')
  doc.setFontSize(7.5)
  doc.setTextColor(148, 163, 184)
  doc.text(
    '* Valores informados manualmente pelo usuário — não derivados das comissões do sistema.',
    14,
    54,
  )
  doc.text(
    '* Inclui apenas os emissores marcados como "Sai na impressão" na aba Notas Fiscais.',
    14,
    57.5,
  )

  // ---- Tabela (7 colunas) -------------------------------------------------
  const head = [
    ['Emissor', 'CNPJ', 'Nº da NF', 'Data da NF', 'Comissão Bruta', 'ISS', 'Comissão Líquida'],
  ]
  const body = data.linhas.map((l) => [
    l.nome,
    l.cnpj || '—',
    l.numeroNf || '—',
    l.dataNf ? l.dataNf.split('-').reverse().join('/') : '—',
    brl(l.valorBruto),
    brl(l.valorIss),
    brl(l.valorLiquido),
  ])
  if (data.linhas.length > 0) {
    body.push([
      'TOTAL ACUMULADO',
      `${data.totais.emissores} emissor(es)`,
      '',
      '',
      brl(data.totais.bruto),
      brl(data.totais.iss),
      brl(data.totais.liquido),
    ])
  }

  autoTable(doc, {
    head,
    body,
    startY: 61,
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, textColor: SLATE_900 },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold' },
      1: { cellWidth: 34 },
      2: { cellWidth: 24, halign: 'center' },
      3: { cellWidth: 24, halign: 'center' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
    },
    didDrawCell: (cellData) => {
      // Ramo em itálico discreto: desenhado DEPOIS da célula, ao lado do nome.
      if (cellData.section !== 'body' || cellData.column.index !== 0) return
      const linha = data.linhas[cellData.row.index]
      if (!linha || !linha.ramo) return
      const nome = linha.nome
      const x = cellData.cell.x + 2.5 // cellPadding esquerdo
      const y = cellData.cell.y + cellData.cell.height / 2
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(8.5)
      const larguraNome = doc.getTextWidth(nome + '  ')
      doc.setFont('helvetica', 'italic')
      doc.setFontSize(7.5)
      doc.setTextColor(...SLATE_500)
      doc.text(`- ${linha.ramo}`, x + larguraNome, y, { baseline: 'middle' })
    },
  })

  doc.save(filename || `fechamento-nf-${input.competencia.replace('/', '-')}.pdf`)
}

/**
 * Excel do fechamento — SEM a coluna Observação (passou a ser atributo do
 * emissor, editada no cadastro dele). Lista TODOS os lançamentos da
 * competência (respeita filtro de emissor e "somente pendentes").
 */
export function exportNfFechamentoExcel(input: NfReportInput, filename?: string): void {
  const todas = linhasFiltradas(input)
  const linhas = todas.map((l) => [
    l.nome,
    l.ramo,
    l.cnpj || '—',
    l.numeroNf || '—',
    l.dataNf ? l.dataNf.split('-').reverse().join('/') : '—',
    l.valorBruto,
    l.valorIss,
    l.valorLiquido,
  ])
  const totais = computeNfTotais(todas)
  if (todas.length > 0) {
    linhas.push([
      'TOTAL ACUMULADO',
      '',
      `${totais.emissores} emissor(es)`,
      '',
      '',
      totais.bruto,
      totais.iss,
      totais.liquido,
    ])
  }
  downloadMultiSheetXlsx(filename || `fechamento-nf-${input.competencia.replace('/', '-')}.xlsx`, [
    {
      name: 'Fechamento NF',
      columns: [
        { header: 'Emissor', type: 'text' },
        { header: 'Ramo', type: 'text' },
        { header: 'CNPJ', type: 'text' },
        { header: 'Nº da NF', type: 'text' },
        { header: 'Data da NF', type: 'text' },
        { header: 'Comissão Bruta', type: 'currency' },
        { header: 'ISS', type: 'currency' },
        { header: 'Comissão Líquida', type: 'currency' },
      ],
      rows: linhas,
    },
  ])
}
