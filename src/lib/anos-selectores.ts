/**
 * Anos oferecidos nos seletores do sistema.
 *
 * DECISÃO DO USUÁRIO: a corretora começou a operar em 2026 — nunca haverá
 * dados antes disso. Todos os seletores de ano/competência/período do sistema
 * oferecem APENAS 2026 em diante (janela: 2026 → ano corrente +1).
 *
 * Esta é a função ÚNICA de geração da janela de anos: novos seletores devem
 * consumi-la em vez de criar listas locais. Não afeta dados gravados — é só o
 * intervalo OFERECIDO nos dropdowns.
 */
export const ANO_BASE_SISTEMA = 2026

export function gerarAnosSeletores(ateAno?: number): number[] {
  const fim = Math.max(ateAno ?? new Date().getFullYear() + 1, ANO_BASE_SISTEMA)
  const anos: number[] = []
  for (let a = fim; a >= ANO_BASE_SISTEMA; a--) anos.push(a)
  return anos
}

/** Mesma janela como strings ("2026", "2027"…) — para Selects com value string. */
export function gerarAnosSeletoresStr(ateAno?: number): string[] {
  return gerarAnosSeletores(ateAno).map(String)
}
