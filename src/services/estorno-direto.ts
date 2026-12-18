import pb from '@/lib/pocketbase/client'
import { ComissaoRecebimento } from '@/types'

/**
 * Estorno DIRETO na apólice (sem recebimento original):
 * cria um lançamento negativo avulso via rota transacional do servidor
 * (/backend/v1/finance/estorno com policy_id em vez de recebimento_original_id).
 *
 * Regras preservadas:
 * - NUNCA apaga/altera recebimentos existentes;
 * - contabiliza no Financeiro pela data informada (soma sem filtro de sinal);
 * - NÃO renova o alerta de comissão +60 dias (computePendenciasComissao60 só considera vBruto > 0);
 * - sem estorno sobre estorno (guarda no servidor continua valendo).
 */
export const registrarEstornoDiretoApolice = async (payload: {
  policy_id: string
  valor_estorno: number // valor positivo; o servidor grava como negativo
  data_estorno: string
  motivo: string
}): Promise<ComissaoRecebimento> => {
  const valorPositivo = Math.abs(Number(payload.valor_estorno))
  if (isNaN(valorPositivo) || valorPositivo <= 0) {
    throw new Error('Informe um valor de estorno válido maior que zero.')
  }
  if (!payload.motivo || payload.motivo.trim() === '') {
    throw new Error('O motivo do estorno é obrigatório para auditoria.')
  }
  if (!payload.data_estorno || payload.data_estorno.trim() === '') {
    throw new Error('A data do estorno é obrigatória.')
  }
  if (!payload.policy_id) {
    throw new Error('A apólice é obrigatória para o estorno direto.')
  }

  const idempotencyKey = `est_dir_${payload.policy_id}_${Date.now()}_${Math.random()
    .toString(36)
    .substring(2, 7)}`

  try {
    const res = await pb.send<{
      success: boolean
      id: string
      policy: string
      recebimento_original: string
      valor_estorno: number
      saldo_restante: number
      error?: string
    }>('/backend/v1/finance/estorno', {
      method: 'POST',
      body: {
        policy_id: payload.policy_id,
        valor_estorno: valorPositivo,
        data_estorno: payload.data_estorno,
        motivo: payload.motivo.trim(),
        idempotency_key: idempotencyKey,
      },
    })

    if (!res || !res.success) {
      throw new Error(res?.error || 'Falha ao processar estorno transacional.')
    }

    // Retorna o registro recém-criado para manter compatibilidade com quem consome
    try {
      return await pb.collection('comissao_recebimentos').getOne<ComissaoRecebimento>(res.id)
    } catch (_) {
      // Se não conseguir carregar o registro completo imediatamente, devolve payload mock
      return {
        id: res.id,
        policy: res.policy,
        data_recebimento: payload.data_estorno,
        valor_bruto: -valorPositivo,
        valor_liquido: -valorPositivo,
        is_estorno: true,
        motivo_estorno: payload.motivo.trim(),
      } as ComissaoRecebimento
    }
  } catch (err: any) {
    const msg =
      err?.data?.error ||
      err?.response?.error ||
      err?.message ||
      'Erro desconhecido ao processar estorno.'
    throw new Error(msg)
  }
}
