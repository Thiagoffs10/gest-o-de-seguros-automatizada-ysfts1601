import { useState, useEffect } from 'react'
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
import { Seguradora } from '@/types'
import type { FieldErrors } from '@/lib/pocketbase/errors'
import { toUpperPT } from '@/lib/normalize-text'

/** Máscara simples de CNPJ (00.000.000/0000-00) enquanto digita; tolera CPF parcial. */
function maskCnpj(value: string): string {
  const d = value.replace(/\D/g, '').slice(0, 14)
  let out = d
  if (d.length > 2) out = `${d.slice(0, 2)}.${d.slice(2)}`
  if (d.length > 5) out = `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}`
  if (d.length > 8) out = `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`
  if (d.length > 12)
    out = `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  return out
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (data: any) => Promise<void>
  initialData?: Partial<Seguradora>
  title?: string
  fieldErrors?: FieldErrors
  submitLabel?: string
}

function FieldErr({ message }: { message?: string }) {
  if (!message) return null
  return <p className="text-xs text-red-500 mt-0.5">{message}</p>
}

export function SeguradoraFormDialog({
  open,
  onOpenChange,
  onSubmit,
  initialData,
  title = 'Nova Seguradora',
  fieldErrors = {},
  submitLabel = 'Salvar',
}: Props) {
  const [form, setForm] = useState({ nome: '', cnpj: '', imposto_percentual: 0 })
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open) return
    if (initialData) {
      setForm({
        nome: initialData.nome || '',
        cnpj: initialData.cnpj || '',
        imposto_percentual: initialData.imposto_percentual ?? 0,
      })
    } else {
      setForm({ nome: '', cnpj: '', imposto_percentual: 0 })
    }
  }, [open, initialData])

  const set = (key: string, val: any) => setForm((prev) => ({ ...prev, [key]: val }))

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      await onSubmit(form)
    } finally {
      setLoading(false)
    }
  }

  const err = (f: string) => fieldErrors[f]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label className="text-xs font-semibold">Nome *</Label>
            <Input
              required
              className="uppercase"
              value={form.nome}
              onChange={(e) => set('nome', toUpperPT(e.target.value))}
              placeholder="Nome da seguradora"
            />
            <FieldErr message={err('nome')} />
          </div>
          <div>
            <Label className="text-xs font-semibold" htmlFor="seguradora-cnpj">
              CNPJ
            </Label>
            <Input
              id="seguradora-cnpj"
              inputMode="numeric"
              autoComplete="off"
              value={form.cnpj}
              onChange={(e) => set('cnpj', maskCnpj(e.target.value))}
              placeholder="00.000.000/0000-00"
            />
            <FieldErr message={err('cnpj')} />
            <p className="text-xs text-slate-500 mt-1">
              Usado na aba Notas Fiscais do Financeiro para emissão da NF. Opcional.
            </p>
          </div>
          <div>
            <Label className="text-xs font-semibold">Imposto (%)</Label>
            <Input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={form.imposto_percentual}
              onChange={(e) => set('imposto_percentual', Number(e.target.value))}
            />
            <FieldErr message={err('imposto_percentual')} />
            <p className="text-xs text-slate-500 mt-1">
              Percentual de imposto deduzido do valor bruto para cálculo do valor líquido.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" className="bg-blue-600 hover:bg-blue-700" disabled={loading}>
              {loading ? 'Salvando...' : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
