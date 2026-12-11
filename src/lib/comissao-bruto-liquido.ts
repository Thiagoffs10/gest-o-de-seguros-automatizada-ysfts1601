/**
 * Padronização bruto/líquido das comissões (pedido: "valor bater com o da seguradora").
 *
 * Regra única em todo o sistema:
 * - BRUTO  = valor_previsto gravado (o que a seguradora informa no extrato).
 * - LÍQUIDO = bruto - imposto% da seguradora (imposto_percentual; MAPFRE 2%, etc.).
 *   Seguradora sem imposto configurado ⇒ bruto = líquido.
 *
 * Importante: valor_previsto NUNCA é regravado — a padronização é só de exibição.
 * O saldo continua usando valor_previsto (bruto) menos o recebido bruto, e o
 * líquido é derivado na hora com o imposto da seguradora.
 */
import type { Seguradora } from '@/types'

/** Imposto % da seguradora (0 quando não configurado). */
export function getSeguradoraImpostoPct(seguradora?: Seguradora | null): number {
  const pct = Number(seguradora?.imposto_percentual)
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return 0
  return pct
}

/** Aplica o imposto % da seguradora sobre um valor bruto. */
export function aplicarImpostoSeguradora(
  valorBruto: number,
  seguradora?: Seguradora | null,
): number {
  const bruto = Number(valorBruto) || 0
  const pct = getSeguradoraImpostoPct(seguradora)
  const liquido = bruto * (1 - pct / 100)
  return Math.max(0, Math.round(liquido * 100) / 100)
}

export interface BrutoLiquido {
  bruto: number
  liquido: number
}

/** Par bruto/líquido a partir do valor previsto (bruto) e do imposto da seguradora. */
export function brutoLiquidoPrevisto(
  valorPrevisto: number,
  seguradora?: Seguradora | null,
): BrutoLiquido {
  const bruto = Math.max(0, Math.round((Number(valorPrevisto) || 0) * 100) / 100)
  return { bruto, liquido: aplicarImpostoSeguradora(bruto, seguradora) }
}

/** Saldo bruto (previsto bruto - recebido bruto) e saldo líquido com o imposto aplicado. */
export function saldoBrutoLiquido(
  previstoBruto: number,
  recebidoBruto: number,
  seguradora?: Seguradora | null,
): BrutoLiquido {
  const bruto = Math.max(
    0,
    Math.round(((Number(previstoBruto) || 0) - (Number(recebidoBruto) || 0)) * 100) / 100,
  )
  return { bruto, liquido: aplicarImpostoSeguradora(bruto, seguradora) }
}
