import { Fragment, useState, useCallback, useEffect, useMemo, useRef } from 'react'
import {
  Plus,
  Trash2,
  FileText,
  Table2,
  Receipt,
  Printer,
  ChevronDown,
  CheckSquare,
  Square,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { NfEmissor, NfFechamento } from '@/types'
import {
  getNfFechamentos,
  upsertNfFechamento,
  updateNfFechamento,
  deleteNfFechamento,
} from '@/services/nf-fechamentos'
import {
  getNfEmissores,
  createNfEmissor,
  updateNfEmissor,
  deleteNfEmissor,
} from '@/services/nf-emissores'
import { getErrorMessage } from '@/lib/pocketbase/errors'
import { useToast } from '@/hooks/use-toast'
import { formatCurrency, formatCurrencyDisplay } from '@/lib/utils'
import { maskCnpj } from '@/lib/document-validators'
import {
  exportNfFechamentoPDF,
  exportNfFechamentoExcel,
  periodoDaCompetencia,
} from '@/lib/nf-fechamento-report'

/** Uma linha da grade: emissor + lançamento da competência (ou valores vazios). */
interface NfLinha {
  emissor: NfEmissor
  lancamento: NfFechamento | null
  bruto: string
  iss: string
  liquido: string
  numeroNf: string
  dataEmissao: string // "YYYY-MM-DD" para o input date
  saiuImpressao: boolean
  observacao: string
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

function anosDisponiveis(): number[] {
  const atual = new Date().getFullYear()
  const anos: number[] = []
  for (let a = atual + 2; a >= atual - 4; a--) anos.push(a)
  return anos
}

/**
 * Valor monetário da grade para EXIBIÇÃO/EDIÇÃO: campo sem valor (ausente, 0
 * ou inválido) aparece como "R$ 0,00" — formato pedido pelo usuário, pronto
 * para digitar por cima ao focar. Valores gravados voltam no formato salvo
 * ("R$ 8.844,37").
 */
function valorParaEdicao(v: number | string | undefined | null): string {
  if (v === undefined || v === null || v === '') return 'R$ 0,00'
  const num = typeof v === 'number' ? v : Number(String(v).replace(',', '.'))
  if (!isFinite(num) || num === 0) return 'R$ 0,00'
  return formatCurrencyDisplay(num)
}

/**
 * Parser do campo de valor da grade — o INVERSO de formatarValorDigitando /
 * formatCurrencyDisplay. Valores formatados (SEMPRE com vírgula — "R$ 8.844,37",
 * "R$ 0,00", "0,55") são lidos normalmente. A heurística SEM vírgula existe só
 * para texto cru digitado/colado ("555" → 5,55): dígitos sozinhos são CENTAVOS
 * (estilo caixa registradora, pedido do usuário).
 * REGRA DE OURO: o estado dos campos de valor da grade é SEMPRE formatado com
 * vírgula (setDraftField grava formatCurrencyDisplay/parseValorDigitado do texto
 * formatado, e o onBlur do NfValorInput canoniza para "R$ x,xx") — então o
 * recálculo do líquido e o salvamento lêem SEMPRE valores com vírgula, nunca
 * dígitos crus: parseValorDigitado("555") sobre "R$ 555,00" leria R$ 5,55.
 */
function parseValorDigitado(s: string): number {
  if (!s) return 0
  const t = s.replace(/[^\d,.-]/g, '')
  if (!t) return 0
  if (t.includes(',')) {
    const n = Number(t.replace(/\./g, '').replace(',', '.'))
    return isFinite(n) ? Math.round(n * 100) / 100 : 0
  }
  const centavos = Number(t.replace(/\./g, ''))
  return isFinite(centavos) ? centavos / 100 : 0
}

/**
 * Formata ENQUANTO DIGITA — estilo caixa registradora / terminal de cartão:
 * os dígitos preenchem o valor da DIREITA para a ESQUERDA, começando pelos
 * centavos. "5" → "R$ 0,05", "55" → "R$ 0,55", "555" → "R$ 5,55",
 * "123456" → "R$ 1.234,56". Zeros à esquerda não se acumulam ("005" →
 * "0,05") e tudo que não é dígito (o "R$ " atual, pontos e vírgulas) é
 * ignorado — o valor acumulado é SEMPRE reconstruído dos dígitos.
 */
function formatarValorDigitando(s: string): string {
  const digitos = s.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  if (!digitos) return ''
  const centavos = digitos.padStart(3, '0')
  const inteiro = centavos.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `R$ ${inteiro},${centavos.slice(-2)}`
}

/**
 * Input monetário da grade (Valor Bruto / ISS / Valor Líquido) — estilo caixa
 * registradora / terminal de cartão.
 * - Campo sem valor aparece como "R$ 0,00";
 * - Ao receber foco — por clique OU pela navegação por teclado (Tab/Enter/
 *   setas via alvo.focus()) — seleciona APENAS a parte numérica (o prefixo
 *   "R$ " fica fora da seleção): digitar por cima substitui o valor inteiro
 *   sem tocar no R$;
 * - Digitação preenche da DIREITA para a ESQUERDA: "5" → "R$ 0,05", "55" →
 *   "R$ 0,55", "555" → "R$ 5,55", "123456" → "R$ 1.234,56";
 * - onBlur normaliza para o formato salvo ("R$ 5,55") e continua devolvendo
 *   o valor pelo onChange — o salvamento em si é quem chama (pai).
 */
function NfValorInput({
  id,
  value,
  className,
  onChange,
  onBlur,
  onKeyDown,
  disabled,
  'aria-label': ariaLabel,
}: {
  id: string
  value: string
  className?: string
  onChange: (v: string) => void
  onBlur: () => void
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  disabled?: boolean
  'aria-label': string
}) {
  const ref = useRef<HTMLInputElement>(null)
  // Clique simples (sem arraste) mantém a seleção feita no foco — o mouseup
  // do navegador colapsaria a seleção para o cursor. Arrastar para selecionar
  // parte do valor continua funcionando.
  const mouseDownPosRef = useRef<{ x: number; y: number } | null>(null)
  /** Seleciona SÓ a parte numérica — o prefixo "R$ " fica de fora, então
   * digitar por cima substitui o valor sem tocar no R$. */
  const selecionarValor = () =>
    requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      const idx = el.value.indexOf('R$ ')
      if (idx === -1) {
        el.select()
        return
      }
      const start = idx + 3
      const end = el.value.length
      try {
        el.setSelectionRange(start, end, 'forward')
      } catch {
        el.select()
      }
    })
  return (
    <Input
      ref={ref}
      id={id}
      inputMode="decimal"
      autoComplete="off"
      className={className}
      placeholder="0,00"
      disabled={disabled}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => {
        const novo = formatarValorDigitando(e.target.value)
        onChange(novo)
        // O valor é reconstruído dos dígitos (estilo registradora): o dígito
        // que o usuário digitou entra sempre no FIM do valor formatado —
        // sem isso o cursor ficaria no meio ("R$ |0,05") e a próxima tecla
        // agregaria dígito no lugar errado.
        requestAnimationFrame(() => {
          const el = ref.current
          if (!el || el.value !== novo) return
          try {
            el.setSelectionRange(novo.length, novo.length, 'forward')
          } catch {
            /* input sem seleção (raro) — ignora */
          }
        })
      }}
      onFocus={selecionarValor}
      onMouseDown={(e) => {
        mouseDownPosRef.current = { x: e.clientX, y: e.clientY }
      }}
      onMouseUp={(e) => {
        const p = mouseDownPosRef.current
        if (p && Math.abs(p.x - e.clientX) < 3 && Math.abs(p.y - e.clientY) < 3) selecionarValor()
      }}
      onBlur={() => {
        // Zero (ou vazio) volta SEMPRE como "R$ 0,00" — o formato pedido para o
        // campo — e o parseValorDigitado trata "R$ 0,00" como 0 ao salvar.
        const parsed = parseValorDigitado(value)
        const canon = formatCurrencyDisplay(parsed)
        if (canon !== value) onChange(canon)
        onBlur()
      }}
      onKeyDown={onKeyDown}
    />
  )
}

/** Ordem lógica de tabulação dentro de uma linha da grade. */
const NF_CAMPOS = ['numeroNf', 'dataEmissao', 'bruto', 'iss', 'liquido', 'observacao'] as const
type NfCampo = (typeof NF_CAMPOS)[number]

/** DOM id estável do input de um campo da linha de um emissor — usado pela navegação por teclado. */
function idCampoNf(emissorId: string, campo: NfCampo): string {
  return `nf-grade-${emissorId}-${campo}`
}

/** Mini-cadastro de emissor de NF (nome livre + ramo + CNPJ), dentro da própria aba. */
function EmissorFormDialog({
  open,
  onOpenChange,
  editing,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: NfEmissor | null
  onSubmit: (
    payload: { nome: string; ramo: string; cnpj: string; ativo: boolean },
    editingId: string | null,
  ) => Promise<void>
}) {
  const [nome, setNome] = useState('')
  const [ramo, setRamo] = useState('')
  const [cnpj, setCnpj] = useState('')
  const [ativo, setAtivo] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setNome(editing?.nome || '')
    setRamo(editing?.ramo || '')
    setCnpj(maskCnpj(editing?.cnpj || ''))
    setAtivo(editing ? editing.ativo !== false : true)
  }, [open, editing])

  const isValid = nome.trim().length > 0 && (cnpj === '' || cnpj.replace(/\D/g, '').length === 14)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isValid || saving) return
    setSaving(true)
    try {
      await onSubmit(
        { nome: nome.trim(), ramo: ramo.trim(), cnpj: cnpj.trim(), ativo },
        editing?.id ?? null,
      )
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Editar emissor de NF' : 'Novo emissor de NF'}</DialogTitle>
          <DialogDescription>
            Cadastro de quem EMITE a nota fiscal (independente do cadastro de seguradoras). O CNPJ é
            opcional.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="nf-emissor-nome">Nome do emissor</Label>
            <Input
              id="nf-emissor-nome"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex.: CRED10MIX Corretora"
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nf-emissor-ramo">Ramo</Label>
            <Input
              id="nf-emissor-ramo"
              value={ramo}
              onChange={(e) => setRamo(e.target.value)}
              placeholder="Ex.: Seguros, Consórcio"
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nf-emissor-cnpj">CNPJ (opcional)</Label>
            <Input
              id="nf-emissor-cnpj"
              inputMode="numeric"
              value={cnpj}
              onChange={(e) => setCnpj(maskCnpj(e.target.value))}
              placeholder="00.000.000/0000-00"
              autoComplete="off"
            />
          </div>
          <div className="flex items-center justify-between gap-4 rounded-md border border-slate-200 p-3">
            <div>
              <Label htmlFor="nf-emissor-ativo" className="cursor-pointer">
                Ativo
              </Label>
              <p className="text-xs text-slate-500">
                Inativo sai da grade, mas o histórico fica nos relatórios.
              </p>
            </div>
            <Switch
              id="nf-emissor-ativo"
              checked={ativo}
              onCheckedChange={(v) => setAtivo(v)}
              aria-label="Emissor ativo"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              className="bg-blue-600 hover:bg-blue-700"
              disabled={!isValid || saving}
            >
              {saving ? 'Salvando…' : editing ? 'Salvar alterações' : 'Cadastrar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function NotasFiscaisTab() {
  const { toast } = useToast()
  const now = new Date()
  const [competencia, setCompetencia] = useState(
    `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`,
  )
  const [filtroEmissor, setFiltroEmissor] = useState('all')
  const [soPendentes, setSoPendentes] = useState(false)
  const [fechamentos, setFechamentos] = useState<NfFechamento[]>([])
  const [emissores, setEmissores] = useState<NfEmissor[]>([])
  const [loading, setLoading] = useState(true)
  const [savingRows, setSavingRows] = useState<Set<string>>(new Set())

  const [emissorFormOpen, setEmissorFormOpen] = useState(false)
  const [editingEmissor, setEditingEmissor] = useState<NfEmissor | null>(null)
  const [deleteEmissorId, setDeleteEmissorId] = useState<string | null>(null)
  const [deleteLancamentoId, setDeleteLancamentoId] = useState<string | null>(null)

  // Rascunho de edição inline: chave = id do emissor; valor = linha digitada.
  type NfDraftRow = Partial<
    Pick<NfLinha, 'bruto' | 'iss' | 'liquido' | 'numeroNf' | 'dataEmissao' | 'observacao'>
  >
  const [draft, setDraft] = useState<Record<string, NfDraftRow>>({})

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const [fechs, ems] = await Promise.all([getNfFechamentos(competencia), getNfEmissores()])
      setEmissores(ems)
      setFechamentos(fechs)
      setDraft({})
    } catch (err) {
      toast({
        title: 'Erro ao carregar notas fiscais',
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [competencia, toast])

  /**
   * Recarrega o estado DEPOIS de salvar, sem desmontar a grade.
   * NUNCA usa setLoading(true): o "Carregando…" substitui a <tbody> inteira
   * e destrói o input em edição (era isso que perdia o foco no Tab).
   * Também não limpa o rascunho: o draft é a fonte do que o usuário digitou.
   */
  const loadSilencioso = useCallback(async () => {
    try {
      const [fechs, ems] = await Promise.all([getNfFechamentos(competencia), getNfEmissores()])
      setEmissores(ems)
      setFechamentos(fechs)
    } catch {
      // Silencioso de propósito: um erro aqui não pode interromper a digitação;
      // o erro do upsert em si já é mostrado por quem chamou.
    }
  }, [competencia])

  useEffect(() => {
    loadData()
  }, [loadData])

  const fechamentoByEmissor = useMemo(() => {
    const map = new Map<string, NfFechamento>()
    for (const f of fechamentos) map.set(f.emissor, f)
    return map
  }, [fechamentos])

  const linhas: NfLinha[] = useMemo(() => {
    // Grade = ativos + inativos COM lançamento na competência selecionada.
    // Ordena pelo NOME para que a navegação por teclado (TAB/setas) percorra as
    // linhas sempre na mesma ordem, mesmo depois de um reload silencioso.
    const idsComLancamento = new Set(fechamentos.map((f) => f.emissor))
    return emissores
      .filter((e) => e.ativo || idsComLancamento.has(e.id))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((emissor) => {
        const lancamento = fechamentoByEmissor.get(emissor.id) || null
        const d = draft[emissor.id] || {}
        return {
          emissor,
          lancamento,
          bruto: d.bruto !== undefined ? d.bruto : valorParaEdicao(lancamento?.valor_bruto),
          iss: d.iss !== undefined ? d.iss : valorParaEdicao(lancamento?.valor_iss),
          liquido: d.liquido !== undefined ? d.liquido : valorParaEdicao(lancamento?.valor_liquido),
          numeroNf: d.numeroNf !== undefined ? d.numeroNf : lancamento?.numero_nf || '',
          dataEmissao:
            d.dataEmissao !== undefined
              ? d.dataEmissao
              : lancamento?.data_emissao_nf
                ? String(lancamento.data_emissao_nf).slice(0, 10)
                : '',
          saiuImpressao: lancamento?.saiu_impressao ?? false,
          observacao: d.observacao !== undefined ? d.observacao : lancamento?.observacao || '',
        }
      })
  }, [emissores, fechamentos, fechamentoByEmissor, draft])

  const visiveis = useMemo(() => {
    let base =
      filtroEmissor === 'all' ? linhas : linhas.filter((l) => l.emissor.id === filtroEmissor)
    if (soPendentes) base = base.filter((l) => !l.saiuImpressao)
    return base
  }, [linhas, filtroEmissor, soPendentes])

  // Inativos ficam na mesma página, numa seção recolhida, de onde podem ser reativados.
  const emissoresInativos = useMemo(() => emissores.filter((e) => !e.ativo), [emissores])
  const [inativosOpen, setInativosOpen] = useState(false)

  // Totais: SOMENTE linhas com lançamento (valores digitados) — não conta linha vazia.
  const totais = useMemo(() => {
    const round = (v: number) => Math.round(v * 100) / 100
    const comValor = visiveis.filter((l) => l.lancamento)
    return {
      quantidade: comValor.length,
      bruto: round(comValor.reduce((s, l) => s + (l.lancamento?.valor_bruto || 0), 0)),
      iss: round(comValor.reduce((s, l) => s + (l.lancamento?.valor_iss || 0), 0)),
      liquido: round(comValor.reduce((s, l) => s + (l.lancamento?.valor_liquido || 0), 0)),
    }
  }, [visiveis])

  const setDraftField = (
    emissorId: string,
    field: 'bruto' | 'iss' | 'liquido' | 'numeroNf' | 'dataEmissao' | 'observacao',
    value: string,
  ) => {
    setDraft((prev) => {
      const anterior = prev[emissorId] || {}
      const novo: NfDraftRow = { ...anterior, [field]: value }
      // PREENCHIMENTO AUTOMÁTICO DO VALOR LÍQUIDO — comportamento escolhido:
      // o líquido é SEMPRE o default bruto − ISS enquanto o usuário edita bruto
      // ou ISS. Se ele personalizou o líquido (digitou por cima), a edição NÃO
      // é preservada quando bruto/ISS mudam de novo: mudar bruto ou ISS
      // recalcula o líquido de novo (o cálculo é o default). Digitar no
      // próprio líquido segue livre e é o que fica salvo. Se o ISS for zerado
      // ou limpo, o recálculo usa bruto − 0.
      if (field === 'bruto' || field === 'iss') {
        // BUG 0.0.273 (BRADESCO AUTO: bruto 901,39 + ISS 18,03 → líquido 18,03).
        // Duas causas combinadas:
        // 1) O cálculo lia o OUTRO campo só do RASCUNHO (novo.bruto/novo.iss).
        //    Depois de cada save, limparDraftSalvo apaga o rascunho e o valor
        //    passa a existir só no lançamento — digitar ISS depois do save do
        //    bruto lia bruto = 0 e gravava no líquido −ISS ("R$ -18,03").
        //    Correção: cair para o valor EFETIVO da linha (rascunho OU
        //    lançamento, já mesclados no memo `linhas`).
        // 2) Todo valor que entra no rascunho é NORMALIZADO antes
        //    (parseValorDigitado → formatCurrencyDisplay): formato canônico
        //    "R$ x,xx" (sempre com vírgula), então o parse do outro campo nunca
        //    reinterpreta dígitos crus como centavos.
        const linhaAtual = linhas.find((l) => l.emissor.id === emissorId)
        if (field === 'bruto') {
          novo.bruto = formatCurrencyDisplay(parseValorDigitado(value)) || 'R$ 0,00'
        } else {
          novo.iss = formatCurrencyDisplay(parseValorDigitado(value)) || 'R$ 0,00'
        }
        const bruto = parseValorDigitado(novo.bruto ?? linhaAtual?.bruto ?? '')
        const iss = parseValorDigitado(novo.iss ?? linhaAtual?.iss ?? '')
        // Bruto vazio/zerado: o líquido não vira o ISS negado — fica 0 até o
        // bruto existir. Com bruto preenchido, líquido = bruto − ISS sempre.
        const liquidoCalculado = bruto > 0 ? Math.round((bruto - iss) * 100) / 100 : 0
        novo.liquido = formatCurrencyDisplay(liquidoCalculado) || 'R$ 0,00'
      }
      return { ...prev, [emissorId]: novo }
    })
  }

  /**
   * Navegação por teclado da grade.
   * TAB/Enter: próximo campo na ordem Nº NF → Emissão → Bruto → ISS → Líquido;
   * do último campo pula para o primeiro campo da linha seguinte (visível).
   * Seta ↑/↓: mesma coluna, linha de cima/baixo. Shift+TAB volta.
   */
  const moverFoco = (
    e: { key: string; shiftKey: boolean; preventDefault: () => void },
    emissorId: string,
    campo: NfCampo,
  ) => {
    const colIdx = NF_CAMPOS.indexOf(campo)
    const rowIdx = visiveis.findIndex((l) => l.emissor.id === emissorId)
    if (rowIdx < 0) return
    let nextRow = rowIdx
    let nextCol = colIdx
    if (e.key === 'Tab' && e.shiftKey) {
      nextCol = colIdx - 1
      if (nextCol < 0) {
        nextCol = NF_CAMPOS.length - 1
        nextRow = rowIdx - 1
      }
    } else if (e.key === 'Tab' || e.key === 'Enter') {
      nextCol = colIdx + 1
      if (nextCol >= NF_CAMPOS.length) {
        nextCol = 0
        nextRow = rowIdx + 1
      }
    } else if (e.key === 'ArrowDown') {
      nextRow = rowIdx + 1
    } else if (e.key === 'ArrowUp') {
      nextRow = rowIdx - 1
    } else {
      return
    }
    if (nextRow < 0 || nextRow >= visiveis.length) return // TAB natural para fora da grade
    e.preventDefault()
    const alvo = document.getElementById(
      idCampoNf(visiveis[nextRow].emissor.id, NF_CAMPOS[nextCol]),
    )
    alvo?.focus()
  }

  const onKeyDownCampo = (emissorId: string, campo: NfCampo) => (e: React.KeyboardEvent) => {
    if (e.key === 'Tab' || e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      moverFoco(e, emissorId, campo)
    }
  }

  /**
   * Depois de salvar, remove do rascunho SOMENTE os campos que continuam com o
   * valor que foi salvo (eles passam a vir do banco, já formatados). Se o
   * usuário seguiu digitando em outro campo da MESMA linha enquanto o upsert
   * voava, esse campo continua no rascunho — nada do que ele digitou se perde.
   */
  const limparDraftSalvo = (linha: NfLinha) => {
    const id = linha.emissor.id
    setDraft((prev) => {
      const atual = prev[id] || {}
      const restante: NfDraftRow = { ...atual }
      const salvos: Array<[keyof NfDraftRow, string]> = [
        ['bruto', linha.bruto],
        ['iss', linha.iss],
        ['liquido', linha.liquido],
        ['numeroNf', linha.numeroNf],
        ['dataEmissao', linha.dataEmissao],
        ['observacao', linha.observacao],
      ]
      let mudou = false
      for (const [campo, valor] of salvos) {
        if (restante[campo] !== undefined && restante[campo] === valor) {
          delete restante[campo]
          mudou = true
        }
      }
      if (!mudou) return prev
      if (Object.keys(restante).length === 0) {
        const { [id]: _removido, ...outros } = prev
        return outros
      }
      return { ...prev, [id]: restante }
    })
  }

  /** Salva (upsert) a linha: cria o lançamento se ainda não existir. */
  const handleSalvarLinha = async (linha: NfLinha) => {
    const bruto = parseValorDigitado(linha.bruto)
    const iss = parseValorDigitado(linha.iss)
    const liquido = parseValorDigitado(linha.liquido)
    const temValores = bruto > 0 || iss > 0 || liquido > 0
    const temMetadados =
      linha.numeroNf.trim() !== '' || linha.dataEmissao !== '' || linha.observacao.trim() !== ''
    if (linha.lancamento) {
      // Nada mudou desde o último save: não regrava nem dispara toast.
      const igual =
        linha.lancamento.valor_bruto === bruto &&
        linha.lancamento.valor_iss === iss &&
        linha.lancamento.valor_liquido === liquido &&
        (linha.lancamento.numero_nf || '') === linha.numeroNf.trim() &&
        (linha.lancamento.data_emissao_nf || '') === linha.dataEmissao &&
        (linha.lancamento.observacao || '') === linha.observacao
      if (igual) return
    } else if (!temValores && !temMetadados) {
      // Nada digitado e sem lançamento: nada a fazer.
      return
    }
    setSavingRows((prev) => new Set(prev).add(linha.emissor.id))
    try {
      if (!temValores && linha.lancamento) {
        // Valores esvaziados: apaga o lançamento (linha volta a ficar em branco).
        await deleteNfFechamento(linha.lancamento.id)
        toast({ title: `Lançamento de ${linha.emissor.nome} removido` })
      } else {
        await upsertNfFechamento({
          emissor: linha.emissor.id,
          competencia,
          valor_bruto: bruto,
          valor_iss: iss,
          valor_liquido: liquido,
          numero_nf: linha.numeroNf.trim(),
          data_emissao_nf: linha.dataEmissao || null,
          saiu_impressao: linha.saiuImpressao,
          observacao: linha.observacao,
          nf_emitida: linha.lancamento?.nf_emitida ?? false,
        })
        toast({ title: `Lançamento de ${linha.emissor.nome} salvo` })
      }
      // Recarrega SEM setLoading e sem limpar os outros rascunhos: o
      // "Carregando…" substituía a <tbody> inteira e destruía o input em
      // edição — era isso que fazia o TAB perder o foco.
      await loadSilencioso()
      limparDraftSalvo(linha)
    } catch (err) {
      toast({
        title: `Erro ao salvar ${linha.emissor.nome}`,
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    } finally {
      setSavingRows((prev) => {
        const next = new Set(prev)
        next.delete(linha.emissor.id)
        return next
      })
    }
  }

  /** Checkbox "Saiu na impressão": exige lançamento; cria-o vazio se necessário. */
  const handleToggleImpressao = async (linha: NfLinha) => {
    const novoEstado = !linha.saiuImpressao
    setSavingRows((prev) => new Set(prev).add(linha.emissor.id))
    try {
      const base = {
        emissor: linha.emissor.id,
        competencia,
        valor_bruto: parseValorDigitado(linha.bruto),
        valor_iss: parseValorDigitado(linha.iss),
        valor_liquido: parseValorDigitado(linha.liquido),
        numero_nf: linha.numeroNf.trim(),
        data_emissao_nf: linha.dataEmissao || null,
        saiu_impressao: novoEstado,
        observacao: linha.observacao,
        nf_emitida: linha.lancamento?.nf_emitida ?? false,
      }
      if (linha.lancamento && linha.lancamento.saiu_impressao === novoEstado) {
        // Marcação já estava nesse estado: só garante os valores digitados
        // (rascunho pode ter mudado desde o último save) e sai sem regravar.
        const igual =
          linha.lancamento.valor_bruto === base.valor_bruto &&
          linha.lancamento.valor_iss === base.valor_iss &&
          linha.lancamento.valor_liquido === base.valor_liquido &&
          (linha.lancamento.numero_nf || '') === base.numero_nf &&
          (linha.lancamento.data_emissao_nf || '') === linha.dataEmissao &&
          (linha.lancamento.observacao || '') === linha.observacao
        if (igual) return
      }
      await upsertNfFechamento(base)
      await loadSilencioso()
    } catch (err) {
      toast({
        title: `Erro ao marcar ${linha.emissor.nome}`,
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    } finally {
      setSavingRows((prev) => {
        const next = new Set(prev)
        next.delete(linha.emissor.id)
        return next
      })
    }
  }

  /**
   * "Marcar todos": alterna a flag "saiu na impressão" de TODAS as linhas
   * VISÍVEIS (respeita emissor/pendentes/competência atuais). Se todas as
   * visíveis já estão marcadas, DESMARCA todas — um único botão alternado.
   * Cada linha com lançamento é atualizada; linha sem lançamento é CRIADA
   * (upsert) já marcada. Preserva valores/nº NF/dados do rascunho não salvos,
   * exatamente como o toggle individual. Um único reload silencioso no fim.
   */
  const handleMarcarTodos = async () => {
    const alvoEstado = !visiveis.every((l) => l.saiuImpressao)
    if (visiveis.length === 0) return
    setSavingRows((prev) => {
      const next = new Set(prev)
      for (const l of visiveis) next.add(l.emissor.id)
      return next
    })
    try {
      for (const linha of visiveis) {
        // Upsert: atualiza quem já tem lançamento, CRIA para quem não tem —
        // sempre no estado alvo e com os valores do rascunho (nada digitado
        // se perde no lote).
        await upsertNfFechamento({
          emissor: linha.emissor.id,
          competencia,
          valor_bruto: parseValorDigitado(linha.bruto),
          valor_iss: parseValorDigitado(linha.iss),
          valor_liquido: parseValorDigitado(linha.liquido),
          numero_nf: linha.numeroNf.trim(),
          data_emissao_nf: linha.dataEmissao || null,
          saiu_impressao: alvoEstado,
          observacao: linha.observacao,
          nf_emitida: linha.lancamento?.nf_emitida ?? false,
        })
      }
      toast({
        title: alvoEstado
          ? `${visiveis.length} emissor(es) marcados para impressão`
          : `${visiveis.length} emissor(es) desmarcados`,
      })
      await loadSilencioso()
    } catch (err) {
      toast({
        title: 'Erro ao marcar emissores em lote',
        description: getErrorMessage(err),
        variant: 'destructive',
      })
      await loadSilencioso()
    } finally {
      setSavingRows((prev) => {
        const next = new Set(prev)
        for (const l of visiveis) next.delete(l.emissor.id)
        return next
      })
    }
  }

  const handleReativarEmissor = async (emissor: NfEmissor) => {
    try {
      await updateNfEmissor(emissor.id, { ativo: true })
      toast({ title: `${emissor.nome} reativado` })
      await loadData()
    } catch (err) {
      toast({
        title: 'Erro ao reativar emissor',
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    }
  }

  const handleSalvarEmissor = async (
    payload: { nome: string; ramo: string; cnpj: string; ativo: boolean },
    editingId: string | null,
  ) => {
    try {
      if (editingId) {
        await updateNfEmissor(editingId, payload)
        toast({ title: 'Emissor atualizado' })
      } else {
        await createNfEmissor(payload)
        toast({ title: 'Emissor cadastrado' })
      }
      await loadData()
    } catch (err: any) {
      const msg = typeof err?.response === 'object' ? JSON.stringify(err.response) : String(err)
      const isDuplicado =
        err?.status === 400 && /must be unique|unique/i.test(msg) && /nome/.test(msg)
      toast({
        title: 'Erro ao salvar emissor',
        description: isDuplicado
          ? 'Já existe um emissor com este nome e ramo nesta organização. Para emissores de seguradoras com atuação em vários ramos (ex.: BRADESCO AUTO e BRADESCO VIDA), cadastre cada um com o ramo correspondente.'
          : getErrorMessage(err),
        variant: 'destructive',
      })
    }
  }

  const handleDeleteEmissor = async () => {
    if (!deleteEmissorId) return
    try {
      await deleteNfEmissor(deleteEmissorId)
      toast({ title: 'Emissor excluído' })
      setDeleteEmissorId(null)
      loadData()
    } catch (err) {
      // Regra do PocketBase: não deixa excluir emissor com lançamentos vinculados.
      toast({
        title: 'Não foi possível excluir',
        description:
          getErrorMessage(err) || 'Este emissor tem lançamentos vinculados. Exclua-os primeiro.',
        variant: 'destructive',
      })
      setDeleteEmissorId(null)
    }
  }

  const handleDeleteLancamento = async () => {
    if (!deleteLancamentoId) return
    try {
      await deleteNfFechamento(deleteLancamentoId)
      toast({ title: 'Lançamento excluído' })
      setDeleteLancamentoId(null)
      loadData()
    } catch (err) {
      toast({
        title: 'Erro ao excluir lançamento',
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    }
  }

  const exportar = (tipo: 'pdf' | 'excel') => {
    if (!/^(0[1-9]|1[0-2])\/\d{4}$/.test(competencia)) {
      toast({ title: 'Competência inválida', variant: 'destructive' })
      return
    }
    // Relatórios usam TODOS os emissores (ativos e inativos): loadData não filtra por
    // ativo, então o histórico de um emissor desativado continua no PDF/Excel.
    const dados = {
      fechamentos: fechamentos,
      emissores: emissores,
      competencia,
      period: periodoDaCompetencia(competencia),
      emissorFiltro:
        filtroEmissor !== 'all' ? emissores.find((e) => e.id === filtroEmissor)?.nome : undefined,
      somentePendentes: soPendentes,
    }
    if (tipo === 'pdf') {
      exportNfFechamentoPDF(dados)
      toast({ title: 'PDF gerado' })
    } else {
      exportNfFechamentoExcel(dados)
      toast({ title: 'Planilha gerada' })
    }
  }

  const [mesStr, anoStr] = competencia.split('/')
  const mesIdx = parseInt(mesStr, 10) - 1
  const competenciaLabel = MESES[mesIdx] && anoStr ? `${MESES[mesIdx]} de ${anoStr}` : competencia

  return (
    <div className="space-y-4">
      <Card className="border-slate-200 shadow-xs">
        <CardHeader className="p-4 pb-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Receipt className="w-5 h-5 text-blue-600" />
              <CardTitle className="text-base font-bold text-slate-900">
                Notas Fiscais — {competenciaLabel}
              </CardTitle>
            </div>
            <CardDescription className="text-xs text-slate-500 mt-1">
              Preencha bruto, ISS e líquido direto na linha. O quadradinho antes do nome marca a
              nota para o PDF da competência — só as marcadas entram.
            </CardDescription>
          </div>
          <Button
            size="sm"
            className="bg-blue-600 hover:bg-blue-700 shrink-0"
            onClick={() => {
              setEditingEmissor(null)
              setEmissorFormOpen(true)
            }}
          >
            <Plus className="w-4 h-4 mr-1.5" /> Novo emissor
          </Button>
        </CardHeader>
        <CardContent className="p-4 pt-0 space-y-3">
          {/* Filtros: competência (mês/ano) + emissor */}
          <div className="flex flex-col lg:flex-row items-stretch lg:items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="nf-comp-mes">Competência</Label>
              <div className="flex gap-2">
                <Select
                  value={mesStr || ''}
                  onValueChange={(v) => setCompetencia(`${v}/${anoStr || now.getFullYear()}`)}
                >
                  <SelectTrigger id="nf-comp-mes" className="w-[150px]">
                    <SelectValue placeholder="Mês" />
                  </SelectTrigger>
                  <SelectContent>
                    {MESES.map((m, i) => (
                      <SelectItem key={m} value={String(i + 1).padStart(2, '0')}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={anoStr || ''}
                  onValueChange={(v) => setCompetencia(`${mesStr || '01'}/${v}`)}
                >
                  <SelectTrigger className="w-[100px]" aria-label="Ano da competência">
                    <SelectValue placeholder="Ano" />
                  </SelectTrigger>
                  <SelectContent>
                    {anosDisponiveis().map((a) => (
                      <SelectItem key={a} value={String(a)}>
                        {a}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nf-filtro-pendentes">Emissão</Label>
              <div className="flex items-center gap-2 h-9 px-3 border rounded-md bg-white">
                <Checkbox
                  id="nf-filtro-pendentes"
                  checked={soPendentes}
                  onCheckedChange={(v) => setSoPendentes(v === true)}
                  aria-label="Somente pendentes de impressão"
                />
                <label
                  htmlFor="nf-filtro-pendentes"
                  className="text-sm text-slate-700 cursor-pointer select-none whitespace-nowrap"
                >
                  Somente pendentes de impressão
                </label>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nf-filtro-emissor">Filtrar por emissor</Label>
              <Select value={filtroEmissor} onValueChange={setFiltroEmissor}>
                <SelectTrigger id="nf-filtro-emissor" className="lg:w-[220px]">
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos os emissores</SelectItem>
                  {emissores.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex gap-2 lg:ml-auto">
              <Button
                variant="outline"
                size="sm"
                onClick={handleMarcarTodos}
                disabled={loading || visiveis.length === 0 || savingRows.size > 0}
                aria-label={
                  visiveis.length > 0 && visiveis.every((l) => l.saiuImpressao)
                    ? 'Desmarcar todas as linhas visíveis'
                    : 'Marcar todas as linhas visíveis'
                }
              >
                {visiveis.length > 0 && visiveis.every((l) => l.saiuImpressao) ? (
                  <Square className="w-4 h-4 mr-1.5" />
                ) : (
                  <CheckSquare className="w-4 h-4 mr-1.5" />
                )}
                {visiveis.length > 0 && visiveis.every((l) => l.saiuImpressao)
                  ? 'Desmarcar todos'
                  : 'Marcar todos'}
              </Button>
              <Button variant="outline" size="sm" onClick={() => exportar('pdf')}>
                <Printer className="w-4 h-4 mr-1.5" /> Gerar PDF
              </Button>
              <Button variant="outline" size="sm" onClick={() => exportar('excel')}>
                <Table2 className="w-4 h-4 mr-1.5" /> Excel
              </Button>
            </div>
          </div>

          {/* Grade única: um emissor por linha, editável inline */}
          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700 min-w-[1180px]">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b text-xs uppercase tracking-wider">
                <tr>
                  <th className="p-3">Emissor</th>
                  <th className="p-3">CNPJ</th>
                  <th className="p-3 text-center">Nº da NF</th>
                  <th className="p-3 text-center">Emissão da NF</th>
                  <th className="p-3 text-right">Valor bruto</th>
                  <th className="p-3 text-right">ISS</th>
                  <th className="p-3 text-right">Valor líquido</th>
                  <th className="p-3">Observação</th>
                  <th className="p-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="text-center p-6 text-slate-500 text-sm">
                      Carregando…
                    </td>
                  </tr>
                ) : visiveis.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="text-center p-6 text-slate-500 text-sm">
                      Nenhum emissor nesta competência. Use “Novo emissor” para cadastrar quem emite
                      a nota fiscal — depois é só preencher os valores direto na linha.
                    </td>
                  </tr>
                ) : (
                  visiveis.map((linha) => {
                    const saving = savingRows.has(linha.emissor.id)
                    const temLancamento = !!linha.lancamento
                    return (
                      <tr
                        key={linha.emissor.id}
                        className={
                          temLancamento
                            ? 'hover:bg-slate-50/70'
                            : 'bg-slate-50/30 hover:bg-slate-50/70'
                        }
                      >
                        <td className="p-2">
                          <div className="flex items-center gap-2">
                            <Checkbox
                              checked={linha.saiuImpressao}
                              disabled={saving}
                              onCheckedChange={() => handleToggleImpressao(linha)}
                              title="Marcar como emitida"
                              aria-label={`Marcar ${linha.emissor.nome} como emitida`}
                              onKeyDown={(e) => {
                                // NAVEGAÇÃO ABAIXO: mantém o comportamento nativo do
                                // checkbox — a barra de ESPAÇO marca/desmarca (Radix já
                                // faz isso); apenas Enter não deve submeter nada.
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  handleToggleImpressao(linha)
                                }
                              }}
                            />
                            <div className="font-semibold text-slate-900 leading-tight">
                              {linha.emissor.nome}
                            </div>
                            {!linha.emissor.ativo && (
                              <span className="text-[10px] uppercase text-slate-400 border border-slate-300 rounded px-1">
                                inativo
                              </span>
                            )}
                          </div>
                          {linha.emissor.ramo && (
                            <div className="text-xs text-slate-500">{linha.emissor.ramo}</div>
                          )}
                        </td>
                        <td className="p-2 text-slate-600 text-xs">{linha.emissor.cnpj || '—'}</td>
                        <td className="p-2 text-center">
                          <Input
                            id={idCampoNf(linha.emissor.id, 'numeroNf')}
                            className="h-8 w-[110px] text-center"
                            aria-label={`Número da NF de ${linha.emissor.nome}`}
                            placeholder="Ex.: 000123"
                            autoComplete="off"
                            value={linha.numeroNf}
                            onChange={(e) =>
                              setDraftField(linha.emissor.id, 'numeroNf', e.target.value)
                            }
                            onBlur={() => handleSalvarLinha(linha)}
                            onKeyDown={onKeyDownCampo(linha.emissor.id, 'numeroNf')}
                          />
                        </td>
                        <td className="p-2 text-center">
                          <Input
                            id={idCampoNf(linha.emissor.id, 'dataEmissao')}
                            type="date"
                            className="h-8 w-[140px]"
                            aria-label={`Data de emissão da NF de ${linha.emissor.nome}`}
                            value={linha.dataEmissao}
                            onChange={(e) =>
                              setDraftField(linha.emissor.id, 'dataEmissao', e.target.value)
                            }
                            onBlur={() => handleSalvarLinha(linha)}
                            onKeyDown={onKeyDownCampo(linha.emissor.id, 'dataEmissao')}
                          />
                        </td>
                        <td className="p-2 text-right">
                          <NfValorInput
                            id={idCampoNf(linha.emissor.id, 'bruto')}
                            className="h-8 w-[110px] text-right ml-auto"
                            aria-label={`Valor bruto de ${linha.emissor.nome}`}
                            value={linha.bruto}
                            onChange={(v) => setDraftField(linha.emissor.id, 'bruto', v)}
                            onBlur={() => handleSalvarLinha(linha)}
                            onKeyDown={onKeyDownCampo(linha.emissor.id, 'bruto')}
                          />
                        </td>
                        <td className="p-2 text-right">
                          <NfValorInput
                            id={idCampoNf(linha.emissor.id, 'iss')}
                            className="h-8 w-[100px] text-right ml-auto"
                            aria-label={`ISS de ${linha.emissor.nome}`}
                            value={linha.iss}
                            onChange={(v) => setDraftField(linha.emissor.id, 'iss', v)}
                            onBlur={() => handleSalvarLinha(linha)}
                            onKeyDown={onKeyDownCampo(linha.emissor.id, 'iss')}
                          />
                        </td>
                        <td className="p-2 text-right">
                          <NfValorInput
                            id={idCampoNf(linha.emissor.id, 'liquido')}
                            className="h-8 w-[110px] text-right ml-auto"
                            aria-label={`Valor líquido de ${linha.emissor.nome}`}
                            value={linha.liquido}
                            onChange={(v) => setDraftField(linha.emissor.id, 'liquido', v)}
                            onBlur={() => handleSalvarLinha(linha)}
                            onKeyDown={onKeyDownCampo(linha.emissor.id, 'liquido')}
                          />
                        </td>
                        <td className="p-2">
                          <Input
                            id={idCampoNf(linha.emissor.id, 'observacao')}
                            className="h-8 w-[220px] max-w-full"
                            aria-label={`Observação da NF de ${linha.emissor.nome}`}
                            placeholder="Detalhe da nota (opcional)"
                            autoComplete="off"
                            value={linha.observacao}
                            title={linha.observacao.length > 40 ? linha.observacao : undefined}
                            onChange={(e) =>
                              setDraftField(linha.emissor.id, 'observacao', e.target.value)
                            }
                            onBlur={() => handleSalvarLinha(linha)}
                            onKeyDown={onKeyDownCampo(linha.emissor.id, 'observacao')}
                          />
                        </td>
                        <td className="p-2 text-right">
                          <div className="flex justify-end gap-1 items-center">
                            {saving && (
                              <span className="text-[10px] text-slate-400 mr-1" role="status">
                                salvando…
                              </span>
                            )}
                            {temLancamento && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 w-8 p-0 text-red-600 hover:text-red-800"
                                title="Excluir lançamento"
                                aria-label={`Excluir lançamento de ${linha.emissor.nome}`}
                                onClick={() => setDeleteLancamentoId(linha.lancamento!.id)}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-slate-500 hover:text-slate-800"
                              title="Editar emissor"
                              aria-label={`Editar emissor ${linha.emissor.nome}`}
                              onClick={() => {
                                setEditingEmissor(linha.emissor)
                                setEmissorFormOpen(true)
                              }}
                            >
                              <FileText className="w-4 h-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
                {visiveis.length > 0 && !loading && (
                  <Fragment>
                    <tr className="bg-slate-100 font-bold text-slate-900">
                      <td className="p-3" colSpan={4}>
                        Total{' '}
                        {soPendentes
                          ? '(somente pendentes de impressão)'
                          : filtroEmissor !== 'all'
                            ? '(filtro ativo)'
                            : 'da competência'}{' '}
                        — {totais.quantidade} lançamento(s)
                      </td>
                      <td className="p-3 text-right">{formatCurrency(totais.bruto)}</td>
                      <td className="p-3 text-right">{formatCurrency(totais.iss)}</td>
                      <td className="p-3 text-right">{formatCurrency(totais.liquido)}</td>
                      <td className="p-3" />
                      <td className="p-3" />
                    </tr>
                  </Fragment>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Emissores inativos: acessíveis na MESMA página, reativáveis. */}
      {emissoresInativos.length > 0 && (
        <Collapsible open={inativosOpen} onOpenChange={setInativosOpen}>
          <Card className="border-slate-200 shadow-xs">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="w-full flex items-center justify-between gap-2 p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
                aria-expanded={inativosOpen}
              >
                <span className="text-sm font-semibold text-slate-700">
                  Inativos ({emissoresInativos.length})
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 transition-transform ${inativosOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="px-4 pb-4">
                <p className="text-xs text-slate-500 mb-3">
                  Emissores desativados não aparecem na grade da competência — mas seus lançamentos
                  antigos continuam nos relatórios PDF/Excel e nos totais.
                </p>
                <ul className="divide-y divide-slate-100 border rounded-md">
                  {emissoresInativos.map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-3 p-3">
                      <div>
                        <div className="font-medium text-slate-800 text-sm">{e.nome}</div>
                        <div className="text-xs text-slate-500">
                          {e.ramo || ''}
                          {e.ramo && e.cnpj ? ' — ' : ''}
                          {e.cnpj || ''}
                        </div>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleReativarEmissor(e)}
                        >
                          Reativar
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 w-8 p-0 text-slate-500 hover:text-slate-800"
                          title="Editar emissor"
                          aria-label={`Editar emissor ${e.nome}`}
                          onClick={() => {
                            setEditingEmissor(e)
                            setEmissorFormOpen(true)
                          }}
                        >
                          <FileText className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 w-8 p-0 text-red-600 hover:text-red-800"
                          title="Excluir emissor"
                          aria-label={`Excluir emissor ${e.nome}`}
                          onClick={() => setDeleteEmissorId(e.id)}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </CollapsibleContent>
          </Card>
        </Collapsible>
      )}

      <EmissorFormDialog
        open={emissorFormOpen}
        onOpenChange={(open) => {
          setEmissorFormOpen(open)
          if (!open) setEditingEmissor(null)
          else loadData()
        }}
        editing={editingEmissor}
        onSubmit={handleSalvarEmissor}
      />

      <AlertDialog
        open={!!deleteEmissorId}
        onOpenChange={(open) => !open && setDeleteEmissorId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir emissor</AlertDialogTitle>
            <AlertDialogDescription>
              Excluir este emissor de nota fiscal? Se ele tiver lançamentos, a exclusão será negada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={handleDeleteEmissor}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!deleteLancamentoId}
        onOpenChange={(open) => !open && setDeleteLancamentoId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar exclusão</AlertDialogTitle>
            <AlertDialogDescription>
              Excluir este lançamento de nota fiscal? Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={handleDeleteLancamento}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
