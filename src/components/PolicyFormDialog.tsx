import { useState, useEffect, useRef } from 'react'
import {
  Plus,
  Info,
  ExternalLink,
  SlidersHorizontal,
  Sparkles,
  Loader2,
  FileText,
  RefreshCw,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { ClientFormDialog } from '@/components/ClientFormDialog'
import { createClient } from '@/services/clients'
import { useToast } from '@/hooks/use-toast'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { TIPOS_DE_SEGURO, TIPOS_DE_VENDA } from '@/lib/constants'
import { ImportarPropostaPdfModal } from '@/components/ImportarPropostaPdfModal'
import { PropostaImportadaConferida } from '@/services/importacao/proposta-service'
import {
  Client,
  Seguradora,
  Parceiro,
  Policy,
  ModeloComissao,
  TipoSeguro,
  Produto,
  TipoModeloComissao,
  TIPOS_NATIVOS_RECEBIMENTO,
  FaseModelo,
  ParcelaModelo,
} from '@/types'
import { getModelosComissao, findSuggestedModelo } from '@/services/modelos-comissao'
import { getTiposSeguro } from '@/services/tipos-seguro'
import { getProdutos } from '@/services/produtos'
import { ClientAutocomplete } from '@/components/ClientAutocomplete'
import type { FieldErrors } from '@/lib/pocketbase/errors'
import { toUpperPT, toUpperTrim } from '@/lib/normalize-text'
import {
  formatCurrency,
  formatCurrencyDisplay,
  parseCurrencyInput,
  formatDateForInput,
  todayLocalDate,
  toLocalDate,
  formatBRDate,
} from '@/lib/utils'
import { getPolicy } from '@/services/policies'

const DEFAULT_FORM = {
  client: '',
  seguradora: '',
  numero_proposta: '',
  policy_number: '',
  tipo_de_seguro: 'Auto',
  placa: '',
  chassi: '',
  modelo_veiculo: '',
  ano_fabricacao: '',
  ano_modelo: '',
  valor_bruto: 0,
  valor_liquido: 0,
  forma_pagamento: '',
  parcelas: '',
  forma_recebimento: '',
  qtde_parcelas_esperadas: '',
  obs_forma_recebimento: '',
  commission_percent: 0,
  commission: 0,
  iss: 0,
  tipo_de_venda: 'Produção Própria',
  observacao_indicacao: '',
  parceiro: '',
  percentual_repasse: 50,
  valor_repasse: 0,
  notes: '',
  start_date: todayLocalDate(),
  end_date: toLocalDate(new Date(Date.now() + 365 * 86400000)),
  nao_renovavel: false,
  status: 'Ativa',
  previous_policy: '',
  modelo_comissao: '',
  comissao_personalizada: false,
  comissao_personalizada_config: null,
  motivo_personalizacao: '',
  personalizada_tipo_modelo: 'A_VISTA' as TipoModeloComissao,
  personalizada_qtd_competencias: 6,
  personalizada_percentual_recorrente: 5,
  personalizada_horizonte_meses: 12,
  personalizada_fases: [
    { mes_inicio: 1, mes_fim: 3, percentual: 100 },
    { mes_inicio: 4, mes_fim: null, percentual: 2 },
  ] as FaseModelo[],
  ajuste_manual_excepcional: false,
}
interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (data: any) => Promise<void>
  clients: Client[]
  seguradoras: Seguradora[]
  parceiros: Parceiro[]
  initialData?: Partial<Policy>
  title?: string
  fieldErrors?: FieldErrors
  submitLabel?: string
}

function FieldErr({ message }: { message?: string }) {
  if (!message) return null
  return <p className="text-xs text-red-500 mt-0.5">{message}</p>
}

function RecebimentoParametros({
  tipo,
  form,
  set,
}: {
  tipo: TipoModeloComissao
  form: any
  set: (key: string, val: any) => void
}) {
  if (tipo === 'PARCELADA') {
    return (
      <div>
        <Label className="text-[11px] text-slate-700">Quantidade de Competências</Label>
        <Input
          type="number"
          min="1"
          max="36"
          className="bg-white h-8 text-xs mt-0.5 max-w-[120px]"
          value={form.personalizada_qtd_competencias || 6}
          onChange={(e) =>
            set('personalizada_qtd_competencias', Math.max(1, parseInt(e.target.value || '1', 10)))
          }
        />
      </div>
    )
  }

  if (tipo === 'RECORRENTE') {
    return (
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label className="text-[11px] text-slate-700">% Mensal Recorrente</Label>
          <Input
            type="number"
            step="0.1"
            className="bg-white h-8 text-xs mt-0.5"
            value={form.personalizada_percentual_recorrente || form.commission_percent || 5}
            onChange={(e) => set('personalizada_percentual_recorrente', Number(e.target.value))}
          />
        </div>
        <div>
          <Label className="text-[11px] text-slate-700">Horizonte (meses)</Label>
          <Input
            type="number"
            min="1"
            max="36"
            className="bg-white h-8 text-xs mt-0.5"
            value={form.personalizada_horizonte_meses || 12}
            onChange={(e) =>
              set('personalizada_horizonte_meses', parseInt(e.target.value || '12', 10))
            }
          />
        </div>
      </div>
    )
  }

  if (tipo === 'POR_FASES') {
    return (
      <div className="space-y-2 p-2.5 bg-purple-50/50 rounded border border-purple-200/60">
        <div className="flex items-center justify-between">
          <Label className="text-[11px] font-bold text-purple-900">
            Linhas de Fase (Período + Percentual)
          </Label>
          <button
            type="button"
            onClick={() => {
              const currentFases: FaseModelo[] = form.personalizada_fases || []
              const lastFase = currentFases[currentFases.length - 1]
              const proxInicio = lastFase
                ? lastFase.mes_fim
                  ? lastFase.mes_fim + 1
                  : lastFase.mes_inicio + 1
                : 1
              set('personalizada_fases', [
                ...currentFases,
                { mes_inicio: proxInicio, mes_fim: null, percentual: 5 },
              ])
            }}
            className="text-[10px] text-purple-700 hover:text-purple-900 font-semibold underline"
          >
            + Adicionar Fase
          </button>
        </div>

        <div className="space-y-1.5">
          {(form.personalizada_fases || []).map((fase: FaseModelo, idx: number) => (
            <div
              key={idx}
              className="flex items-center gap-1.5 text-xs bg-white p-1.5 rounded border border-slate-200"
            >
              <span className="text-[10px] font-bold text-slate-500 w-10 shrink-0">
                Fase {idx + 1}
              </span>
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-slate-500">Mês</span>
                <Input
                  type="number"
                  min="1"
                  className="h-7 w-12 text-xs px-1 text-center"
                  value={fase.mes_inicio}
                  onChange={(e) => {
                    const newFases = [...(form.personalizada_fases || [])]
                    newFases[idx] = {
                      ...newFases[idx],
                      mes_inicio: Math.max(1, parseInt(e.target.value || '1', 10)),
                    }
                    set('personalizada_fases', newFases)
                  }}
                />
                <span className="text-[10px] text-slate-500">a</span>
                <Input
                  type="number"
                  min={fase.mes_inicio}
                  placeholder="Fim"
                  title="Deixe em branco para fase aberta"
                  className="h-7 w-12 text-xs px-1 text-center"
                  value={fase.mes_fim ?? ''}
                  onChange={(e) => {
                    const newFases = [...(form.personalizada_fases || [])]
                    const val = e.target.value === '' ? null : parseInt(e.target.value, 10)
                    newFases[idx] = {
                      ...newFases[idx],
                      mes_fim: val != null && !isNaN(val) ? val : null,
                    }
                    set('personalizada_fases', newFases)
                  }}
                />
              </div>
              <div className="flex items-center gap-1 ml-auto">
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="%"
                  className="h-7 w-14 text-xs px-1 text-right"
                  value={fase.percentual}
                  onChange={(e) => {
                    const newFases = [...(form.personalizada_fases || [])]
                    newFases[idx] = {
                      ...newFases[idx],
                      percentual: Number(e.target.value || 0),
                    }
                    set('personalizada_fases', newFases)
                  }}
                />
                <span className="text-[11px] text-slate-500">%</span>
                {(form.personalizada_fases || []).length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const newFases = (form.personalizada_fases || []).filter(
                        (_: any, i: number) => i !== idx,
                      )
                      set('personalizada_fases', newFases)
                    }}
                    className="text-slate-400 hover:text-red-500 ml-1 text-xs"
                    title="Remover fase"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (tipo === 'POR_ESGOTAMENTO') {
    const comissaoLiq = Math.max(
      0,
      Math.round((Number(form.commission || 0) - Number(form.iss || 0)) * 100) / 100,
    )
    return (
      <div className="p-2.5 bg-blue-50/70 border border-blue-200 rounded-md text-[11px] text-slate-700">
        <p className="font-medium text-blue-900">Por saldo/esgotamento:</p>
        <p className="mt-0.5 text-slate-600">
          O saldo total esperado é a Comissão Líquida Prevista desta apólice (R${' '}
          {comissaoLiq.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}). O sistema não
          calcula nem exibe estimativa de parcela e não exige valor manual; cada recebimento
          registrado reduzirá o saldo a receber até sua total quitação.
        </p>
      </div>
    )
  }

  return null
}

export function PolicyFormDialog({
  open,
  onOpenChange,
  onSubmit,
  clients: initialClients,
  seguradoras,
  parceiros,
  initialData,
  title = 'Registrar Nova Apólice',
  fieldErrors = {},
  submitLabel = 'Salvar Apólice',
}: Props) {
  const { toast } = useToast()
  const [clientsList, setClientsList] = useState<Client[]>(initialClients)
  const [isNewClientOpen, setIsNewClientOpen] = useState(false)
  const [form, setForm] = useState<any>({ ...DEFAULT_FORM })

  useEffect(() => {
    setClientsList(initialClients)
  }, [initialClients])
  const [loading, setLoading] = useState(false)
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const [modelosList, setModelosList] = useState<ModeloComissao[]>([])
  const [tiposSeguroList, setTiposSeguroList] = useState<TipoSeguro[]>([])
  const [produtosList, setProdutosList] = useState<Produto[]>([])
  const [modeloAtivo, setModeloAtivo] = useState<ModeloComissao | null>(null)
  const [isImportarPropostaOpen, setIsImportarPropostaOpen] = useState(false)
  const [camposFaltantesDestaque, setCamposFaltantesDestaque] = useState<string[]>([])
  const [previousPolicyInfo, setPreviousPolicyInfo] = useState<{
    id: string
    policy_number?: string
    numero_proposta?: string
    seguradoraNome?: string
    end_date?: string
    clientName?: string
  } | null>(null)
  const skipAuto = useRef(true)
  // Lembra o ramo com que o diálogo abriu: o switch "Não renovável" só reage a
  // TROCA de ramo, preservando o valor salvo ao reabrir uma apólice existente.
  const ramoAberturaRef = useRef<string | null>(null)

  useEffect(() => {
    if (open) {
      getModelosComissao()
        .then(setModelosList)
        .catch(() => {})
      getTiposSeguro()
        .then(setTiposSeguroList)
        .catch(() => {})
      getProdutos('ativo = true')
        .then(setProdutosList)
        .catch(() => {})
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    skipAuto.current = true
    ramoAberturaRef.current = null
    if (initialData) {
      const exp = initialData.expand as any
      const vBruto = initialData.valor_bruto != null ? Number(initialData.valor_bruto) : 0
      const vLiquido =
        initialData.valor_liquido != null
          ? Number(initialData.valor_liquido)
          : initialData.premium_amount != null
            ? Number(initialData.premium_amount)
            : 0
      const commPercent =
        initialData.commission_percent != null ? Number(initialData.commission_percent) : 0
      const commVal =
        initialData.commission != null
          ? Number(initialData.commission)
          : Math.round(((vLiquido * commPercent) / 100) * 100) / 100
      const issVal = initialData.iss != null ? Number(initialData.iss) : 0

      const pRepasse =
        initialData.percentual_repasse != null
          ? Number(initialData.percentual_repasse)
          : initialData.valor_repasse != null && vLiquido > 0
            ? Math.round((Number(initialData.valor_repasse) / vLiquido) * 100 * 100) / 100
            : 50

      const vRepasse =
        initialData.valor_repasse != null
          ? Number(initialData.valor_repasse)
          : Math.round(((vLiquido * pRepasse) / 100) * 100) / 100

      const customCfg = initialData.comissao_personalizada_config || {}
      setForm({
        ...DEFAULT_FORM,
        client: initialData.client || (exp?.client?.id ?? ''),
        seguradora: initialData.seguradora || (exp?.seguradora?.id ?? ''),
        numero_proposta: initialData.numero_proposta || '',
        policy_number: initialData.policy_number || '',
        tipo_de_seguro: initialData.tipo_de_seguro || initialData.coverage_type || 'Auto',
        placa: initialData.placa || '',
        chassi: initialData.chassi || '',
        modelo_veiculo: initialData.modelo_veiculo || '',
        ano_fabricacao: initialData.ano_fabricacao || '',
        ano_modelo: initialData.ano_modelo || '',
        valor_bruto: vBruto,
        valor_liquido: vLiquido,
        forma_pagamento: initialData.forma_pagamento || '',
        parcelas: initialData.parcelas != null ? initialData.parcelas : '',
        forma_recebimento: initialData.forma_recebimento || '',
        qtde_parcelas_esperadas:
          initialData.qtde_parcelas_esperadas != null ? initialData.qtde_parcelas_esperadas : '',
        obs_forma_recebimento: initialData.obs_forma_recebimento || '',
        commission_percent: commPercent,
        commission: commVal,
        iss: issVal,
        tipo_de_venda: initialData.tipo_de_venda || 'Produção Própria',
        observacao_indicacao: initialData.observacao_indicacao || '',
        parceiro: initialData.parceiro || (exp?.parceiro?.id ?? ''),
        percentual_repasse: pRepasse,
        valor_repasse: vRepasse,
        notes: initialData.notes || '',
        start_date: formatDateForInput(initialData.start_date) || DEFAULT_FORM.start_date,
        end_date: formatDateForInput(initialData.end_date) || '',
        nao_renovavel: Boolean(initialData.nao_renovavel),
        status: initialData.status || 'Ativa',
        previous_policy: initialData.previous_policy || '',
        modelo_comissao: initialData.modelo_comissao || '',
        comissao_personalizada: Boolean(initialData.comissao_personalizada),
        comissao_personalizada_config: initialData.comissao_personalizada_config || null,
        motivo_personalizacao: '',
        personalizada_tipo_modelo: customCfg.tipo_modelo || 'A_VISTA',
        personalizada_qtd_competencias: customCfg.quantidade_competencias || 6,
        personalizada_percentual_recorrente: customCfg.percentual_recorrente || 5,
        personalizada_horizonte_meses: customCfg.recorrencia_meses_horizonte || 12,
        personalizada_fases:
          customCfg.fases && customCfg.fases.length > 0
            ? customCfg.fases
            : [
                { mes_inicio: 1, mes_fim: 3, percentual: 100 },
                { mes_inicio: 4, mes_fim: null, percentual: 2 },
              ],
        ajuste_manual_excepcional: Boolean(customCfg.ajuste_manual_excepcional),
      })
      if (initialData.modelo_comissao) {
        const m = modelosList.find((x) => x.id === initialData.modelo_comissao)
        if (m) setModeloAtivo(m)
      }
    } else {
      setForm({ ...DEFAULT_FORM })
      setModeloAtivo(null)
      setPreviousPolicyInfo(null)
    }
    setValidationErrors({})
    setTimeout(() => {
      skipAuto.current = false
    }, 100)
  }, [open, initialData])

  // Se initialData tiver previous_policy (ex: vindo da proposta ou renovação), busca dados da apólice anterior para visualização clara
  useEffect(() => {
    if (!open) return
    const prevId = form.previous_policy || initialData?.previous_policy
    if (prevId) {
      getPolicy(prevId)
        .then((p) => {
          if (p) {
            setPreviousPolicyInfo({
              id: p.id,
              policy_number: p.policy_number,
              numero_proposta: p.numero_proposta,
              seguradoraNome: p.expand?.seguradora?.nome,
              end_date: p.end_date,
              clientName: p.expand?.client?.name,
            })
          }
        })
        .catch(() => {})
    } else {
      setPreviousPolicyInfo(null)
    }
  }, [open, form.previous_policy, initialData?.previous_policy])

  const set = (key: string, val: any) => {
    setForm((prev: any) => ({ ...prev, [key]: val }))
    if (validationErrors[key]) {
      setValidationErrors((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  const handlePropostaImportada = async (conferida: PropostaImportadaConferida) => {
    const p = conferida.proposta
    let clientId = ''

    // Se achou cliente existente, usa ele
    if (conferida.clienteExistente) {
      clientId = conferida.clienteExistente.id
    } else if (p.segurado.nome && p.segurado.cpfCnpj) {
      // Cria cliente automaticamente ou pré-preenche respeitando PF/PJ
      try {
        const isPJ = p.segurado.tipoPessoa === 'PJ'
        const novoCli = await createClient({
          name: toUpperTrim(p.segurado.nome),
          tipo_pessoa: isPJ ? 'PJ' : 'PF',
          cpf: !isPJ ? p.segurado.cpfCnpj : undefined,
          cnpj: isPJ ? p.segurado.cpfCnpj : undefined,
          birth_date: !isPJ ? p.segurado.dataNascimento || undefined : undefined,
          email: p.segurado.email ? p.segurado.email.toLowerCase().trim() : undefined,
          phone: p.segurado.telefone || undefined,
          cep: p.segurado.cep || undefined,
          rua: toUpperTrim(p.segurado.rua) || undefined,
          numero: toUpperTrim(p.segurado.numero) || undefined,
          bairro: toUpperTrim(p.segurado.bairro) || undefined,
          cidade: toUpperTrim(p.segurado.cidade) || undefined,
          estado: toUpperTrim(p.segurado.estado) || undefined,
          notes:
            !p.condutorPrincipal.mesmoQueSegurado && p.condutorPrincipal.nome
              ? `[CONDUTOR PRINCIPAL: ${toUpperTrim(p.condutorPrincipal.nome)}]`
              : undefined,
        })
        setClientsList((prev) => [novoCli, ...prev])
        clientId = novoCli.id
        toast({
          title: 'Cliente pré-cadastrado!',
          description: `${novoCli.name} (${isPJ ? 'Pessoa Jurídica' : 'Pessoa Física'}) cadastrado a partir dos dados do PDF.`,
        })
      } catch (errCli) {
        console.warn('Erro ao auto-cadastrar cliente da proposta:', errCli)
      }
    }

    // Registra condutor principal nas anotações se for separado
    let notasCondutor = ''
    if (!p.condutorPrincipal.mesmoQueSegurado && p.condutorPrincipal.nome) {
      notasCondutor = `Condutor Principal: ${p.condutorPrincipal.nome} (CPF: ${p.condutorPrincipal.cpf || 'Não informado'})`
    }

    // Destacar campos faltantes
    const faltantesKeys = p.camposFaltantes.map((cf) => cf.campo)
    setCamposFaltantesDestaque(faltantesKeys)

    // Atualiza info da apólice anterior para feedback visual imediato no formulário
    if (conferida.renovacaoPolicyCorrespondente) {
      setPreviousPolicyInfo({
        id: conferida.renovacaoPolicyCorrespondente.id,
        policy_number: conferida.renovacaoPolicyCorrespondente.policy_number,
        numero_proposta: conferida.renovacaoPolicyCorrespondente.numero_proposta,
        seguradoraNome: conferida.renovacaoPolicyCorrespondente.expand?.seguradora?.nome,
        end_date: conferida.renovacaoPolicyCorrespondente.end_date,
        clientName: conferida.renovacaoPolicyCorrespondente.expand?.client?.name,
      })
    }

    // Preenche o formulário da apólice
    setForm((prev: any) => ({
      ...prev,
      client: clientId || prev.client,
      seguradora: conferida.seguradoraIdCorrespondente || prev.seguradora,
      numero_proposta: toUpperTrim(p.numeroProposta) || prev.numero_proposta,
      policy_number: toUpperTrim(p.numeroApolice) || '', // apólice fica vazia aguardando emissão
      tipo_de_seguro: p.tipoSeguro || prev.tipo_de_seguro,
      placa: toUpperTrim(p.veiculo.placa) || prev.placa,
      chassi: toUpperTrim(p.veiculo.chassi) || prev.chassi,
      modelo_veiculo: toUpperTrim(p.veiculo.marcaModelo) || prev.modelo_veiculo,
      ano_fabricacao: p.veiculo.anoFabricacao || prev.ano_fabricacao,
      ano_modelo: p.veiculo.anoModelo || prev.ano_modelo,
      valor_bruto: p.premioTotal || prev.valor_bruto,
      valor_liquido: p.premioLiquido || prev.valor_liquido,
      forma_pagamento: p.formaPagamento || prev.forma_pagamento,
      parcelas: p.quantidadeParcelas || prev.parcelas,
      start_date: p.vigenciaInicio || prev.start_date,
      end_date: p.vigenciaFim || prev.end_date,
      nao_renovavel: isRamoSemRenovacao(p.tipoSeguro || prev.tipo_de_seguro),
      previous_policy: conferida.renovacaoPolicyCorrespondente?.id || prev.previous_policy,
      notes: (() => {
        const partes: string[] = []
        if (prev.notes) partes.push(prev.notes)
        if (notasCondutor) partes.push(notasCondutor)
        if (p.observacoesApolice) partes.push(p.observacoesApolice)
        return toUpperPT(partes.join('\n'))
      })(),
    }))

    toast({
      title: 'Formulário pré-preenchido!',
      description: 'Revise os dados importados antes de salvar.',
    })
  }

  // Sugestão automática de modelo por Seguradora + Produto ao trocar
  useEffect(() => {
    if (!open || initialData || form.comissao_personalizada) return
    if (form.seguradora || form.tipo_de_seguro) {
      findSuggestedModelo(form.seguradora, form.tipo_de_seguro).then((sugestao) => {
        if (sugestao) {
          set('modelo_comissao', sugestao.id)
          setModeloAtivo(sugestao)
          if (sugestao.percentual_padrao && Number(sugestao.percentual_padrao) > 0) {
            set('commission_percent', Number(sugestao.percentual_padrao))
          }
        } else {
          // Se não houver modelo cadastrado para essa combinação, limpa sem assumir modelo silenciosamente
          set('modelo_comissao', '')
          setModeloAtivo(null)
        }
      })
    }
  }, [form.seguradora, form.tipo_de_seguro, open, initialData, form.comissao_personalizada])

  const selectedSeguradora = seguradoras.find((s) => s.id === form.seguradora)
  const impostoPercentual = selectedSeguradora?.imposto_percentual ?? 0
  const comissaoLiquida = Math.round(((form.commission || 0) - (form.iss || 0)) * 100) / 100

  // 1. Calculate Gross Commission based on Valor Líquido and Commission %
  useEffect(() => {
    if (skipAuto.current) return
    const v = form.valor_liquido != null ? Number(form.valor_liquido) : 0
    const p = form.commission_percent != null ? Number(form.commission_percent) : 0
    const comm = Math.round(((v * p) / 100) * 100) / 100
    setForm((prev: any) => ({ ...prev, commission: comm }))
  }, [form.valor_liquido, form.commission_percent])

  // 2. Calculate ISS based on Gross Commission and Seguradora Imposto %
  useEffect(() => {
    if (skipAuto.current) return
    const comm = form.commission != null ? Number(form.commission) : 0
    const issVal = Math.round(((comm * (impostoPercentual || 0)) / 100) * 100) / 100
    setForm((prev: any) => ({ ...prev, iss: issVal }))
  }, [form.commission, form.seguradora, impostoPercentual])

  // 3. Calculate Repasse to Partner based on Valor Líquido and % Repasse (apenas se % Repasse mudar e valor não for fixado em 0 manualmente)
  useEffect(() => {
    if (skipAuto.current) return
    if (form.tipo_de_venda === 'Parceiro') {
      // Se o percentual de repasse for 0 explicitamente, repasse é 0
      const vLiquido = form.valor_liquido != null ? Number(form.valor_liquido) : 0
      const pRepasse = form.percentual_repasse != null ? Number(form.percentual_repasse) : 0
      if (pRepasse === 0) {
        setForm((prev: any) => ({ ...prev, valor_repasse: 0 }))
      } else {
        const repasse = Math.round(((vLiquido * pRepasse) / 100) * 100) / 100
        setForm((prev: any) => ({ ...prev, valor_repasse: repasse }))
      }
    }
  }, [form.tipo_de_venda, form.valor_liquido, form.percentual_repasse])

  // Ramos sem renovação (decisão do usuário): consórcio, viagem e saúde.
  const isRamoSemRenovacao = (ramo: string) =>
    ['CONSÓRCIO', 'CONSORCIO', 'VIAGEM', 'SAÚDE', 'SAUDE'].includes((ramo || '').toUpperCase())

  const isConsorcio = (ramo: string) =>
    ['CONSÓRCIO', 'CONSORCIO'].includes((ramo || '').toUpperCase())

  // Auto-marca o switch "Não renovável" conforme o ramo escolhido
  // (Consórcio/Viagem/Saúde = ligado; demais = desligado). O usuário pode
  // religar/desligar manualmente depois — trocar o ramo volta ao automático.
  // Na abertura do diálogo o valor salvo é preservado (só reage a TROCA de ramo).
  useEffect(() => {
    if (!open) {
      ramoAberturaRef.current = ''
      return
    }
    if (ramoAberturaRef.current === form.tipo_de_seguro) return
    ramoAberturaRef.current = form.tipo_de_seguro
    setForm((prev: any) => ({ ...prev, nao_renovavel: isRamoSemRenovacao(prev.tipo_de_seguro) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.tipo_de_seguro, open])

  const handleStartDateChange = (value: string) => {
    set('start_date', value)
    // Consórcio não tem data de fim: NUNCA preencher automaticamente ao
    // digitar a data de início (evita data fabricada de +1 ano).
    if (isConsorcio(value) || isConsorcio(form.tipo_de_seguro)) return
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const parts = value.split('-')
      const nextYear = parseInt(parts[0], 10) + 1
      const nextYearStr = `${nextYear}-${parts[1]}-${parts[2]}`
      set('end_date', nextYearStr)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!form.client) errs.client = 'Selecione um cliente'
    if (!form.start_date) errs.start_date = 'Data de início é obrigatória'
    // Consórcio não tem data de fim: o prazo é o próprio parcelamento.
    if (!form.end_date && !isConsorcio(form.tipo_de_seguro)) {
      errs.end_date = 'Data de fim é obrigatória'
    }
    if (form.tipo_de_venda === 'Parceiro' && !form.parceiro) {
      errs.parceiro = 'Selecione um parceiro'
    }

    if (Object.keys(errs).length > 0) {
      setValidationErrors(errs)
      return
    }
    setValidationErrors({})
    setLoading(true)
    try {
      // Apólice sem data de fim (ex.: consórcio): sem renewal_date, a esteira
      // de renovação não se aplica a ela.
      const endDate = form.end_date ? new Date(form.end_date + 'T00:00:00') : null
      const renewalDate = endDate ? toLocalDate(new Date(endDate.getTime() - 30 * 86400000)) : null

      // Montar config de comissão personalizada se o usuário escolheu personalizar
      // Configuração de recebimento da comissão na apólice:
      // Sempre que selecionado um tipo nativo, salva no comissao_personalizada_config para que
      // o motor de previsão gere as competências exatamente de acordo com a modalidade escolhida.
      const tipoEscolhido = form.personalizada_tipo_modelo || 'A_VISTA'
      const customConfigPayload = {
        tipo_modelo: tipoEscolhido,
        percentual_padrao: form.commission_percent,
        total_bruto_previsto: form.commission != null ? Number(form.commission) : 0,
        total_liquido_previsto: comissaoLiquida,
        ajuste_manual_excepcional: Boolean(form.ajuste_manual_excepcional),
        quantidade_competencias:
          tipoEscolhido === 'PARCELADA'
            ? Number(form.personalizada_qtd_competencias || 1)
            : undefined,
        percentual_recorrente:
          tipoEscolhido === 'RECORRENTE'
            ? Number(form.personalizada_percentual_recorrente || form.commission_percent || 0)
            : undefined,
        recorrencia_meses_horizonte:
          tipoEscolhido === 'RECORRENTE' || tipoEscolhido === 'POR_FASES'
            ? Number(form.personalizada_horizonte_meses || 12)
            : undefined,
        fases: tipoEscolhido === 'POR_FASES' ? form.personalizada_fases || [] : undefined,
      }

      await onSubmit({
        ...form,
        comissao_personalizada: Boolean(form.comissao_personalizada),
        nao_renovavel: Boolean(form.nao_renovavel),
        end_date: form.end_date || null,
        renewal_date: renewalDate,
        comissao_personalizada_config: customConfigPayload,
      })
    } catch {
      setLoading(false)
    } finally {
      setLoading(false)
    }
  }

  const err = (f: string) => fieldErrors[f]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <DialogTitle>{title}</DialogTitle>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsImportarPropostaOpen(true)}
              className="h-8 text-xs text-blue-600 hover:text-blue-700 hover:bg-blue-50 border-blue-200"
            >
              <FileText className="w-3.5 h-3.5 mr-1" />
              Importar Proposta (PDF)
            </Button>
          </div>
        </DialogHeader>

        {camposFaltantesDestaque.length > 0 && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
            <strong>Atenção:</strong> Alguns dados obrigatórios não estavam no PDF e precisam ser
            revisados manualmente.
          </div>
        )}

        {form.previous_policy && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-md text-xs text-emerald-900 flex items-center justify-between gap-2">
            <div>
              <span className="font-bold flex items-center gap-1">
                <RefreshCw className="w-3.5 h-3.5 text-emerald-600" />
                Renovação vinculada à apólice anterior:
              </span>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                {previousPolicyInfo?.policy_number
                  ? `Nº ${previousPolicyInfo.policy_number}`
                  : previousPolicyInfo?.numero_proposta
                    ? `Proposta ${previousPolicyInfo.numero_proposta}`
                    : `ID ${form.previous_policy}`}
                {previousPolicyInfo?.seguradoraNome
                  ? ` • ${previousPolicyInfo.seguradoraNome}`
                  : ''}
                {previousPolicyInfo?.end_date
                  ? ` (vence em ${formatBRDate(previousPolicyInfo.end_date)})`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                set('previous_policy', '')
                setPreviousPolicyInfo(null)
              }}
              className="text-[10px] text-slate-400 hover:text-red-600 underline"
              title="Remover vínculo de renovação"
            >
              Remover vínculo
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <Label className="text-xs font-semibold">Cliente *</Label>
              <button
                type="button"
                onClick={() => setIsNewClientOpen(true)}
                className="text-[11px] text-blue-600 hover:text-blue-800 font-medium flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Novo Cliente
              </button>
            </div>
            <ClientAutocomplete
              clients={clientsList}
              value={form.client}
              onChange={(v: string) => set('client', v)}
              placeholder="Buscar cliente por nome..."
            />
            <FieldErr message={err('client') || validationErrors.client} />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs font-semibold">Nº da proposta (opcional)</Label>
              <Input
                className="uppercase"
                value={form.numero_proposta || ''}
                onChange={(e) => set('numero_proposta', toUpperPT(e.target.value))}
                placeholder="Ex: PROP-12345"
              />
              <FieldErr message={err('numero_proposta') || validationErrors.numero_proposta} />
            </div>
            <div>
              <Label className="text-xs font-semibold">Nº da apólice (opcional)</Label>
              <Input
                className="uppercase"
                value={form.policy_number || ''}
                onChange={(e) => set('policy_number', toUpperPT(e.target.value))}
                placeholder="Ex: AP-987654"
              />
              <FieldErr message={err('policy_number') || validationErrors.policy_number} />
            </div>
          </div>

          <div>
            <Label className="text-xs font-semibold">Seguradora</Label>
            <Select value={form.seguradora} onValueChange={(v) => set('seguradora', v)}>
              <SelectTrigger>
                <SelectValue placeholder="Selecione" />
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

          <div>
            <Label className="text-xs font-semibold">Ramo / Tipo de Seguro</Label>
            <Select value={form.tipo_de_seguro} onValueChange={(v) => set('tipo_de_seguro', v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {/* Ramos existentes no sistema */}
                {tiposSeguroList.length > 0
                  ? tiposSeguroList.map((t) => (
                      <SelectItem key={t.id || t.nome} value={t.nome}>
                        {t.nome}
                      </SelectItem>
                    ))
                  : TIPOS_DE_SEGURO.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                {/* Produtos comerciais da seguradora selecionada (se houver) */}
                {produtosList.filter(
                  (p) => !form.seguradora || !p.seguradora || p.seguradora === form.seguradora,
                ).length > 0 && (
                  <>
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t mt-1">
                      Produtos Comerciais Específicos
                    </div>
                    {produtosList
                      .filter(
                        (p) =>
                          !form.seguradora || !p.seguradora || p.seguradora === form.seguradora,
                      )
                      .map((p) => (
                        <SelectItem key={`prod-${p.id}`} value={p.nome}>
                          {p.nome}
                        </SelectItem>
                      ))}
                  </>
                )}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-2 mt-2 rounded-md border bg-slate-50 px-3 py-2">
              <Switch
                id="nao-renovavel"
                checked={Boolean(form.nao_renovavel)}
                onCheckedChange={(checked) => set('nao_renovavel', checked)}
              />
              <Label
                htmlFor="nao-renovavel"
                className="text-xs font-medium cursor-pointer select-none"
              >
                Não renovável — sem lembrete de renovação
              </Label>
              {Boolean(form.nao_renovavel) && (
                <span className="ml-auto text-[10px] text-slate-400 hidden sm:inline">
                  {isConsorcio(form.tipo_de_seguro)
                    ? 'Consórcio não tem data de fim'
                    : 'Ex.: Consórcio, Viagem, Saúde'}
                </span>
              )}
            </div>
          </div>

          {(form.tipo_de_seguro || '').toUpperCase() === 'AUTO' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs font-semibold">Placa</Label>
                <Input
                  value={form.placa}
                  onChange={(e) => set('placa', e.target.value.toUpperCase())}
                  placeholder="ABC-1234"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Chassi</Label>
                <Input
                  value={form.chassi}
                  onChange={(e) => set('chassi', e.target.value.toUpperCase())}
                  placeholder="9BWZZZ377VT004253"
                />
              </div>
              <div className="col-span-2">
                <Label className="text-xs font-semibold">Modelo do Veículo</Label>
                <Input
                  className="uppercase"
                  value={form.modelo_veiculo}
                  onChange={(e) => set('modelo_veiculo', toUpperPT(e.target.value))}
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Ano de Fabricação</Label>
                <Input
                  value={form.ano_fabricacao || ''}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/\D/g, '').slice(0, 4)
                    set('ano_fabricacao', raw ? Number(raw) : '')
                  }}
                  placeholder="Ex: 2024"
                  inputMode="numeric"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Ano Modelo</Label>
                <Input
                  value={form.ano_modelo || ''}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/\D/g, '').slice(0, 4)
                    set('ano_modelo', raw ? Number(raw) : '')
                  }}
                  placeholder="Ex: 2025"
                  inputMode="numeric"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs font-semibold">Valor Bruto</Label>
              <Input
                type="text"
                value={form.valor_bruto ? formatCurrencyDisplay(form.valor_bruto) : ''}
                placeholder="R$ 0,00"
                onChange={(e) => {
                  const num = parseCurrencyInput(e.target.value)
                  set('valor_bruto', num)
                }}
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Valor Líquido</Label>
              <Input
                type="text"
                value={form.valor_liquido ? formatCurrencyDisplay(form.valor_liquido) : ''}
                placeholder="R$ 0,00"
                onChange={(e) => {
                  const num = parseCurrencyInput(e.target.value)
                  set('valor_liquido', num)
                }}
              />
            </div>
          </div>

          {/* Pagamento do Prêmio do Seguro pelo Segurado/Cliente */}
          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Pagamento do Seguro (Cliente / Segurado)
              </span>
              <span className="text-[10px] text-slate-400">Como o cliente quita o prêmio</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs font-semibold">Forma de Pagamento do Seguro</Label>
                <Select
                  value={form.forma_pagamento || ''}
                  onValueChange={(v) => set('forma_pagamento', v)}
                >
                  <SelectTrigger className="bg-white">
                    <SelectValue placeholder="Selecione" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Crédito">Crédito</SelectItem>
                    <SelectItem value="Débito em conta">Débito em conta</SelectItem>
                    <SelectItem value="Boleto">Boleto</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs font-semibold">Parcelas do Seguro</Label>
                <Input
                  type="number"
                  min="1"
                  step="1"
                  className="bg-white"
                  placeholder="Ex: 1, 6, 10, 12"
                  value={form.parcelas ?? ''}
                  onChange={(e) => {
                    const val = e.target.value === '' ? '' : parseInt(e.target.value, 10)
                    set('parcelas', isNaN(val as number) ? '' : val)
                  }}
                />
              </div>
            </div>
            {Number(form.parcelas) > 0 && Number(form.valor_bruto) > 0 && (
              <div className="mt-2 pt-2 border-t border-slate-200/80 flex items-center justify-between text-xs bg-white px-2.5 py-1.5 rounded border border-slate-200">
                <div>
                  <span className="text-slate-500 font-medium">Valor da parcela do seguro: </span>
                  <span className="font-bold text-slate-900">
                    R$ {formatCurrency(Number(form.valor_bruto) / Number(form.parcelas))}
                  </span>
                  <span className="text-[11px] text-slate-400 ml-1">
                    ({Number(form.parcelas)}x de R${' '}
                    {formatCurrency(Number(form.valor_bruto) / Number(form.parcelas))})
                  </span>
                </div>
                <span className="text-[10px] text-slate-500 italic">
                  * Prêmio pago pelo segurado (não confundir com recebimento de comissão)
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs font-semibold">% Comissão</Label>
              <Input
                type="number"
                step="0.01"
                value={form.commission_percent}
                onChange={(e) => set('commission_percent', Number(e.target.value))}
              />
            </div>
            <div>
              <Label className="text-xs font-semibold">Comissão Bruta Prevista (R$)</Label>
              <Input
                type="number"
                step="0.01"
                value={form.commission}
                onChange={(e) => set('commission', Number(e.target.value))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs font-semibold">ISS Estimado (R$)</Label>
              <Input
                type="number"
                step="0.01"
                value={form.iss}
                onChange={(e) => set('iss', Number(e.target.value))}
              />
              {form.seguradora && (
                <p className="text-xs text-slate-500 mt-0.5">Imposto: {impostoPercentual}%</p>
              )}
            </div>
            <div>
              <Label className="text-xs font-semibold">Com. Líquida Estimada</Label>
              <Input
                disabled
                value={`R$ ${formatCurrency(comissaoLiquida)}`}
                className="bg-slate-100 font-bold"
              />
            </div>
          </div>

          {/* Forma de recebimento da comissão — Campo normal do cadastro */}
          <div className="p-3 bg-slate-50/90 border border-slate-200 rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Label className="text-xs font-bold text-slate-900">
                  Forma de recebimento da comissão
                </Label>
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Informações sobre tipos de modelo"
                        className="text-slate-500 hover:text-slate-700 focus:outline-none"
                      >
                        <Info className="w-3.5 h-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs text-xs p-3 bg-slate-900 text-white space-y-1.5">
                      <p>
                        <strong>À vista:</strong> Comissão recebida uma única vez.
                      </p>
                      <p>
                        <strong>Parcelada:</strong> Comissão distribuída em uma quantidade definida
                        de competências.
                      </p>
                      <p>
                        <strong>Recorrente:</strong> Comissão recebida periodicamente enquanto a
                        condição continuar válida.
                      </p>
                      <p>
                        <strong>Por fases:</strong> Percentuais ou valores diferentes conforme o
                        período.
                      </p>
                      <p>
                        <strong>Por saldo/esgotamento:</strong> Os recebimentos reduzem um saldo
                        total até zerar.
                      </p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </div>

              {!form.comissao_personalizada && (
                <button
                  type="button"
                  onClick={() => set('comissao_personalizada', true)}
                  className="text-[11px] font-medium text-blue-600 hover:text-blue-800 hover:underline"
                >
                  Personalizar
                </button>
              )}
            </div>

            {!form.comissao_personalizada ? (
              <div className="space-y-2">
                <Select
                  value={
                    form.modelo_comissao
                      ? `model:${form.modelo_comissao}`
                      : form.personalizada_tipo_modelo
                        ? `native:${form.personalizada_tipo_modelo}`
                        : 'none'
                  }
                  onValueChange={(val) => {
                    if (val === 'none') {
                      set('modelo_comissao', '')
                      set('personalizada_tipo_modelo', 'A_VISTA')
                      setModeloAtivo(null)
                    } else if (val.startsWith('native:')) {
                      const tipo = val.replace('native:', '') as TipoModeloComissao
                      set('modelo_comissao', '')
                      set('personalizada_tipo_modelo', tipo)
                      setModeloAtivo(null)
                    } else if (val.startsWith('model:')) {
                      const mId = val.replace('model:', '')
                      set('modelo_comissao', mId)
                      const m = modelosList.find((x) => x.id === mId)
                      setModeloAtivo(m || null)
                      if (m) {
                        set('personalizada_tipo_modelo', m.tipo_modelo)
                        if (m.percentual_padrao && Number(m.percentual_padrao) > 0) {
                          set('commission_percent', Number(m.percentual_padrao))
                        }
                      }
                    }
                  }}
                >
                  <SelectTrigger className="bg-white h-9 text-xs">
                    <SelectValue placeholder="Selecione a forma de recebimento..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Nenhum modelo configurado (À vista padrão)</SelectItem>
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t mt-1">
                      Tipos do sistema
                    </div>
                    {(
                      [
                        'A_VISTA',
                        'PARCELADA',
                        'RECORRENTE',
                        'POR_FASES',
                        'POR_ESGOTAMENTO',
                      ] as TipoModeloComissao[]
                    ).map((t) => (
                      <SelectItem key={`native-${t}`} value={`native:${t}`}>
                        {TIPOS_NATIVOS_RECEBIMENTO[t]?.nome}
                      </SelectItem>
                    ))}
                    {modelosList.length > 0 && (
                      <>
                        <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t mt-1">
                          Modelos configurados
                        </div>
                        {modelosList.map((m) => (
                          <SelectItem key={`model-${m.id}`} value={`model:${m.id}`}>
                            {m.nome} (
                            {TIPOS_NATIVOS_RECEBIMENTO[m.tipo_modelo]?.nome || m.tipo_modelo})
                            {m.percentual_padrao ? ` — ${m.percentual_padrao}%` : ''}
                          </SelectItem>
                        ))}
                      </>
                    )}
                  </SelectContent>
                </Select>

                {/* Exibição dos parâmetros essenciais quando tipo nativo é selecionado (sem modelo configurado) */}
                {!form.modelo_comissao && form.personalizada_tipo_modelo && (
                  <RecebimentoParametros
                    tipo={form.personalizada_tipo_modelo}
                    form={form}
                    set={set}
                  />
                )}

                {modeloAtivo ? (
                  <p className="text-[11px] text-emerald-700 flex items-center gap-1 font-medium">
                    <span>✓</span> Sugerido automaticamente para esta Seguradora + Produto
                  </p>
                ) : (
                  <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5">
                    <span>Nenhum modelo cadastrado para esta Seguradora + Produto.</span>
                    <a
                      href={`/cadastros?tab=modelos${form.seguradora ? `&seguradora=${encodeURIComponent(form.seguradora)}` : ''}${form.tipo_de_seguro ? `&produto=${encodeURIComponent(form.tipo_de_seguro)}` : ''}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 hover:underline font-medium inline-flex items-center gap-0.5"
                    >
                      Cadastrar modelo <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  </div>
                )}
              </div>
            ) : (
              /* Personalização discreta e focada apenas nesta apólice */
              <div className="space-y-2 pt-1 border-t border-slate-200">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-amber-900">Personalização nesta apólice</span>
                  <button
                    type="button"
                    onClick={() => {
                      set('comissao_personalizada', false)
                      // restaura modelo ativo caso exista
                      if (modeloAtivo) {
                        set('modelo_comissao', modeloAtivo.id)
                      }
                    }}
                    className="text-[11px] text-slate-500 hover:text-slate-700 underline"
                  >
                    Voltar ao modelo padrão
                  </button>
                </div>

                <div>
                  <Label className="text-[11px] text-slate-700">Tipo de Recebimento *</Label>
                  <Select
                    value={form.personalizada_tipo_modelo || 'A_VISTA'}
                    onValueChange={(v) => set('personalizada_tipo_modelo', v as TipoModeloComissao)}
                  >
                    <SelectTrigger className="bg-white h-8 text-xs mt-0.5">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(
                        [
                          'A_VISTA',
                          'PARCELADA',
                          'RECORRENTE',
                          'POR_FASES',
                          'POR_ESGOTAMENTO',
                        ] as TipoModeloComissao[]
                      ).map((tipoKey) => (
                        <SelectItem key={tipoKey} value={tipoKey}>
                          {TIPOS_NATIVOS_RECEBIMENTO[tipoKey]?.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <RecebimentoParametros
                  tipo={form.personalizada_tipo_modelo}
                  form={form}
                  set={set}
                />

                <div>
                  <Label className="text-[11px] text-slate-700">Motivo (opcional)</Label>
                  <Input
                    placeholder="Ex: Condição comercial negociada"
                    className="bg-white h-8 text-xs mt-0.5"
                    value={form.motivo_personalizacao || ''}
                    onChange={(e) => set('motivo_personalizacao', e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          <div>
            <Label className="text-xs font-semibold">Tipo de Venda</Label>
            <Select value={form.tipo_de_venda} onValueChange={(v) => set('tipo_de_venda', v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIPOS_DE_VENDA.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {form.tipo_de_venda === 'Indicação' && (
            <div>
              <Label className="text-xs font-semibold">Observação (Quem indicou)</Label>
              <Input
                className="uppercase"
                value={form.observacao_indicacao}
                onChange={(e) => set('observacao_indicacao', toUpperPT(e.target.value))}
              />
            </div>
          )}

          {form.tipo_de_venda === 'Parceiro' && (
            <div className="space-y-3 p-3 bg-slate-50 border rounded-md">
              <div>
                <Label className="text-xs font-semibold">Parceiro *</Label>
                <Select value={form.parceiro} onValueChange={(v) => set('parceiro', v)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione o parceiro" />
                  </SelectTrigger>
                  <SelectContent>
                    {parceiros.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldErr message={err('parceiro') || validationErrors.parceiro} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs font-semibold">Percentual de Repasse (%)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={form.percentual_repasse}
                    onChange={(e) => set('percentual_repasse', Number(e.target.value))}
                    placeholder="50"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold">Valor Repasse (R$)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={form.valor_repasse}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      set('valor_repasse', val)
                      if (val === 0) {
                        setForm((prev: any) => ({
                          ...prev,
                          percentual_repasse: 0,
                          valor_repasse: 0,
                        }))
                      } else if (form.valor_liquido > 0) {
                        const calculatedP =
                          Math.round((val / Number(form.valor_liquido)) * 100 * 100) / 100
                        setForm((prev: any) => ({
                          ...prev,
                          percentual_repasse: calculatedP,
                          valor_repasse: val,
                        }))
                      }
                    }}
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Calculado automaticamente: {form.percentual_repasse || 0}% de R${' '}
                {formatCurrency(form.valor_liquido || 0)} = R${' '}
                {formatCurrency(form.valor_repasse || 0)}
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs font-semibold">Data Início *</Label>
              <Input
                type="date"
                required
                value={form.start_date}
                onChange={(e) => handleStartDateChange(e.target.value)}
              />
              <FieldErr message={err('start_date') || validationErrors.start_date} />
            </div>
            <div>
              <Label className="text-xs font-semibold">
                Data Fim{isConsorcio(form.tipo_de_seguro) ? ' (opcional)' : ' *'}
              </Label>
              <Input
                type="date"
                required={!isConsorcio(form.tipo_de_seguro)}
                value={form.end_date}
                onChange={(e) => set('end_date', e.target.value)}
              />
              {isConsorcio(form.tipo_de_seguro) && !form.end_date ? (
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Consórcio não tem data de fim — o prazo é o parcelamento.
                </p>
              ) : (
                <FieldErr message={err('end_date') || validationErrors.end_date} />
              )}
            </div>
          </div>

          <div>
            <Label className="text-xs font-semibold">Status</Label>
            <Select value={form.status} onValueChange={(v) => set('status', v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Ativa">Ativa</SelectItem>
                {!form.nao_renovavel && (
                  <SelectItem value="Renovação Pendente">Renovação Pendente</SelectItem>
                )}
                <SelectItem value="Vencida">Vencida</SelectItem>
                <SelectItem value="Expirada">Expirada</SelectItem>
                <SelectItem value="Cancelada">Cancelada</SelectItem>{' '}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label className="text-xs font-semibold">Observações</Label>
            <Textarea
              value={form.notes}
              onChange={(e) => set('notes', toUpperPT(e.target.value))}
              placeholder="Notas adicionais sobre a apólice..."
              className="text-sm uppercase"
              rows={2}
            />
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={loading}>
              {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {loading ? 'Salvando...' : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>

      <ImportarPropostaPdfModal
        open={isImportarPropostaOpen}
        onOpenChange={setIsImportarPropostaOpen}
        seguradoras={seguradoras}
        onPropostaImportada={handlePropostaImportada}
      />

      <ClientFormDialog
        open={isNewClientOpen}
        onOpenChange={setIsNewClientOpen}
        title="Cadastrar Novo Cliente"
        onSubmit={async (newClientData) => {
          try {
            const created = await createClient(newClientData)
            setClientsList((prev) => [created, ...prev])
            set('client', created.id)
            toast({ title: 'Cliente criado com sucesso!' })
            setIsNewClientOpen(false)
          } catch (e: any) {
            toast({
              title: 'Erro ao cadastrar cliente',
              description: e?.message,
              variant: 'destructive',
            })
          }
        }}
      />
    </Dialog>
  )
}
