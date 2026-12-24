# Credencial e OAuth de gestão (M06)

Módulo isolado da conexão administrativa. Não substitui o
[OAuth da persona](oauth.md). A composição de produção ainda não monta estas
rotas: o compose isolado I01 liga `m06CredentialSurface` depois de
`profileTransport.afterAdminSession` (P00 de produção permanece no-op). T02 liga o catálogo mínimo ao hub.
H01 fornece o papel vigente consultado por `GestaoAuthorityPort`.

A persistência de identidade, token, `conteudo_enc` e auditoria é a porta
`GestaoUserStore` de M01. Este runtime grava `consumed_at` e não altera 0059,
o worker nem o cofre.

## Superfície

| Interface                                                  | Contrato                                                                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `/mcp/gestao`                                              | Bearer manual do token administrativo. Recusa access OAuth e tokens de persona.                                      |
| `/mcp/gestao/chatgpt`                                      | Access OAuth de gestão. Recusa token manual. Challenge aponta só à descoberta da gestão.                             |
| `/.well-known/oauth-protected-resource/mcp/gestao/chatgpt` | Recurso `…/mcp/gestao/chatgpt`, escopo `se7e:gestao`.                                                                |
| `/.well-known/oauth-authorization-server/oauth/gestao`     | Emissor com caminho `/oauth/gestao`. Não sobrepõe `/.well-known/oauth-authorization-server` da persona.              |
| `/oauth/gestao/authorize`                                  | GET inicia a transação. PKCE S256, callback exato. Cookie `__Host-` só em HTTPS; HTTP isolado usa `gestao_oauth_v2`. |
| `/oauth/gestao/authenticate`                               | POST do navegador confere o token manual.                                                                            |
| `/oauth/gestao/consent`                                    | Seleção explícita; omissão deixa ações e agentes vazios.                                                             |
| `/oauth/gestao/token`                                      | Código ou refresh. Refresh repetido revoga a conexão. Cliente público, sem secret.                                   |
| `/oauth/gestao/revoke`                                     | Revoga só a conexão do access/refresh apresentado.                                                                   |
| `/api/gestao/tokens`                                       | Emissão, resumo, edição, rotação e revogação por versão. Segredo só no POST.                                         |

O titular User não precisa de persona. O token administrativo não lista nem
executa skills, fontes ou SQL. `tools/list` devolve o catálogo mínimo
`listar_meus_agentes`, `listar_solicitacoes_recebidas` e
`preparar_decisao_de_acesso`. Chamadas fora dessa lista são recusadas.

## Registro

```ts
registerGestaoCredentialSurface(app, {
  oauth,
  tokens,
  publicBaseUrl,
  sessions, // sessão cookie de M02
  readSessionId, // cookie User, não o da persona
});
```

Homologação própria: `scripts/homologation/gestao-https.ts`. Não altera as
provas exatas da persona.
