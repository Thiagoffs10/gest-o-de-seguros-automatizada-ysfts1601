import { useState, useCallback, useEffect, useMemo } from 'react'
import { Plus, Pencil, Trash2, FileText, Table2, Receipt } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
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
import { Switch } from '@/components/ui/switch'
import { Seguradora, NfFechamento } from '@/types'
import {
  getNfFechamentos,
  upsertNfFechamento,
  updateNfFechamento,
  deleteNfFechamento,
  CreateNfFechamentoPayload,
} from '@/services/nf-fechamentos'
import { getErrorMessage } from '@/lib/pocketbase/errors'
import { useToast } from '@/hooks/use-toast'
import { formatCurrency, formatCurrencyDisplay, parseCurrencyInput } from '@/lib/utils'
import { formatDateDisplay, todayLocalDate } from '@/lib/utils'
import { exportNfFechamentoPDF, exportNfFechamentoExcel } from '@/lib/nf-fechamento-report'
import { periodoDaCompetencia } from '@/lib/nf-fechamento-report'

interface NotasFiscaisTabProps {
  seguradoras: Seguradora[]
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

/** Formulário do lançamento: todos os valores são digitados à mão (portal da seguradora). */
function LancamentoForm({
  open,
  onOpenChange,
  seguradoras,
  competencia,
  editing,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  seguradoras: Seguradora[]
  competencia: string
  editing: NfFechamento | null
  onSubmit: (payload: CreateNfFechamentoPayload, editingId: string | null) => Promise<void>
}) {
  const [seguradoraId, setSeguradoraId] = useState('')
  const [valorBruto, setValorBruto] = useState('')
  const [valorIss, setValorIss] = useState('')
  const [valorLiquido, setValorLiquido] = useState('')
  const [observacao, setObservacao] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setSeguradoraId(editing?.seguradora || '')
    setValorBruto(editing ? formatCurrencyDisplay(editing.valor_bruto) : '')
    setValorIss(editing ? formatCurrencyDisplay(editing.valor_iss) : '')
    setValorLiquido(editing ? formatCurrencyDisplay(editing.valor_liquido) : '')
    setObservacao(editing?.observacao || '')
  }, [open, editing])

  const isEditing = !!editing

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!seguradoraId || saving) return
    setSaving(true)
    try {
      await onSubmit(
        {
          seguradora: seguradoraId,
          competencia,
          valor_bruto: parseCurrencyInput(valorBruto),
          valor_iss: parseCurrencyInput(valorIss),
          valor_liquido: parseCurrencyInput(valorLiquido),
          observacao,
        },
        editing?.id ?? null,
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? 'Editar lançamento' : 'Novo lançamento'} — {competencia}
          </DialogTitle>
          <DialogDescription>
            Digite os valores exatamente como o portal da seguradora informa. O sistema não calcula
            nada automaticamente.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="nf-seguradora">Seguradora</Label>
            <Select value={seguradoraId} onValueChange={setSeguradoraId} disabled={isEditing}>
              <SelectTrigger id="nf-seguradora">
                <SelectValue placeholder="Selecione a seguradora" />
              </SelectTrigger>
              <SelectContent>
                {seguradoras.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="nf-bruto">Valor bruto</Label>
              <Input
                id="nf-bruto"
                inputMode="decimal"
                placeholder="0,00"
                value={valorBruto}
                onChange={(e) => setValorBruto(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nf-iss">ISS</Label>
              <Input
                id="nf-iss"
                inputMode="decimal"
                placeholder="0,00"
                value={valorIss}
                onChange={(e) => setValorIss(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nf-liquido">Valor líquido</Label>
              <Input
                id="nf-liquido"
                inputMode="decimal"
                placeholder="0,00"
                value={valorLiquido}
                onChange={(e) => setValorLiquido(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nf-observacao">Observação (opcional)</Label>
            <Input
              id="nf-observacao"
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              className="bg-blue-600 hover:bg-blue-700"
              aria-disabled={!seguradoraId || saving}
              onClick={(e) => {
                if (!seguradoraId || saving) e.preventDefault()
              }}
            >
              {saving ? 'Salvando…' : isEditing ? 'Salvar alterações' : 'Lançar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function NotasFiscaisTab({ seguradoras }: NotasFiscaisTabProps) {
  const { toast } = useToast()
  const now = new Date()
  const [competencia, setCompetencia] = useState(
    `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`,
  )
  const [filtroSeguradora, setFiltroSeguradora] = useState('all')
  const [lancamentos, setLancamentos] = useState<NfFechamento[]>([])
  const [loading, setLoading] = useState(true)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<NfFechamento | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const data = await getNfFechamentos(competencia)
      setLancamentos(data)
    } catch (err) {
      toast({
        title: 'Erro ao carregar lançamentos',
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    } finally {
      setLoading(false)
    }
  }, [competencia, toast])

  useEffect(() => {
    loadData()
  }, [loadData])

  const seguradoraById = useMemo(() => {
    const map = new Map<string, Seguradora>()
    for (const s of seguradoras) map.set(s.id, s)
    return map
  }, [seguradoras])

  const visiveis = useMemo(
    () =>
      filtroSeguradora === 'all'
        ? lancamentos
        : lancamentos.filter((l) => l.seguradora === filtroSeguradora),
    [lancamentos, filtroSeguradora],
  )

  const totais = useMemo(() => {
    const round = (v: number) => Math.round(v * 100) / 100
    return {
      bruto: round(visiveis.reduce((s, l) => s + (Number(l.valor_bruto) || 0), 0)),
      iss: round(visiveis.reduce((s, l) => s + (Number(l.valor_iss) || 0), 0)),
      liquido: round(visiveis.reduce((s, l) => s + (Number(l.valor_liquido) || 0), 0)),
    }
  }, [visiveis])

  const nomeSeguradora = (id: string) => seguradoraById.get(id)?.nome ?? '—'
  const cnpjSeguradora = (id: string) => seguradoraById.get(id)?.cnpj ?? ''

  const handleSave = async (payload: CreateNfFechamentoPayload, editingId: string | null) => {
    try {
      if (editingId) {
        // Edição preserva o status de NF emitida (só os valores mudam).
        await updateNfFechamento(editingId, {
          valor_bruto: payload.valor_bruto,
          valor_iss: payload.valor_iss,
          valor_liquido: payload.valor_liquido,
          observacao: payload.observacao,
        })
      } else {
        await upsertNfFechamento(payload)
      }
      toast({ title: 'Lançamento salvo!' })
      setFormOpen(false)
      setEditing(null)
      loadData()
    } catch (err) {
      toast({
        title: 'Erro ao salvar lançamento',
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    }
  }

  const handleToggleEmitida = async (l: NfFechamento) => {
    const novoEstado = !l.nf_emitida
    try {
      await updateNfFechamento(l.id, {
        nf_emitida: novoEstado,
        data_emissao_nf: novoEstado ? todayLocalDate() : null,
      })
      toast({ title: novoEstado ? 'NF marcada como emitida' : 'NF desmarcada' })
      loadData()
    } catch (err) {
      toast({
        title: 'Erro ao atualizar status da NF',
        description: getErrorMessage(err),
        variant: 'destructive',
      })
    }
  }

  const handleDelete = async () => {
    if (!deleteId) return
    try {
      await deleteNfFechamento(deleteId)
      toast({ title: 'Lançamento excluído' })
      setDeleteId(null)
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
    const dados = {
      fechamentos: visiveis,
      seguradoras,
      competencia,
      period: periodoDaCompetencia(competencia),
      seguradoraFiltro: filtroSeguradora !== 'all' ? nomeSeguradora(filtroSeguradora) : undefined,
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
              Valores informados manualmente conforme o portal de cada seguradora. O sistema não
              calcula ISS nem deriva nada das comissões.
            </CardDescription>
          </div>
          <Button
            size="sm"
            className="bg-blue-600 hover:bg-blue-700 shrink-0"
            onClick={() => {
              setEditing(null)
              setFormOpen(true)
            }}
          >
            <Plus className="w-4 h-4 mr-1.5" /> Novo lançamento
          </Button>
        </CardHeader>
        <CardContent className="p-4 pt-0 space-y-3">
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
              <Label htmlFor="nf-filtro-seguradora">Filtrar por seguradora</Label>
              <Select value={filtroSeguradora} onValueChange={setFiltroSeguradora}>
                <SelectTrigger id="nf-filtro-seguradora" className="lg:w-[220px]">
                  <SelectValue placeholder="Todas" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas as seguradoras</SelectItem>
                  {seguradoras.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex gap-2 lg:ml-auto">
              <Button variant="outline" size="sm" onClick={() => exportar('pdf')}>
                <FileText className="w-4 h-4 mr-1.5" /> Gerar PDF
              </Button>
              <Button variant="outline" size="sm" onClick={() => exportar('excel')}>
                <Table2 className="w-4 h-4 mr-1.5" /> Excel
              </Button>
            </div>
          </div>

          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b text-xs uppercase tracking-wider">
                <tr>
                  <th className="p-3">Seguradora</th>
                  <th className="p-3">CNPJ</th>
                  <th className="p-3 text-right">Valor bruto</th>
                  <th className="p-3 text-right">ISS</th>
                  <th className="p-3 text-right">Líquido</th>
                  <th className="p-3">NF emitida</th>
                  <th className="p-3">Observação</th>
                  <th className="p-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="text-center p-6 text-slate-500 text-sm">
                      Carregando lançamentos…
                    </td>
                  </tr>
                ) : visiveis.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center p-6 text-slate-500 text-sm">
                      Nenhum lançamento nesta competência. Use “Novo lançamento” para registrar os
                      valores do portal da seguradora.
                    </td>
                  </tr>
                ) : (
                  visiveis.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="p-3 font-semibold text-slate-900">
                        {nomeSeguradora(l.seguradora)}
                      </td>
                      <td className="p-3 text-slate-600">{cnpjSeguradora(l.seguradora) || '—'}</td>
                      <td className="p-3 text-right">{formatCurrency(l.valor_bruto)}</td>
                      <td className="p-3 text-right">{formatCurrency(l.valor_iss)}</td>
                      <td className="p-3 text-right font-semibold">
                        {formatCurrency(l.valor_liquido)}
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={l.nf_emitida}
                            aria-label={`Alternar NF emitida de ${nomeSeguradora(l.seguradora)}`}
                            onCheckedChange={() => handleToggleEmitida(l)}
                          />
                          {l.nf_emitida ? (
                            <Badge className="bg-green-100 text-green-800 hover:bg-green-100">
                              NF EMITIDA
                              {l.data_emissao_nf
                                ? ` em ${formatDateDisplay(l.data_emissao_nf)}`
                                : ''}
                            </Badge>
                          ) : (
                            <span className="text-xs text-slate-400">Pendente</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-slate-600 max-w-[220px] truncate">
                        {l.observacao || '—'}
                      </td>
                      <td className="p-3 text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 text-blue-600 hover:text-blue-800"
                            title="Editar lançamento"
                            aria-label={`Editar lançamento de ${nomeSeguradora(l.seguradora)}`}
                            onClick={() => {
                              setEditing(l)
                              setFormOpen(true)
                            }}
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 text-red-600 hover:text-red-800"
                            title="Excluir lançamento"
                            aria-label={`Excluir lançamento de ${nomeSeguradora(l.seguradora)}`}
                            onClick={() => setDeleteId(l.id)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
                {visiveis.length > 0 && (
                  <tr className="bg-slate-100 font-bold text-slate-900">
                    <td className="p-3" colSpan={2}>
                      Total da competência
                    </td>
                    <td className="p-3 text-right">{formatCurrency(totais.bruto)}</td>
                    <td className="p-3 text-right">{formatCurrency(totais.iss)}</td>
                    <td className="p-3 text-right">{formatCurrency(totais.liquido)}</td>
                    <td className="p-3" colSpan={3} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <LancamentoForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open)
          if (!open) setEditing(null)
        }}
        seguradoras={seguradoras}
        competencia={competencia}
        editing={editing}
        onSubmit={handleSave}
      />

      <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar exclusão</AlertDialogTitle>
            <AlertDialogDescription>
              Excluir este lançamento de nota fiscal? Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={handleDelete}>
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
