/**
 * Resolução tipada da conta adicional sem abrir o Map privado de M02.
 * Devolve só a identidade pública. Tokens da conta nunca atravessam esta porta:
 * o cadastro usa o login técnico informado no navegador.
 */
export interface GestaoAccountRefIdentity {
  readonly accountRef: string;
  readonly clientId: string;
  readonly active: boolean;
}

export interface GestaoAccountRefResolvePort {
  resolve(ownerSessionId: string, accountRef: string): Promise<GestaoAccountRefIdentity | null>;
}
