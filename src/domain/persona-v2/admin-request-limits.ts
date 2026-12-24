/** Transport budgets are independent of permission cardinality and authority. */
export const ADMIN_JSON_BYTES = 64 * 1024;
export const TOKEN_JSON_BYTES = 1024 * 1024;
export const SETUP_FORM_BYTES = 24 * 1024;
/** MCP ceiling for future thumbnail/event uploads. Actual routes still use the smaller hub limit. */
export const UPLOAD_BYTES = 2 * 1024 * 1024;
export const TOKEN_REQUEST_TOO_LARGE =
  "As concessões selecionadas excedem o limite de 1 MiB por solicitação. Reduza a seleção ou distribua os acessos entre tokens. Nenhuma alteração foi aplicada; o formulário foi preservado.";
export const ADMIN_REQUEST_TOO_LARGE =
  "A solicitação excede o limite de 64 KiB. Reduza o conteúdo antes de enviar. Nenhuma alteração foi aplicada.";
export const UPLOAD_REQUEST_TOO_LARGE =
  "O arquivo excede o limite desta rota. Reduza o tamanho antes de enviar. Nenhum conteúdo foi armazenado.";
export const SETUP_FORM_TOO_LARGE =
  "O formulário de setup excede 24 KiB. Reduza os campos antes de enviar. As credenciais foram descartadas.";

export function isPersonaTokenWritePath(path: string, method: string): boolean {
  return (
    method.toUpperCase() === "POST" &&
    /^\/api\/admin\/personas\/[0-9a-f-]{36}\/tokens(?:\/[0-9a-f-]{36}\/(?:editar|rotacionar))?\/?$/i.test(
      path,
    )
  );
}

export function isGestaoTokenWritePath(path: string, method: string): boolean {
  return (
    method.toUpperCase() === "POST" &&
    /^\/api\/gestao\/tokens(?:\/[0-9a-f-]{36}\/(?:editar|rotacionar))?\/?$/i.test(path)
  );
}

export function isTokenWritePath(path: string, method: string): boolean {
  return isPersonaTokenWritePath(path, method) || isGestaoTokenWritePath(path, method);
}
export function isSetupFormPath(path: string, method: string): boolean {
  return method.toUpperCase() === "POST" && /^\/app\/setup\/[^/]+\/?$/.test(path);
}

export function isUploadPath(path: string, method: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  return /\/thumbnail\/?$/i.test(path) || /\/eventos(?:\/|$)/i.test(path);
}

export function isCredentialLoginPath(path: string, method: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  const normalized = path.replace(/\/$/, "") || "/";
  return (
    normalized === "/api/admin/login" ||
    normalized === "/api/gestao/login" ||
    normalized === "/api/admin/contas/autenticar"
  );
}

export function adminBodyLimitBytes(path: string, method: string): number {
  if (isTokenWritePath(path, method)) return TOKEN_JSON_BYTES;
  if (isUploadPath(path, method)) return UPLOAD_BYTES;
  if (isSetupFormPath(path, method)) return SETUP_FORM_BYTES;
  return ADMIN_JSON_BYTES;
}

export function adminTooLargeMessage(path: string, method: string): string {
  if (isTokenWritePath(path, method)) return TOKEN_REQUEST_TOO_LARGE;
  if (isUploadPath(path, method)) return UPLOAD_REQUEST_TOO_LARGE;
  if (isSetupFormPath(path, method)) return SETUP_FORM_TOO_LARGE;
  return ADMIN_REQUEST_TOO_LARGE;
}
