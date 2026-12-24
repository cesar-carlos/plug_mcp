# Plugin privado e clientes ChatGPT

[Índice](README.md) · [Contrato](../persona-v2/plugin.md) · [Implementação](../../scripts/package-chatgpt-plugin.ts) · [Verificação](../../scripts/check-plugin-package.ts)

[Validação no cliente](../persona-v2/plugin-client-validation.md) · [Comparação](../../scripts/compare-persona-plugin.ts).

## Empacotamento por geração

- Montagem exige `--runtime=legacy|persona-v2`, ambiente e variante explícitos.
  Validar perfil local versionado, tools, referências, assets e inventário antes
  de disponibilizar o pacote. Não sobrescrever artefatos nem inventar conexão.
- O candidato portátil v2 usa `/mcp` manual; ChatGPT usa `/mcp/chatgpt` OAuth
  próprio (`se7e:persona`), consentimento explícito e armazenamento v2.
  Access e token manual não são intercambiáveis. Skills orientam; o servidor
  aplica autorização e deadline do access até a entrega. Administração OAuth
  exige teto explícito da delegação ativa do hub, token e consentimento.
  Treinamento/publicação privados e manutenção limitada de outros tokens usam
  a unidade autorizada; previews vinculam o consumidor e a delegação exatos.
  Segredos exigem navegador. Setups delegados de emissão/rotação de tokens e
  integrações seguem os contratos de consumo único/reautenticação em oauth.md.
  Delegações antigas mantêm somente gerenciar_fontes;
  aprovação humana de operações não é delegada.
- Instalação privada/conversa real são evidências separadas. Não publicar pacote
  publicamente nem liberar imagens/deploy por aprovação do validador local.

Contrato: `docs/persona-v2/plugin.md`.
Pacote ChatGPT referencia ID real de aplicativo (`asdk_app_`, `connector_` ou
`templated_apps_`), nunca ID de plugin; não converter prefixos automaticamente.
O verificador HTTPS admite somente homologação e o destino test-server autorizado
por DV2-017. Checks locais não habilitam OAuth nem comprovam instalação no cliente.

- APIs de pacote preservam a exclusão entre variante portátil e conexão ChatGPT.
  Comparação de contratos JSON usa conteúdo canônico sem relaxar valores, arrays
  ou hashes dos arquivos; reordenação de chaves não é divergência semântica.
  CLI e APIs compartilham validação de configuração. Leitura do pacote é limitada
  por descritor, com identidade reconferida; falha não ecoa conteúdo/caminho.
  Comparação pós-deploy exige snapshot novo e SHA esperado; não comprova servidor
  vivo ou instalação no cliente e não substitui conferência do servidor/worker.
  Inventário recusado não fornece URL/versão ao diagnóstico. Falha de fechamento
  conserva o erro principal e marca cleanupFailed; nunca retorna sucesso incerto.
  Manifestos de treinamento presentes são validados independentemente do outro
  lado e exigem todos os tópicos únicos com hashes coerentes. Ausência opcional
  não autoriza ignorar manifesto inválido nem aceitar lacunas iguais nos dois lados.

- Pacote v2 documenta ferramentas de treinamento delegado como condicionais;
  ausência por falta de permissão não invalida o catálogo básico. Validação do
  pacote continua recusando ferramentas desconhecidas. Prazo humano, runner e
  aprovação de lançamentos não são substituídos pelas skills do plugin.

Plugin v2 e runtime compartilham guia de recuperação/exemplos. Montagem inclui
compatibility.json com hashes de instruções, guia e catálogo mínimo por variante;
validação recusa guia/contrato divergentes, mesmo com inventário recalculado.
obter_capacidades anuncia esses hashes e versão/revisão do servidor (unknown
quando ausente). Comparação não certifica instalação no cliente nem concede tools.
Exemplos são sintéticos, nunca schema ou dados presumidos da persona conectada.

## Testes e limites

- Diagnóstico HTTPS usa GET para metadados e POST vazio sem credenciais para o
  challenge MCP v2. Fixture deve recusar GET no transporte com 405, como o runtime;
  não certificar conexão ChatGPT real a partir da descoberta pública.

- Cópias de fixture do plugin filtram caminhos relativos à raiz de origem.
  Diretório ancestral chamado build não exclui o pacote inteiro; artefatos
  gerados internos continuam excluídos. Validar a montagem real nesse cenário,
  sem reduzir os validadores ou confundir falha do harness com falha do runtime.
