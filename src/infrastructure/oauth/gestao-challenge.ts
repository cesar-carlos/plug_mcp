import { GESTAO_RESOURCE_METADATA_PATH } from "../../application/persona-v2/gestao-catalog.js";

/** Texto fixo da gestão. Não usa metadados nem realm da persona. */
export const gestaoOAuthChallenge = (publicBaseUrl: string, invalidToken = false): string => {
  const origin = new URL(publicBaseUrl).origin;
  const metadata = new URL(GESTAO_RESOURCE_METADATA_PATH, origin);
  const quote = (value: string): string => `"${value.replace(/["\\]/g, "\\$&")}"`;
  return `Bearer resource_metadata=${quote(metadata.toString())}${
    invalidToken
      ? ', error="invalid_token", error_description="Token de acesso invalido. Use refresh se disponivel."'
      : ""
  }`;
};

export const gestaoManualChallenge = (): string => 'Bearer realm="se7e-gestao"';
