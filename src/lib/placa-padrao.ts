/**
 * PLACA PADRÃO DE CARRO ZERO-KM
 *
 * "SAC0800" é a placa provisória/padrão que as seguradoras usam para carro
 * zero enquanto o veículo não tem placa definitiva — NÃO é um dado do cliente.
 * Vários carros zero legítimos podem coexistir com essa mesma placa, então ela
 * NUNCA pode ser tratada como duplicidade (nem pelo form, nem pelo importador,
 * nem por índice único no banco).
 *
 * Normalizações toleradas: caixa (sac0800), espaços internos/externos
 * ("SAC 0800"), hífen/traço ("SAC-0800").
 */
const PLACA_PADRAO_ZERO_KM_NORMALIZADA = 'SAC0800'

export function normalizarPlaca(raw: string | null | undefined): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .trim()
}

export function isPlacaPadraoZeroKm(raw: string | null | undefined): boolean {
  return normalizarPlaca(raw) === PLACA_PADRAO_ZERO_KM_NORMALIZADA
}

export function isPlacaReal(raw: string | null | undefined): boolean {
  const p = normalizarPlaca(raw)
  return p !== '' && !isPlacaPadraoZeroKm(p)
}
