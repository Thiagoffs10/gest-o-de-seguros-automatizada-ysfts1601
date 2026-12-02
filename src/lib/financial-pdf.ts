import type { RowInput } from 'jspdf-autotable'
import type { jsPDF } from 'jspdf'
import logoImg from '@/assets/cred10mixlogooficialfundobranco4k-12574.jpg'

export interface SummaryCardItem {
  label: string
  value: string
  highlight?: boolean
  variant?: 'default' | 'green' | 'amber' | 'blue' | 'red'
}

export interface ActiveFiltersContext {
  periodo?: string
  emissor?: string
  seguradora?: string
  parceiro?: string
  tipoSeguro?: string
  busca?: string
  status?: string
}

// Marca um trecho de célula para receber destaque próprio (usado, ex., no ramo
// do emissor no relatório de NF: "BRADESCO - «Vida»" → nome em negrito + ramo
// em itálico menor/cinza). Os marcadores «» NUNCA aparecem no PDF final.
export function italicPart(text: string): string {
  return `«${text}»`
}

/**
 * Extrai o trecho marcado com «...» de uma célula (null se não houver).
 * "NOME - «ramo»" → { main: "NOME -", suffix: "ramo", rest: "" }.
 * O sufixo é o conteúdo ENTRE os marcadores; o texto depois de "»" (rest)
 * volta ao formato normal.
 */
function extractItalicSuffix(value: string): { main: string; suffix: string; rest: string } | null {
  const match = value.match(/^([^«]*)«([^»]*)»(.*)$/s)
  if (!match) return null
  return { main: match[1].trimEnd(), suffix: match[2].trim(), rest: match[3] ?? '' }
}

/** Caso de uso: "NOME - «ramo»" → nome sem traço + sufixo " - ramo". */
export interface EmphasizedCellParts {
  main: string
  suffix: string
}

export function splitEmphasizedCell(value: string): EmphasizedCellParts | null {
  const parts = extractItalicSuffix(value)
  if (!parts) return null
  const sepMatch = parts.main.match(/\s*[-–—]\s*$/)
  const main = sepMatch ? parts.main.slice(0, sepMatch.index).trim() : parts.main
  const suffix = parts.suffix ? `${main ? ' - ' : ''}${parts.suffix}` : ''
  return { main, suffix: parts.suffix ? suffix + parts.rest : parts.rest }
}

/** Largura em mm de um texto na fonte/tamanho atuais do doc. */
function textWidth(doc: jsPDF, text: string, fontSize: number, fontStyle: string): number {
  doc.setFont('helvetica', fontStyle)
  doc.setFontSize(fontSize)
  return doc.getTextWidth(text)
}

export interface FinancialPDFOptions {
  title: string
  subtitle?: string
  periodLabel: string
  filters?: ActiveFiltersContext
  summaryCards?: SummaryCardItem[]
  columns: {
    header: string
    dataKey: string
    align?: 'left' | 'center' | 'right'
    width?: number
  }[]
  rows: Record<string, any>[]
  totalRow?: Record<string, any>
  orientation?: 'portrait' | 'landscape'
  filename?: string
  infoNotes?: string[]
}

// Converte imagem importada para base64 para uso no jsPDF (se for URL/vite asset)
async function loadImageAsBase64(src: string): Promise<string | null> {
  try {
    const res = await fetch(src)
    const blob = await res.blob()
    return new Promise((resolve) => {
      const reader = new FileReader()
      reader.onloadend = () => {
        resolve(reader.result as string)
      }
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

// Sanitiza string para nome de arquivo
export function slugifyFilename(name: string, period?: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

  const cleanPeriod = period
    ? '-' +
      period
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    : ''

  return `${clean}${cleanPeriod}.pdf`
}

/**
 * Trunca um texto para caber na largura disponível (mm) no tamanho de fonte dado,
 * acrescentando "…" quando cortado. Evita textos encavalados no cabeçalho dos PDFs.
 */
function truncateToWidth(doc: jsPDF, text: string, fontSize: number, maxWidth: number): string {
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(fontSize)
  const textStr = String(text ?? '')
  if (doc.getTextWidth(textStr) <= maxWidth) return textStr
  const ellipsis = '…'
  let cut = textStr.length
  while (cut > 1) {
    const candidate = `${textStr.slice(0, cut).trimEnd()}${ellipsis}`
    if (doc.getTextWidth(candidate) <= maxWidth) return candidate
    cut--
  }
  return ellipsis
}

export async function exportFinancialListingPDF(options: FinancialPDFOptions) {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ])
  const autoTable = (autoTableModule as any).default || autoTableModule

  const orientation = options.orientation || (options.columns.length > 6 ? 'landscape' : 'portrait')
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
  })

  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 14

  // Tenta carregar o logo
  let base64Logo: string | null = null
  try {
    base64Logo = await loadImageAsBase64(logoImg)
  } catch {
    base64Logo = null
  }

  let currentY = margin

  // 1. Cabeçalho Principal (Logo + Título da Empresa + Título do Relatório + Metadados)
  const headerHeight = 22
  if (base64Logo) {
    try {
      doc.addImage(base64Logo, 'JPEG', margin, currentY, 40, 16)
    } catch {
      // Falha silenciosa no logo se houver formato não suportado
    }
  }

  // Título Institucional e Título do Modal
  const titleX = base64Logo ? margin + 44 : margin

  // Metadados à Direita (Data/Hora de Geração e Período) — desenhados primeiro,
  // para reservar a área direita do cabeçalho antes do título.
  const now = new Date()
  const dataGeracao = `${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR')}`
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(100, 116, 139)
  const rightX = pageWidth - margin
  const metaLines = [
    `Gerado em: ${dataGeracao}`,
    `Competência: ${options.periodLabel}`,
    `Total de registros: ${options.rows.length}`,
  ]
  // Largura máxima que os metadados à direita ocupam (para limitar o título)
  const metaMaxWidth = Math.max(...metaLines.map((l) => doc.getTextWidth(l)))

  // O título nunca invade a área dos metadados nem passa da margem direita
  const titleMaxWidth = pageWidth - margin - titleX - (metaMaxWidth > 0 ? metaMaxWidth + 6 : 0)

  // Título Institucional e Título do Relatório — truncados para nunca cruzar os metadados
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(15, 23, 42) // slate-900
  doc.text(
    truncateToWidth(doc, 'CRED10MIX CORRETORA DE SEGUROS', 11, titleMaxWidth),
    titleX,
    currentY + 4,
  )

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.setTextColor(37, 99, 235) // blue-600
  doc.text(truncateToWidth(doc, options.title, 13, titleMaxWidth), titleX, currentY + 10)

  if (options.subtitle) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.setTextColor(100, 116, 139) // slate-500
    doc.text(truncateToWidth(doc, options.subtitle, 8.5, titleMaxWidth), titleX, currentY + 15)
  }

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(100, 116, 139)
  doc.text(metaLines[0], rightX, currentY + 4, { align: 'right' })
  doc.text(metaLines[1], rightX, currentY + 9, { align: 'right' })
  doc.text(metaLines[2], rightX, currentY + 14, { align: 'right' })

  currentY += headerHeight

  // Linha divisória horizontal
  doc.setDrawColor(203, 213, 225) // slate-300
  doc.setLineWidth(0.5)
  doc.line(margin, currentY, pageWidth - margin, currentY)
  currentY += 4

  // 2. Filtros Ativos / Contexto de Auditoria (se houver busca ou filtros)
  const activeFilters = options.filters || {}
  const filterParts: string[] = []

  if (activeFilters.periodo) {
    filterParts.push(`Período: ${activeFilters.periodo}`)
  }
  if (activeFilters.seguradora && activeFilters.seguradora !== 'ALL') {
    filterParts.push(`Seguradora: ${activeFilters.seguradora}`)
  }
  if (activeFilters.parceiro && activeFilters.parceiro !== 'ALL') {
    filterParts.push(`Parceiro: ${activeFilters.parceiro}`)
  }
  if (activeFilters.tipoSeguro && activeFilters.tipoSeguro !== 'ALL') {
    filterParts.push(`Ramo/Tipo: ${activeFilters.tipoSeguro}`)
  }
  if (activeFilters.status && activeFilters.status !== 'ALL') {
    filterParts.push(`Status: ${activeFilters.status}`)
  }
  if (activeFilters.busca && activeFilters.busca.trim()) {
    filterParts.push(`Busca ativa: "${activeFilters.busca.trim()}"`)
  }

  if (filterParts.length > 0) {
    doc.setFillColor(248, 250, 252) // slate-50
    doc.setDrawColor(226, 232, 240) // slate-200
    doc.roundedRect(margin, currentY, pageWidth - margin * 2, 7, 1.5, 1.5, 'FD')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    doc.setTextColor(71, 85, 105) // slate-600
    doc.text('Filtros / Contexto:', margin + 3, currentY + 4.5)

    doc.setFont('helvetica', 'normal')
    doc.setTextColor(30, 41, 59)
    const filtersStr = filterParts.join('  •  ')
    doc.text(filtersStr, margin + 28, currentY + 4.5)

    currentY += 10
  }

  // 3. Cards de Resumo (quando fornecidos)
  if (options.summaryCards && options.summaryCards.length > 0) {
    const cardGap = 3
    const totalGap = cardGap * (options.summaryCards.length - 1)
    const cardWidth = (pageWidth - margin * 2 - totalGap) / options.summaryCards.length
    const cardHeight = 14

    options.summaryCards.forEach((card, idx) => {
      const cardX = margin + idx * (cardWidth + cardGap)

      // Background e borda baseados no variante ou highlight
      let fillColor: [number, number, number] = [248, 250, 252] // slate-50
      let borderColor: [number, number, number] = [226, 232, 240] // slate-200
      let valueColor: [number, number, number] = [15, 23, 42] // slate-900

      if (card.variant === 'green') {
        fillColor = [240, 253, 244]
        borderColor = [187, 247, 208]
        valueColor = [22, 101, 52] // emerald-800
      } else if (card.variant === 'amber') {
        fillColor = [255, 251, 235]
        borderColor = [254, 215, 170]
        valueColor = [180, 83, 9] // amber-700
      } else if (card.variant === 'blue' || card.highlight) {
        fillColor = [239, 246, 255]
        borderColor = [191, 219, 254]
        valueColor = [29, 78, 216] // blue-700
      } else if (card.variant === 'red') {
        fillColor = [254, 242, 242]
        borderColor = [254, 202, 202]
        valueColor = [185, 28, 28] // red-700
      }

      doc.setFillColor(fillColor[0], fillColor[1], fillColor[2])
      doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2])
      doc.setLineWidth(0.4)
      doc.roundedRect(cardX, currentY, cardWidth, cardHeight, 1.5, 1.5, 'FD')

      // Label do card
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6.8)
      doc.setTextColor(100, 116, 139)
      doc.text(card.label, cardX + 3, currentY + 4.5)

      // Valor do card
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(9)
      doc.setTextColor(valueColor[0], valueColor[1], valueColor[2])
      doc.text(card.value, cardX + 3, currentY + 10.5)
    })

    currentY += cardHeight + 4
  }

  // 4. Notas / Observações rápidas (opcional)
  if (options.infoNotes && options.infoNotes.length > 0) {
    options.infoNotes.forEach((note) => {
      doc.setFont('helvetica', 'italic')
      doc.setFontSize(7)
      doc.setTextColor(100, 116, 139)
      const noteText = `* ${note}`
      const noteMaxWidth = pageWidth - margin * 2
      // Nota longa: quebra em linhas em vez de cortar/passar da margem
      const noteLines = doc.splitTextToSize(noteText, noteMaxWidth) as string[]
      noteLines.forEach((line) => {
        doc.text(line, margin, currentY + 2)
        currentY += 4
      })
    })
    currentY += 1
  }

  // 5. Tabela com autoTable (com suporte a cabeçalhos e subtotais de grupo)
  const tableHeaders = options.columns.map((c) => c.header)
  const tableData: RowInput[] = options.rows.map((row) => {
    if (row._isGroupHeader) {
      return [
        {
          content: String(row._groupTitle || ''),
          colSpan: options.columns.length,
          styles: {
            fillColor: [224, 231, 255], // indigo-100
            textColor: [30, 27, 75], // indigo-950
            fontStyle: 'bold',
            fontSize: 7.8,
          },
        },
      ] as any
    }
    if (row._isGroupSubtotal) {
      return options.columns.map((c) => {
        const val = row[c.dataKey]
        return {
          content: val !== undefined && val !== null ? String(val) : '',
          styles: {
            fillColor: [241, 245, 249], // slate-100
            textColor: [15, 23, 42], // slate-900
            fontStyle: 'bold',
            fontSize: 7.2,
          },
        }
      }) as any
    }
    return options.columns.map((c) => {
      const val = row[c.dataKey]
      return val !== undefined && val !== null ? String(val) : '-'
    })
  })

  // Trecho "«destaque»" (ramo do emissor): parte principal em NEGRITO preto +
  // sufixo em itálico menor e cinza, ambos na MESMA linha de base. Reproduz
  // exatamente a fórmula de posicionamento do autoTable v5 (getTextPos +
  // autoTableText, PHYSICAL_LINE_HEIGHT 1.15, valign top do tema grid) para o
  // texto redesenhado ficar alinhado com as células vizinhas — sem letra
  // "caída". Roda em didDrawCell: antes do fundo da célula ser pintado o
  // redesenho seria coberto (drawCellRect vem depois de willDrawCell).
  const drawEmphasizedCell = (cell: any, column: { dataKey: string } | undefined, raw: string) => {
    if (!column) return
    const split = splitEmphasizedCell(raw)
    if (!split) return
    // "NOME" em negrito + (se houver) " - ramo" em itálico menor/cinza
    const mainText = split.main
    const suffixText = split.suffix
    const fontSize = cell.styles.fontSize || 7.2
    const suffixFontSize = fontSize - 1 // ramo menos destaque que o corpo

    // Mesma conta de y do autoTableText (valign "top" do tema grid). O jspdf
    // usa o getFontSize ATUAL na fórmula — setar o tamanho ANTES de calcular y
    // (usamos o da parte principal, que define a linha de base).
    const physLineHeight = 1.15
    const k = doc.internal.scaleFactor
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(fontSize)
    const fontSizeInMm = doc.getFontSize() / k
    let y = cell.y + cell.padding('top')
    y += fontSizeInMm * (2 - physLineHeight)
    if (cell.styles.valign === 'middle')
      y -=
        0.5 * fontSizeInMm * (doc.getLineHeightFactor ? doc.getLineHeightFactor() : physLineHeight)
    if (cell.styles.valign === 'bottom')
      y -= fontSizeInMm * (doc.getLineHeightFactor ? doc.getLineHeightFactor() : physLineHeight)

    // x de início idêntico ao getTextPos/autoTableText (halign left)
    const avail = cell.width - cell.padding('left') - cell.padding('right')
    const maxWidth = Math.ceil(avail)
    const x = cell.x + cell.padding('left')

    // Truncamento: mede tudo junto (negrito + itálico) e corta para caber
    const mainW = textWidth(doc, mainText, fontSize, 'bold')
    const suffixW = suffixText ? textWidth(doc, suffixText, suffixFontSize, 'italic') : 0
    let finalMain = mainText
    let finalSuffix = suffixText
    if (mainW + suffixW > maxWidth) {
      finalMain = truncateToWidth(doc, mainText, fontSize, maxWidth)
      const mainCut = textWidth(doc, finalMain, fontSize, 'bold')
      finalSuffix = ''
      if (mainCut < maxWidth) {
        // cabe um pedaço do sufixo: corta em "… - ramo truncado"
        const sepSpace = maxWidth - mainCut
        if (sepSpace > textWidth(doc, '… -', suffixFontSize, 'italic')) {
          let cut = suffixText.length
          while (cut > 1) {
            const candidate = `${suffixText.slice(0, cut)}…`
            if (textWidth(doc, candidate, suffixFontSize, 'italic') <= sepSpace) {
              finalSuffix = candidate
              break
            }
            cut--
          }
        }
      }
    }

    // Desenha: negrito preto, depois itálico cinza na MESMA baseline
    doc.setTextColor(15, 23, 42) // slate-900
    doc.text(finalMain, x, y)
    if (finalSuffix) {
      doc.setFont('helvetica', 'italic')
      doc.setFontSize(suffixFontSize)
      doc.setTextColor(100, 116, 139) // slate-500
      doc.text(finalSuffix, x + mainW, y)
    }
    // O texto já foi desenhado manualmente: esconde o original da célula.
    cell.text = ['']
  }

  // Linha de total consolidado no fim
  const footRows: RowInput[] = []
  if (options.totalRow) {
    const footCells = options.columns.map((c) => {
      const val = options.totalRow![c.dataKey]
      return val !== undefined && val !== null ? String(val) : ''
    })
    footRows.push(footCells)
  }

  const columnStyles: Record<number, any> = {}
  options.columns.forEach((col, idx) => {
    columnStyles[idx] = {
      halign: col.align || 'left',
    }
  })

  ;(autoTable as any)(doc, {
    startY: currentY,
    head: [tableHeaders],
    body: tableData,
    foot: footRows.length > 0 ? footRows : undefined,
    margin: { left: margin, right: margin, bottom: 16 },
    theme: 'grid',
    styles: {
      fontSize: 7.2,
      cellPadding: 2,
      overflow: 'linebreak',
      textColor: [30, 41, 59], // slate-800
      lineColor: [226, 232, 240], // slate-200
      lineWidth: 0.15,
      font: 'helvetica',
    },
    headStyles: {
      fillColor: [30, 41, 59], // slate-800
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      halign: 'left',
    },
    footStyles: {
      fillColor: [241, 245, 249], // slate-100
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.8,
      lineColor: [148, 163, 184], // slate-400
      lineWidth: 0.25,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252], // slate-50
    },
    columnStyles,
    // Células com trecho «...» são redesenhadas manualmente (principal em
    // negrito + sufixo itálico menor/cinza) e o texto original é zerado.
    // didDrawCell é ESSENCIAL: em willDrawCell o fundo da célula ainda não foi
    // pintado e cobriria o texto redesenhado.
    didDrawCell: (data: any) => {
      if (data.section !== 'body') return
      const column = options.columns[data.column.index]
      const raw = options.rows[data.row.index]?.[column?.dataKey]
      const value = raw !== undefined && raw !== null ? String(raw) : ''
      if (value.includes('«')) {
        drawEmphasizedCell(data.cell, column, value)
      }
    },
    didDrawPage: (data) => {
      // Rodapé da página
      const pageStr = `Página ${data.pageNumber}`
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7)
      doc.setTextColor(148, 163, 184)
      doc.text(
        'CRED10MIX Corretora de Seguros — Sistema de Gestão Financeira',
        margin,
        pageHeight - 8,
      )
      doc.text(pageStr, pageWidth - margin, pageHeight - 8, { align: 'right' })
    },
  })

  const filename = options.filename || slugifyFilename(options.title, options.periodLabel)
  doc.save(filename)
}
