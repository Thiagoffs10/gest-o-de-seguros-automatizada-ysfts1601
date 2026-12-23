/**
 * Serviço de importação e processamento de Propostas em PDF.
 * - Envia o PDF para a rota /backend/v1/documentos/extrair-proposta ($documents.toMarkdown).
 * - Executa o parser determinístico por seguradora.
 * - Detecta cliente existente por CPF ou Nome + Placa para evitar duplicidades.
 * - Detecta apólice / proposta duplicada (mesmo nº de proposta ou placa com vigência sobreposta).
 * - EXCEÇÃO: a placa padrão de carro zero ("SAC0800") nunca é duplicidade —
 *   vários carros zero legítimos coexistem com ela (ver src/lib/placa-padrao.ts).
 */

import pb from '@/lib/pocketbase/client'
import { parsePropostaTexto } from './proposta-parsers'
import { PropostaExtraida } from './proposta-types'
import { Client, Policy, Seguradora } from '@/types'
import { getClients } from '../clients'
import { getPolicies } from '../policies'
import { criarSistemaAlerta } from './sistema-alertas'
import { isPlacaPadraoZeroKm } from '@/lib/placa-padrao'

export interface PropostaImportadaConferida {
  proposta: PropostaExtraida
  clienteExistente?: Client
  clienteDuplicadoMotivo?: string
  apoliceDuplicada?: Policy
  apoliceDuplicadaMotivo?: string
  seguradoraIdCorrespondente?: string
  renovacaoPolicyCorrespondente?: Policy
  rawMarkdown?: string
  arquivoNome?: string
}

/**
 * Faz upload do arquivo PDF para o backend, extrai o Markdown e gera a proposta estruturada
 */
export async function extrairPropostaDeArquivoPdf(
  file: File,
  seguradoras: Seguradora[],
): Promise<PropostaImportadaConferida> {
  const formData = new FormData()
  formData.append('arquivo', file)

  let markdown = ''

  try {
    const res = await pb.send<{
      success: boolean
      fileName: string
      markdown: string
      truncated: boolean
      error?: string
    }>('/backend/v1/documentos/extrair-proposta', {
      method: 'POST',
      body: formData,
    })

    if (!res || !res.success) {
      throw new Error(res?.error || 'Não foi possível extrair o texto do PDF.')
    }

    markdown = res.markdown || ''
  } catch (err: any) {
    const msg = err?.data?.error || err?.message || 'Falha ao processar o arquivo PDF.'
    throw new Error(msg)
  }

  // Parse determinístico
  const proposta = parsePropostaTexto(markdown, file.name)

  // LOG DE DEBUG no console para auditoria imediata no navegador
  console.log('[DEBUG_PROPOSTA_EXTRAIDA] Arquivo:', file.name)
  console.log('[DEBUG_PROPOSTA_EXTRAIDA] Comprimento Markdown:', markdown.length)
  console.log('[DEBUG_PROPOSTA_EXTRAIDA] Objeto parseado:', proposta)

  // PERSISTÊNCIA NO SERVIDOR (collection importacao_debug)
  try {
    const appVersion = '0.0.211'
    pb.collection('importacao_debug')
      .create({
        arquivo_nome: file.name,
        texto_bruto: markdown,
        objeto_parseado: proposta,
        app_version: appVersion,
      })
      .then((rec) => {
        console.log('[DEBUG_PROPOSTA_EXTRAIDA] Registro salvo em importacao_debug:', rec.id)
      })
      .catch((saveErr) => {
        console.warn(
          '[DEBUG_PROPOSTA_EXTRAIDA] Não foi possível salvar em importacao_debug:',
          saveErr,
        )
      })
  } catch (e) {
    console.warn('[DEBUG_PROPOSTA_EXTRAIDA] Erro ao disparar salvamento debug:', e)
  }

  // 1. Encontrar seguradora cadastrada correspondente
  let seguradoraId = ''
  const segEncontrada = seguradoras.find((s) => {
    const sNome = s.nome.toLowerCase()
    const pNome = proposta.seguradoraNome.toLowerCase()
    if (sNome.includes(pNome) || pNome.includes(sNome)) return true
    // Azul Seguros emitida via Porto Seguro: se a corretora só tiver "Azul" ou "Porto Seguro"
    if (
      proposta.formato === 'AZUL_SEGUROS' &&
      (sNome.includes('azul') || sNome.includes('porto'))
    ) {
      return true
    }
    return false
  })
  if (segEncontrada) {
    seguradoraId = segEncontrada.id
  }

  // 2. DETECÇÃO DE CLIENTE EXISTENTE / DUPLICADO
  let clienteExistente: Client | undefined
  let clienteDuplicadoMotivo: string | undefined

  if (proposta.segurado.cpfCnpj) {
    const docLimpo = proposta.segurado.cpfCnpj.replace(/\D/g, '')
    if (docLimpo) {
      const matchDoc = await getClients(docLimpo)
      if (matchDoc && matchDoc.length > 0) {
        clienteExistente = matchDoc[0]
        const docLabel = proposta.segurado.tipoPessoa === 'PJ' ? 'CNPJ' : 'CPF'
        clienteDuplicadoMotivo = `Cliente já cadastrado com o ${docLabel} ${proposta.segurado.cpfCnpj} (${clienteExistente.name}).`
      }
    }
  }

  // Se não achou por CPF, tenta por Nome exato + Placa
  // Placa padrão de carro zero (SAC0800) não identifica cliente: é igual para todos os carros zero.
  if (
    !clienteExistente &&
    proposta.segurado.nome &&
    proposta.veiculo.placa &&
    !isPlacaPadraoZeroKm(proposta.veiculo.placa)
  ) {
    const matchPlaca = await getPolicies(`placa = "${proposta.veiculo.placa}"`)
    if (matchPlaca && matchPlaca.length > 0) {
      const polComPlaca = matchPlaca[0]
      if (polComPlaca.expand?.client) {
        const clientPlaca = polComPlaca.expand.client
        if (
          clientPlaca.name.toLowerCase().includes(proposta.segurado.nome.toLowerCase()) ||
          proposta.segurado.nome.toLowerCase().includes(clientPlaca.name.toLowerCase())
        ) {
          clienteExistente = clientPlaca
          clienteDuplicadoMotivo = `Cliente encontrado pela placa do veículo ${proposta.veiculo.placa} (${clientPlaca.name}).`
        }
      }
    }
  }

  // 3. DETECÇÃO DE PROPOSTA / APÓLICE DUPLICADA
  let apoliceDuplicada: Policy | undefined
  let apoliceDuplicadaMotivo: string | undefined

  if (proposta.numeroProposta) {
    const existingProp = await getPolicies(`numero_proposta = "${proposta.numeroProposta}"`)
    if (existingProp && existingProp.length > 0) {
      apoliceDuplicada = existingProp[0]
      apoliceDuplicadaMotivo = `Já existe proposta cadastrada com o número ${proposta.numeroProposta}.`
    }
  }

  if (
    !apoliceDuplicada &&
    proposta.veiculo.placa &&
    proposta.vigenciaInicio &&
    !isPlacaPadraoZeroKm(proposta.veiculo.placa)
  ) {
    // Mesma placa com vigências sobrepostas na mesma seguradora
    // (a placa padrão de carro zero é ignorada aqui — ela se repete entre carros zero)
    const existingPlaca = await getPolicies(
      `placa = "${proposta.veiculo.placa}" && status = "Ativa"`,
    )
    if (existingPlaca && existingPlaca.length > 0) {
      const pol = existingPlaca[0]
      // Verificar se vigência é sobreposta
      if (pol.end_date && pol.end_date >= proposta.vigenciaInicio) {
        apoliceDuplicada = pol
        apoliceDuplicadaMotivo = `Veículo placa ${proposta.veiculo.placa} já possui apólice ativa com vigência até ${pol.end_date.substring(0, 10)}.`
      }
    }
  }

  // Se detectou duplicidade, registra alerta no sistema
  if (apoliceDuplicada) {
    criarSistemaAlerta({
      modulo: 'APOLICES',
      tipo: 'APOLICE_DUPLICADA',
      nivel: 'ALERTA',
      titulo: `Possível Proposta Duplicada: ${proposta.numeroProposta || proposta.veiculo.placa}`,
      motivo:
        apoliceDuplicadaMotivo || 'Proposta ou veículo com vigência sobreposta já cadastrada.',
      acao_sugerida: 'Verifique se não se trata de uma renovação ou atualização.',
      referencia_id: apoliceDuplicada.id,
      detalhes_json: { proposta, duplicadaCom: apoliceDuplicada.id },
    })
  }

  // 4. VÍNCULO COM APÓLICE ANTERIOR (se for Renovação)
  let renovacaoPolicyCorrespondente: Policy | undefined
  if (proposta.renovacao.isRenovacao) {
    const rawNumAnt = (proposta.renovacao.apoliceAnterior || '').trim()
    const numAntDigits = rawNumAnt.replace(/\D/g, '')

    // Tentativas ordenadas de busca:
    // 1. Busca ampla por policy_number contendo os dígitos ou texto exato
    if (rawNumAnt || numAntDigits) {
      const orClauses: string[] = []
      if (rawNumAnt) {
        orClauses.push(`policy_number ~ "${rawNumAnt}"`)
        orClauses.push(`numero_proposta ~ "${rawNumAnt}"`)
      }
      if (numAntDigits && numAntDigits !== rawNumAnt) {
        orClauses.push(`policy_number ~ "${numAntDigits}"`)
        orClauses.push(`numero_proposta ~ "${numAntDigits}"`)
      }
      try {
        const prevs = await pb.collection('policies').getFullList<Policy>({
          filter: orClauses.join(' || '),
          expand: 'seguradora,client',
          sort: '-end_date',
        })
        if (prevs && prevs.length > 0) {
          // Priorizar correspondência que case normalizando dígitos
          const matchExato = prevs.find((p) => {
            const pNumDig = (p.policy_number || '').replace(/\D/g, '')
            const pPropDig = (p.numero_proposta || '').replace(/\D/g, '')
            return (
              (numAntDigits && (pNumDig === numAntDigits || pPropDig === numAntDigits)) ||
              (rawNumAnt && (p.policy_number === rawNumAnt || p.numero_proposta === rawNumAnt))
            )
          })
          renovacaoPolicyCorrespondente = matchExato || prevs[0]
        }
      } catch (errPrev) {
        console.warn('Erro ao consultar apólice anterior de renovação por número:', errPrev)
      }
    }

    // 2. Se não achou por número mas tem a placa do veículo
    //    (placa padrão de carro zero não serve para vincular renovação — ela se repete)
    if (
      !renovacaoPolicyCorrespondente &&
      proposta.veiculo.placa &&
      !isPlacaPadraoZeroKm(proposta.veiculo.placa)
    ) {
      try {
        const prevsPlaca = await pb.collection('policies').getFullList<Policy>({
          filter: `placa = "${proposta.veiculo.placa}"`,
          expand: 'seguradora,client',
          sort: '-end_date',
        })
        if (prevsPlaca && prevsPlaca.length > 0) {
          renovacaoPolicyCorrespondente = prevsPlaca[0]
        }
      } catch (errPlaca) {
        console.warn('Erro ao consultar apólice anterior de renovação por placa:', errPlaca)
      }
    }
  }

  return {
    proposta,
    clienteExistente,
    clienteDuplicadoMotivo,
    apoliceDuplicada,
    apoliceDuplicadaMotivo,
    seguradoraIdCorrespondente: seguradoraId || undefined,
    renovacaoPolicyCorrespondente,
    rawMarkdown: markdown,
    arquivoNome: file.name,
  }
}
