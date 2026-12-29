# IA04a e IA04c · Indicadores sintéticos

[Plano](ia04.md) · [Perfis de teste](../../../tests/evaluation/persona-v2-indicators.ts) · [Descoberta](../../../tests/evaluation/persona-v2-indicators.test.ts) · [Cálculos](../../../tests/evaluation/persona-v2-indicators-calculation.test.ts)

## Cobertura e conflitos

Recorte exclusivo de testes. O catálogo simulado usa três publicações de revisão
2, sem vínculos com clientes. A amostragem de uso toma 22/12/2026 como referência.
Nos três exemplos, a unidade de registro é uma NF por identificador na fonte.
Considerar somente documentos confirmados de 01/01/2026 inclusive até 01/02/2026
exclusive e excluir cancelamentos.

| Intenção                                      | Fonte e publicação                   | Registro de uso simulado          | Regra e conciliação                                                                                                 |
| --------------------------------------------- | ------------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Faturamento líquido da Sul por emissão        | ERP sintético · `recent-v2`          | Nesta publicação em 15/12         | BRL. Conferir o cabeçalho uma vez por NF, abater devoluções e ignorar valores nulos.                                |
| Faturamento líquido da Sul por contabilização | Gestão sintética Sul · `previous-v2` | Somente em `previous-v1` em 01/11 | BRL. Mesmo cálculo de cabeçalho, restrito às vendas. Conciliar devoluções em separado.                              |
| Quantidade líquida da Sul por emissão         | ERP sintético · `unobserved-v2`      | Sem registro                      | UN. Somar as unidades dos itens uma vez por NF, deduzindo retornos e contando unidades mesmo quando o preço é nulo. |

As duas primeiras publicações usam o nome “Faturamento líquido” e o ID local `net_sales`.
Com as duas visíveis, a busca recupera origens e hashes distintos. Pedir ao usuário
a base e a regra de devoluções quando faltarem. A frequência de uso não desempata.

| Observação             | Evidência necessária para decidir                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baixa demanda          | Confirmar com o responsável que há poucos pedidos da intenção mesmo quando a skill está disponível. Ausência de registro sozinha é inconclusiva.                |
| Falta de acesso        | Conferir a concessão da publicação pelo responsável. A conexão restrita só pode ver sua própria alternativa.                                                    |
| Falha de descoberta    | Verificar na mesma concessão se a definição é encontrada pelo nome e se a paráfrase tem equivalência revisada. “Quanto entrou?” pode se referir a recebimentos. |
| Conteúdo ausente       | Os três exemplos não declaram margem bruta. Conferir o pacote publicado antes de propor novo treinamento.                                                       |
| Definições divergentes | Comparar fonte, versão, data e filtros. Preservar as duas alternativas. Não somar os valores nem excluir a menos usada.                                         |

## Conciliação e prova

Ajuste de [IA01a](casos.md) com sementes próprias de IA04. Os cabeçalhos e unidades
da Sul em janeiro são comparados aos de IA01a sem editar o conjunto reservado.
Os cálculos usam centavos inteiros e referências independentes.

- As vendas somam R$ 210,00 brutos. Subtrair R$ 5,00 de descontos e adicionar R$ 15,50 de impostos resulta em R$ 220,50, com duas NF distintas de R$ 110,25.
- A devolução de R$ 10,25 reduz o total por emissão para R$ 210,25. Excluir essa NF por tipo de movimento deixa R$ 220,50. O compilador aceita a consulta com o filtro, mas o comparador de linhas do operador rejeita esse valor para a primeira definição.
- Na visão por contabilização, além da exclusão de devoluções, uma venda de dezembro contabilizada em 01/01 acrescenta R$ 50,00. O resultado é R$ 270,50. Um cancelamento e a venda em 01/02 ficam fora das duas regras.
- Multiplicar o primeiro cabeçalho pelos dois itens dá R$ 320,50. Eliminar valores iguais entre notas diferentes dá R$ 100,00. Ambos divergem do total esperado.
- As nove unidades incluem uma sem preço informado. Para o exercício de razão, dividir o total líquido por unidades dá R$ 23,36 por unidade. Arredondar só ao final, com empates afastados do zero. Denominador zero resulta em nulo.

Executar `npm test -- tests/evaluation/persona-v2-indicators tests/unit/persona-v2/query-quality.test.ts tests/unit/persona-v2/query-publication-policy.test.ts`.
O teste valida os casos pelo schema do operador e simula a falta de relatório
atual na prévia de cada publicação. Não executa SQL nem aprova o treinamento.
Em uma rodada nativa, preparar a fixture isolada, exigir o [relatório do operador](../../persona-v2/operator-publication.md)
para revisão e hashes correspondentes e depois reavaliar a resposta em [IA08a](ia08.md#ia08a--verificar-cada-entrega).
