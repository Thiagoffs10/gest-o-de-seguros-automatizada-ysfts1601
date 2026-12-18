import { describe, it, expect } from 'vitest'
import { parsePropostaTexto, detectarFormatoProposta } from '@/services/importacao/proposta-parsers'

// Recorte real do PDF "Proposta 26.pdf" - PORTO AUTO SÊNIOR, RENOVAÇÃO CONGÊNERE (da Allianz)
// (proposta 6961346166, segurado MARCELO FERNANDES COSTA, nasc. 18/05/1965)
// Bug: o parser classificava como ALLIANZ porque a linha "**Tipo de Operação** Renovação
// Congênere **Seguradora** Allianz Seguros" traz a seguradora ANTERIOR, não a emissora.
// Regra do usuário: em renovação, a linha "Seguradora" nunca define o formato.
const TEXTO_REAL_PORTO_AUTO_SENIOR_RENOVACAO_CONGENERE = `
Seguro Auto Sênior www.portoseguro.com.br | Porto Seguro Cia de Seguros Gerais
**Tipo de Operação** Renovação Congênere **Seguradora** Allianz Seguros
**Apólice Anterior** 0215648791 **Item** 1
**Produto** Auto Sênior **Código SUSEP** 5886
|Segurado(a)||MARCELO FERNANDES COSTA||||||||||18/05/1965|Nascimento||CPF|442.719.905-30||
|Placa AVA4F54|||Chassi|9BGKS4RS1LB058214||||Veículo|||5534 - - CHEVROLET SPIN PREMIUM 1.8 FLEX AUT||||2020 / 2021|Ano Fabricação / Modelo||
|Combustível|||GASOLINA/ALCOOL||||Categoria|||10 - VEICULOS DE PASSEIO||
**Forma de pagamento Valor líquido IOF Juros Encargos Parcelas Valor parcelas Valor total** 62-Todas Cartão de R$ 2.036,15 R$ 150,31 R$ 0,00 R$ 0,00 6x **R$ 368,95 R$ 2.213,70** Crédito-Demais Bandeiras **Bandeira** VISA
`

function limparTextoTabela(texto: string): string {
  return texto
    .split(/\r?\n/)
    .map((linha) => linha.trim())
    .filter(Boolean)
    .join('\n')
}

describe('Porto Auto Sênior - Renovação Congênere (proposta 6961346166) - detecção de formato', () => {
  const texto = limparTextoTabela(TEXTO_REAL_PORTO_AUTO_SENIOR_RENOVACAO_CONGENERE)

  it('nunca classifica a seguradora ANTERIOR (congênere) como formato do PDF', () => {
    // Antes da correção: "seguradora allianz seguros" na linha da renovação → ALLIANZ (errado)
    expect(detectarFormatoProposta(texto, 'Proposta 26.pdf')).not.toBe('ALLIANZ')
  })

  it('detecta PORTO_SEGURO por outras evidências: produto Auto Sênior, rodapé/marca da cia emissora', () => {
    const formato = detectarFormatoProposta(texto, 'Proposta 26.pdf')
    expect(formato).toBe('PORTO_SEGURO')

    // Mesmo sem o nome "porto" no arquivo
    expect(detectarFormatoProposta(texto, 'proposta-6961346166.pdf')).toBe('PORTO_SEGURO')
  })

  it('parsePropostaTexto: formato PORTO e seguradoraNome Porto Seguro', () => {
    const res = parsePropostaTexto(texto, 'Proposta 26.pdf')
    expect(res.formato).toBe('PORTO_SEGURO')
    expect(res.seguradoraNome).toBe('Porto Seguro')
  })

  it('parsePropostaTexto: campos do segurado corretos (não os lixos do parser Allianz)', () => {
    const res = parsePropostaTexto(texto, 'Proposta 26.pdf')
    expect(res.segurado.nome).toBe('MARCELO FERNANDES COSTA')
    expect(res.segurado.cpfCnpj).toBe('44271990530')
    expect(res.segurado.dataNascimento).toBe('1965-05-18')
  })

  it('parsePropostaTexto: número da proposta 6961346166 correto (não o da apólice anterior)', () => {
    const res = parsePropostaTexto(texto, 'Proposta 26.pdf')
    expect(res.numeroProposta).toBe('6961346166')
  })

  it('parsePropostaTexto: renovação reconhecida com a cia anterior preservada como Allianz', () => {
    const res = parsePropostaTexto(texto, 'Proposta 26.pdf')
    expect(res.renovacao.isRenovacao).toBe(true)
    expect(res.renovacao.seguradoraAnterior).toBe('Allianz Seguros')
  })
})

// ---------------------------------------------------------------------------
// Linha REAL do PDF 6961346166 (extração inline, rótulos em negrito inline):
// o grupo do segurado contém APENAS o nome, sem data/CPF na mesma linha —
// os rótulos "Sexo"/"Profissão" vêm colados logo após o valor.
// Bug: o leitor inline só extraía nome quando havia data no trecho → nome vazio.
// ---------------------------------------------------------------------------
describe('Porto Auto Sênior - extração inline do segurado SEM data no trecho (proposta 20-35171203)', () => {
  const textoInline = limparTextoTabela(`
Seguro Auto Sênior www.portoseguro.com.br | Porto Seguro Cia de Seguros Gerais
**Tipo de Operação** Renovação Congênere **Seguradora** Allianz Seguros
**Produto** Auto Sênior **Código SUSEP** 5886
**Dados Gerais** **Segurado(a)** MARCELO FERNANDES COSTA **Sexo Profissão** Masculino
**Questionário de avaliação de risco¹** **Condutor** MARCELO FERNANDES COSTA
|Placa AVA4F54|||Chassi|9BGKS4RS1LB058214||||Veículo|||5534 - - CHEVROLET SPIN PREMIUM 1.8 FLEX AUT||||2020 / 2021|Ano Fabricação / Modelo||
**Forma de pagamento Valor líquido IOF Juros Encargos Parcelas Valor parcelas Valor total** 62-Todas Cartão de R$ 2.036,15 R$ 150,31 R$ 0,00 R$ 0,00 6x **R$ 368,95 R$ 2.213,70** Crédito-Demais Bandeiras **Bandeira** VISA
  `)

  it('continua detectando PORTO_SEGURO com a linha inline do segurado', () => {
    expect(detectarFormatoProposta(textoInline, 'Proposta 26.pdf')).toBe('PORTO_SEGURO')
  })

  it('segurado.nome = MARCELO FERNANDES COSTA (sem capturar "Masculino" nem rótulos)', () => {
    const res = parsePropostaTexto(textoInline, 'Proposta 26.pdf')
    expect(res.segurado.nome).toBe('MARCELO FERNANDES COSTA')
  })

  it('fallback: âncora **Condutor** da linha do questionário preenche o nome se o segurado vier vazio', () => {
    // Mesma linha do questionário sem a linha "Dados Gerais" do segurado
    const textoSóCondutor = limparTextoTabela(`
Seguro Auto Sênior www.portoseguro.com.br | Porto Seguro Cia de Seguros Gerais
**Tipo de Operação** Renovação Congênere **Seguradora** Allianz Seguros
**Questionário de avaliação de risco¹** **Condutor** MARCELO FERNANDES COSTA
    `)
    const res = parsePropostaTexto(textoSóCondutor, 'Proposta 26.pdf')
    expect(res.segurado.nome).toBe('MARCELO FERNANDES COSTA')
  })

  it('nenhum outro campo muda: veículo e parcelamento intactos', () => {
    const res = parsePropostaTexto(textoInline, 'Proposta 26.pdf')
    expect(res.veiculo.placa).toBe('AVA4F54')
    expect(res.veiculo.chassi).toBe('9BGKS4RS1LB058214')
    expect(res.veiculo.marcaModelo).toContain('CHEVROLET SPIN')
  })
})

describe('Regressão: proposta NOVA da Allianz continua indo ao parser Allianz', () => {
  it('detecta ALLIANZ quando há evidência de EMISSÃO (não renovação) Allianz', () => {
    const textoAllianzNova = `
Proposta de Seguro - Allianz Seguros S.A.
Allianz Auto 31 - Automóvel
Vigência: das 24H de 11/10/2026 às 24H de 11/10/2027 Nº da Proposta: 141237745
Segurado(a)
IRIS NOVAES BUDACH MACHADO
Nascimento
02/08/1990
CPF 009.171.474-56
www.allianz.com.br
    `.trim()

    expect(detectarFormatoProposta(textoAllianzNova, 'proposta-allianz.pdf')).toBe('ALLIANZ')
  })
})
