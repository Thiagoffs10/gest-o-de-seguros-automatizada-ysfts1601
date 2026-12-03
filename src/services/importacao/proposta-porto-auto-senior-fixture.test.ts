import { describe, it, expect } from 'vitest'
import {
  parsePropostaTexto,
  extrairPropostaInlineAzul,
} from '@/services/importacao/proposta-parsers'

// Recorte real do PDF "Proposta 26.pdf" (Porto Seguro, produto "Auto Sênior"),
// variação de layout em que a data vem ANTES do nome do segurado e o veículo
// traz célula de descrição separada da célula de categoria.
const TEXTO_REAL_PORTO_AUTO_SENIOR = `
|Segurado(a)||MARIA GENICATIA INOJOSA||||||||||25/04/1956|Nascimento||CPF|126.498.054-04||
|Placa SNT5H69|||Chassi|9BGED76B0RB137550||||Veículo|||16641 - - NOVO TRACKER RS 1.2 TURBO 12V FLEX AUT||||2023 / 2024|Ano Fabricação / Modelo||
|Combustível|||GASOLINA/FLEX||||Categoria|||22 - PICKUPS SUV PESADAS PESSOAS||
**Forma de pagamento Valor líquido IOF Juros Encargos Parcelas Valor parcelas Valor total** 62-Todas Cartão de R$ 2.789,25 R$ 205,85 R$ 0,00 R$ 0,00 10x **R$ 299,51 R$ 2.995,10** Crédito-Demais Bandeiras **Bandeira** VISA
`

function limparTextoTabela(texto: string): string {
  return texto
    .split(/\r?\n/)
    .map((linha) => linha.trim())
    .filter(Boolean)
    .join('\n')
}

describe('Porto Seguro Auto Sênior (Proposta 26.pdf) - recorte real validado pelo usuário', () => {
  const resultado = parsePropostaTexto(limparTextoTabela(TEXTO_REAL_PORTO_AUTO_SENIOR))

  it('extrai o nome do segurado da linha Segurado(a) (data antes do nome, nunca das linhas de cobertura)', () => {
    expect(resultado.segurado.nome).toBe('MARIA GENICATIA INOJOSA')
    expect(resultado.segurado.cpfCnpj).toBe('12649805404')
  })

  it('alimenta o condutor principal com os mesmos dados do segurado (mesmoQueSegurado)', () => {
    expect(resultado.condutorPrincipal.nome).toBe('MARIA GENICATIA INOJOSA')
    expect(resultado.condutorPrincipal.cpf).toBe('12649805404')
    expect(resultado.condutorPrincipal.mesmoQueSegurado).toBe(true)
  })

  it('extrai o modelo do veículo descrito na célula após o rótulo Veículo (não o código 0174 nem a categoria)', () => {
    expect(resultado.veiculo.marcaModelo).toBe('NOVO TRACKER RS 1.2 TURBO 12V FLEX AUT')
    expect(resultado.veiculo.placa).toBe('SNT5H69')
    expect(resultado.veiculo.chassi).toBe('9BGED76B0RB137550')
    expect(resultado.veiculo.anoFabricacao).toBe(2023)
    expect(resultado.veiculo.anoModelo).toBe(2024)
  })

  it('extrai o parcelamento 10x de R$ 299,51 (não 1x e nem o valor total)', () => {
    expect(resultado.quantidadeParcelas).toBe(10)
    expect(resultado.parcelamentoDescricao).toContain('10x')
    expect(resultado.parcelamentoDescricao).toContain('299,51')
    expect(resultado.formaPagamento).toBe('Crédito')
  })
})

describe('extrairPropostaInlineAzul - linha de coberturas nunca gera nome de pessoa', () => {
  const inline = extrairPropostaInlineAzul(
    limparTextoTabela(
      `|Segurado(a)||MARIA GENICATIA INOJOSA||||||||||25/04/1956|Nascimento||CPF|126.498.054-04||`,
    ),
  )

  it('não deixa "Furto) - Valor de mercado" vazar como segurado', () => {
    expect(inline?.segurado?.nome || '').not.toContain('Furto')
    expect(inline?.segurado?.nome || '').not.toContain('Valor de mercado')
  })
})
