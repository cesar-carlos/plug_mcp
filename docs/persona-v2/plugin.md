# Pacotes privados Se7e

Contrato do perfil local **se7e-package-v1**. O pacote orienta o consumidor;
somente o servidor autoriza ferramentas e dados. Não instala, publica ou altera
conexões existentes. O [deploy de teste v2](first-test-deploy.md) está autorizado
por DV2-017; isso não comprova conexão ChatGPT nem libera o aceite integral.

## Gerações e variantes

### Páginas hospedadas e acesso por visitante

A base comum orienta distinguir retrato estático de página conectada. Não há
ponte Sites específica implementada neste repositório. Login de uma página não
cria concessão Se7e, e OAuth da conversa não é credencial reutilizável no frontend.
Nunca colocar Bearer, SQL privado ou token de serviço em bundle, HTML, URL ou
localStorage; não expor agente nem inventar endpoint REST de consultas.

A [documentação oficial de Sites](https://learn.chatgpt.com/docs/sites/data-and-connections)
descreve plugins por conexão e permissões de cada visitante em site privado do
workspace, com uso de plugins habilitado. O bypass SIWC não fornece identidade
de visitante nem acesso aos apps dele. A hipótese preferida para avaliar é essa
delegação gerenciada da plataforma, antes de construir uma ponte própria.
Isso não comprova disponibilidade do plugin Se7e nesse runtime.

Antes de integrar, comprovar descoberta das tools, vínculo autenticado da conexão
do visitante, escopo concedido, suporte às respostas/paginação e invalidação de
cache privado. Cabeçalhos de identidade somente podem ser confiados em ingresso
verificado da plataforma; isoladamente não substituem Bearer/OAuth nem grants.
Uma ponte própria exigiria contrato de sessão, origem, consentimento e revogação
antes da implementação. Nenhuma dessas opções autoriza acesso de serviço amplo.

A matriz PAGE-01..08 coordenada com mcp_test_agente permanece pendente para
integração/consumo: sessão ausente/expirada/revogada e visitante sem grant;
troca de fonte/consulta/filial; paginação 30+1/próxima/anterior/reset de filtro;
falha de atualização com leitura antiga identificada; isolamento e ausência de
segredos. Testes de entrega do treinamento e budgets só validam orientação.
Não foi publicado site, gerado bypass, alterado grant ou executada consulta ERP.

O guia de consulta inclui [PDF gerado](pdf-reports.md#contrato-e-autoridade)
como extensão opcional. Confira as ferramentas disponíveis na conexão e o
contrato concedido antes de gerar um relatório. Essas ferramentas não integram
o mínimo obrigatório do pacote, não habilitam o runtime por instalação e não
ampliam concessões JSON/BLOB. A validação offline não comprova download no cliente.

Antes de montar um pacote, `npm run training:check:persona-v2` verifica offline
os hashes da base/tópicos, os schemas de entrada, o manifesto e os orçamentos
de tamanho. Esse comando é executado pelo job documental do CI em Windows e
Linux. `npm run training:check` inclui essa verificação e também exige o checkout
do hub no commit/contrato fixados; o gate `release:check` mantém ambos os escopos.
Nenhum desses comandos comprova qualidade de respostas de uma IA real.
As jornadas, referências e limites dessa avaliação estão no
[contrato do avaliador](consumer-evaluation.md).

O empacotador v2 gera `references/consumer-guide.md` em cada skill a partir do
mesmo guia usado no runtime. A validação confere conteúdo e referência, mesmo
se o inventário for recalculado. O guia cobre recuperação de erros e exemplos
sintéticos; não comprova comportamento real do modelo.

`compatibility.json`, no formato `persona-plugin-compatibility-v2`, registra
variante e hashes das instruções, guia e catálogo, além de `trainingBaseHash`
e `trainingTopicsHash`. O primeiro corresponde a `training.baseHash`; o segundo
é SHA-256 do JSON canônico de `training.topics`, incluindo nomes, hashes e bytes.
Alterar só um tópico também invalida a compatibilidade. Formato v1 ou campos
ausentes são recusados; é necessário remontar o pacote e obter capacidades do
servidor atualizado. Não há promoção automática de pacotes antigos.
`obter_capacidades` autenticado retorna `pluginCompatibility` e `serverBuild`;
a revisão declarada fica `unknown` quando não há SHA válido. Não inferir revisão
instalada nem integridade do deploy apenas desse metadado.

Após montar/validar o pacote, salvar o objeto decodificado de capacidades em
arquivo local sem credenciais e executar:

```sh
npm run plugin:compare -- --package=CAMINHO_DO_PACOTE --capabilities=capacidades.json
```

Após um deploy, capture novamente a resposta autenticada de `obter_capacidades`
da conexão desejada, sem credenciais, e exija também o SHA completo publicado:

```sh
npm run plugin:compare -- --package=CAMINHO_DO_PACOTE --capabilities=capacidades.json --expected-revision=SHA_COMPLETO_DO_DEPLOY
```

O argumento exige 40 caracteres hexadecimais minúsculos. SHA ausente, `unknown`
ou divergente reprova a comparação, mesmo com hashes de treinamento iguais.
`deployment.revisionMatches` registra essa comparação; `liveServerVerified:false`
e `installedPackageVerified:false` deixam explícito que o arquivo é um snapshot.
O comando não autentica nem consulta a rede. Não substitui a verificação do SHA,
imagem, saúde e logs do servidor/worker descrita no
[procedimento de deploy](first-test-deploy.md). Um snapshot antigo não prova o
estado atual e nunca deve ser reutilizado como confirmação de outro deploy.

A comparação recusa pacote inválido/obsoleto e retorna falha quando os contratos
divergem. `installedPackageVerified:false` permanece explícito: pacote local e
snapshot da resposta não comprovam instalação no ChatGPT. O roteiro de
[validação sintética no cliente](plugin-client-validation.md) registra a pendência.

O relatório inclui `diagnostics` por componente, com `reason` e `action`:
formato/campo inválido, variante ou hash divergente indicam o que revisar e os
comandos `plugin:package`, `plugin:check` e `plugin:compare` para remontar,
validar e comparar. `packageValidation` informa recusa da validação local sem
expor mensagens internas. Falhas de leitura/argumentos informam a etapa fixa
em stderr. Nenhum diagnóstico devolve valores inválidos, nomes de campos livres
ou credenciais, corrige inventários ou afirma atualizar uma instalação.
O relatório não ecoa URL de recurso nem versão livre extraídas do inventário,
inclusive quando a validação do pacote falha. Dados rejeitados nunca são usados
como metadados públicos do diagnóstico.

O pacote inclui `training-manifest.json` com os tópicos e hashes gerados.
Sua validação local confere o conteúdo exato. Quando `training` acompanha as
capacidades do servidor, a comparação confere primeiro os hashes agregados e
depois identifica divergências como `trainingTopics.sql`, incluindo tópicos
ausentes. Manifesto incoerente gera `trainingManifest`, sem confiar em nomes
livres. Servidor sem manifesto conserva apenas o diagnóstico agregado; a falta
de detalhe nunca transforma divergência em compatibilidade.
Cada manifesto fornecido é validado mesmo quando o outro lado não o fornece.
Ele deve incluir todos os tópicos conhecidos, sem duplicatas, e corresponder aos
hashes agregados daquele lado. Dois manifestos com a mesma lacuna não comprovam
compatibilidade. Manifesto opcional ausente mantém apenas a comparação agregada;
manifesto presente e inválido reprova o diagnóstico, sem expor campos livres.

| Geração      | Fonte                     | Portátil                                   | ChatGPT                                   |
| ------------ | ------------------------- | ------------------------------------------ | ----------------------------------------- |
| `legacy`     | `plugins/se7e-chatgpt`    | `/mcp/chatgpt`, OAuth legado               | `.app.json` com ID real da conexão legada |
| `persona-v2` | `plugins/se7e-persona-v2` | `/mcp`, Bearer manual informado no cliente | `.app.json`, ID real da conexão OAuth v2  |

O candidato v2 usa contexto da persona, fontes concedidas, diagnóstico local,
consulta, cruzamento e operações efetivamente disponíveis. Treinamento e
publicação têm ferramentas delegadas condicionadas à descoberta, permissões,
consentimento e teto do hub. A skill orienta rascunhos, casos/relatórios, template
exato e revisão/publicação. Prazo humano fica no console e runners são separados;
publicar não aprova lançamentos. Gestão editorial geral e homologação continuam
no [plano restante](remaining-plan.md). Não há captura automática de consultas.
O pacote legado conserva seus contratos próprios.

As instruções de treinamento do pacote v2 distinguem casos comuns de casos com
origem editorial. Cadastro/edição de casos SQL e cruzamentos vinculados a datasets
exigem Client no console; tools não podem apagar a origem para contornar essa
restrição. A importação direta SQL é orientada pelo navegador, sem nova tool ou
consulta intermediária. Casos de consulta conservam a edição delegada limitada
à origem já salva. [Contrato editorial](knowledge-library.md).

Manutenção segue a skill `plugin-creator:update-plugin` pelo caminho de servidor
MCP hospedado separadamente: editar este repositório e usar a distribuição
existente, preservando identidade, conexão e permissões. Revisar ou montar o
pacote local não cria outro plugin na conta nem atualiza uma instalação remota.

## Montagem e verificação

Selecionar explicitamente geração, ambiente HTTPS e variante. Para um candidato
portátil v2, apontar ao ambiente isolado de homologação:

```sh
npm run plugin:package -- --runtime=persona-v2 --portable --public-base-url=https://homologacao.example.test --output=plugins/se7e-persona-v2/build/rodada-nova
npm run plugin:check -- --runtime=persona-v2 --portable --public-base-url=https://homologacao.example.test --package=plugins/se7e-persona-v2/build/rodada-nova/persona-v2/portable/se7e
```

O domínio acima é ilustrativo; não comprova ambiente provisionado. Substituir
pelo endpoint autorizado. O Bearer não é argumento nem arquivo do pacote.
Configurar autenticação somente na interface segura do cliente.
Montagem e validação recusam `connectionId` na variante portátil, inclusive nas
APIs internas, sem descartar silenciosamente a conexão informada.
Comparações de objetos JSON ignoram somente a ordem das chaves; valores, campos
adicionais e ordem dos arrays continuam sendo conferidos. O inventário mantém
SHA-256 dos bytes reais: editar a formatação de um arquivo ainda exige remontagem
ou inventário correspondente, sem constituir assinatura de autoria.

Legado ChatGPT exige `--runtime=legacy --connection-id=ID_REAL`, sem `--portable`.
O ID deve ser o identificador do aplicativo da conexão privada existente,
com prefixo `asdk_app_`, `connector_` ou `templated_apps_`, seguido por letra ou
dígito e depois somente letras, dígitos, `_` ou `-`. IDs de plugin
(`plugin_asdk_app_`), URLs e nomes de exibição são recusados. Não converter
prefixos automaticamente; copiar o ID real da descoberta. Essa regra vale para
as duas gerações. A validação sintática não comprova existência remota. `PUBLIC_BASE_URL`
pode substituir o argumento de URL. `plugin:check` não carrega `.env`, não faz
rede e não escreve no pacote. O código de saída é 0 para aprovação local e 1
para recusa; erros não imprimem arquivos, credenciais ou entradas recebidas.

Montagem e verificação emitem diagnóstico JSON seguro em stderr com `stage`,
`code`, `action` e `installedPackageVerified:false`. As etapas são `arguments`,
`package` e `validation`; as categorias distinguem configuração inválida,
arquivo inseguro/alterado durante a leitura, conteúdo potencialmente secreto,
destino existente, integridade e contrato divergentes. Falhas não classificadas
retornam `INVALID_PACKAGE`, sem copiar mensagens de exceção, caminhos ou valores.
As APIs e a CLI usam a mesma validação de geração, variante, URL e conexão.

Arquivos são lidos com limite de bytes por descritor e conferência de identidade,
tamanho e datas antes/depois; mudança concorrente detectada recusa o pacote,
sem retry. A leitura bloqueia links finais e verifica que o caminho ainda aponta
ao arquivo aberto. Isso não cria um snapshot atômico de toda a árvore: a origem
e seus diretórios ancestrais devem permanecer sob controle do operador, sem
edição concorrente durante a montagem ou validação.
Falha no fechamento do descritor não substitui a falha principal: `cleanupFailed`
registra a ocorrência sem mensagem nativa. Se somente o fechamento falhar, o
resultado também é recusado, com `FILE_CLOSE_FAILED`; falha nativa durante leitura
usa `FILE_READ_FAILED`, sem expor caminho ou conteúdo.

Destino final: `<output>/<geração>/<variante>/se7e`. Destinos existentes são
recusados, inclusive em montagem concorrente. Um lease serializa a montagem;
staging privada é validada antes de disponibilizar o diretório final. Não remover
um lease abandonado sem verificar que o processo anterior terminou. O comando
não cria ZIP, instala, registra conexão ou distribui o artefato.

## Perfil validado

A skill de consulta v2 orienta anexos JSON/binários somente quando publicados e
concedidos; catálogo mínimo inclui criar_anexo_consulta/obter_anexo. Binário exige
coluna física, metadados positivos e um registro completo, sem conversão ou
recriação automática. [Contrato](attachments.md). Não altera instalações ou IDs;
validação local do pacote não certifica download no ChatGPT real.

Schemas locais fixados em [manifesto](../../contracts/plugins/se7e-manifest-v1.schema.json),
[skill](../../contracts/plugins/se7e-skill-v1.schema.json) e
[inventário](../../contracts/plugins/se7e-record-v1.schema.json).
São o subconjunto Se7e suportado do formato Agent Plugins 1.0.0; não afirmam
suportar todas as extensões upstream. Testes verificam a igualdade entre esses
schemas e o validador executado. Montagem e verificação não baixam schemas.

O validador exige:

- Identidade `se7e`, versão SemVer, descrição curta de até 30 caracteres.
- Duas skills com pasta/nome iguais, frontmatter YAML válido, descrição, corpo e
  geração explícitos. Tools declaradas e citadas em código inline devem coincidir
  com o catálogo mínimo da geração. Testes de `tools/list` conferem esse catálogo
  com o runtime; o catálogo não é concessão nem substitui descoberta autenticada.
- Referências Markdown internas existentes e contidas, caminhos relativos sem
  `..`, URL externa somente HTTPS sem usuário/senha. Não há acesso à rede para
  conferir conteúdo externo. Referências por rótulo e HTML não são interpretadas
  como dependências deste perfil; não utilizá-las para incluir arquivos.
- Ausência de links simbólicos, arquivos de ambiente, chaves, logs, caminhos
  externos, formatos desconhecidos e registros MCP duplicados. Há limites de
  arquivos, profundidade e bytes. Detecção de possíveis segredos é conservadora;
  não prova a ausência de qualquer texto confidencial arbitrário.
- Correspondência exata entre geração, versão, endpoint, variante, ambiente e ID
  da conexão; `.app.json` somente ChatGPT e `mcp.json` somente portátil.
- Inventário completo de arquivos e SHA-256, incluindo catálogo e assets.
  `se7e-package.json` não inclui o próprio hash. Hashes detectam divergência;
  não constituem assinatura de autoria ou comprovação da conexão remota.

## Identidade oficial

Usar os PNGs normais `web/public/icon-192.png` e `icon-512.png`, já incorporados
do material oficial `D:\Developer\Data7\Expedicao\Icon Kitchen`. A montagem copia
esses arquivos para `assets/se7e-192.png` e `assets/se7e-512.png`; valida seus hashes
fixados no projeto. Não usa versões maskable, não recolore nem recorta o símbolo.
Logo e ícone viajam dentro do artefato; não há dependência da pasta externa.
O mesmo par fica público em `/brand/icon-192.png` e `/brand/icon-512.png`, com
leitura anônima e cabeçalhos que permitem consumo por outro site. O `initialize`
anuncia essas URLs em `serverInfo.icons`. Registro por pacote usa a cópia interna;
um formulário que só aceita arquivo pode baixar essas URLs. A URL não concede
acesso nem substitui o arquivo enviado pelo operador no cliente.
Cada persona pode ter um PNG próprio em `/brand/personas/{personaId}/icon`.
A escolha é feita no console, em Visão geral → Editar persona, e não altera
`authorization_version`, publicação ou concessões. Sem imagem, vale o ícone Se7e.
O `initialize` continua anunciando somente os ícones oficiais do servidor.
O [console](console.md) documenta os demais assets da interface.
Inclui galeria de mascotes comunitários MIT com retratos e pacotes Pets v2 para
download manual. Retrato escolhido continua sendo PNG da persona; animação é
prévia local. Não substitui a identidade oficial do pacote, configura avatar de
Dot ou instala conexões/Pets no ChatGPT. Compatibilidade do atlas depende do
cliente; ver [formatos e limites](console.md#mascotes-comunitários-e-chatgpt).
O PNG pode ser baixado separadamente em cada cartão. ZIPs e instruções ficam
recolhidos em “Usar no ChatGPT ou Codex”; nenhum desses downloads confirma
instalação ou muda o ícone oficial do plugin.

## OAuth v2 e aceite pendente

O contrato aprovado exige `/mcp/chatgpt` v2 separado, scope `se7e:persona`,
`get_profile` com identidade opaca estável e revogação somente da conexão atual.
Audience/resource são o endpoint configurado; cliente/redirects exatos, PKCE
S256, códigos de uso único e refresh rotativo com detecção de replay.
Transação de 15 minutos, código de 60 segundos, access de 15 minutos e concessão
de até 30 dias, limitada pelo token originador. Alterações desse token invalidam
conservadoramente derivados; ampliações não são herdadas. Não persistir senha ou
JWT do responsável. Implementado na composição v2, habilitado explicitamente com
allowlist própria, consentimento explícito, stores cifrados e locks v2.
[Configuração, endpoints e limites](oauth.md). Setups de cadastro e rotação da
credencial de fonte exigem gerenciar_fontes, delegação vigente do hub e
consentimento explícito. Tools são condicionais; não assumir sua presença sem
descoberta. Segredos e reautenticação do responsável ficam no navegador.
O setup `iniciar_rotacao_token_persona` exige gerenciar_tokens consentido e
delegação vigente; devolve somente link, com confirmação humana e segredo novo
exclusivo do navegador. `iniciar_emissao_token_persona` propõe concessões e prazo
limitados para confirmação no navegador; nunca recebe/devolve Bearer. As tools
condicionais `iniciar_cadastro_integracao` e `iniciar_rotacao_credenciais_integracao`
exigem gerenciar_integracoes, consentimento e delegação; credenciais entram só no
navegador. Não ativam integração ou operações nem fazem chamadas externas.
O catálogo mínimo ChatGPT inclui
`get_profile` e `revogar_conexao_chatgpt`; o portátil permanece manual.

Montagem ChatGPT v2: usar os comandos existentes com `--runtime=persona-v2`,
sem `--portable`, passando `--connection-id=ID_REAL` da conexão privada de
homologação e o endpoint HTTPS correspondente. A montagem não verifica
remotamente esse ID nem cria/atualiza uma conexão; a instalação é evidência separada.

O validador local não comprova instalação privada ou conversa no ChatGPT.

O pacote candidato v2 orienta consultas REST/MCP e ações externas publicadas:
preparar, encaminhar para aprovação no console, executar o fingerprint vigente e
acompanhar o journal. Desconhecido nunca autoriza retry e cancelamento só precede
o envio. `conciliar_acao_externa` consulta somente a leitura treinada publicada,
com a chave original; evidência separada não altera receipt ou permite reenvio.
Catálogo offline e metadata das skills refletem as tools disponíveis;
não alteram ID, endpoint ou conexão instalada. [Contrato externo](external-integrations.md).
O [procedimento HTTPS/manual v2](oauth.md#homologação-https-e-conexão-manual)
inclui `persona:https-check`: discovery e pacote/CIMD são verificações separadas
da conexão efetiva. Não usar `chatgpt:check` legado para certificar a v2 nem
reapontar uma conexão operacional apenas porque seu ID foi localizado.
Essas evidências integram `oauth-and-console` e `coordinated-cutover` na
[matriz](acceptance.md). Os testes técnicos exigem ambiente isolado, descoberta
autorizada, consulta publicada e cenários de OAuth/revogação. Instalação/conversa
manual no cliente está dispensada por DV2-015; nenhum identificador
sintético de teste poderá ser distribuído como conexão real.
