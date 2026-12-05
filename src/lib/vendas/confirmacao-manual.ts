/** Seller identity comes only from server configuration, never customer content. */
export function vendedorAutorizado(remetente: string, configurado: string | undefined) {
  if (!configurado) return false;
  const numero = configurado.replace(/\D/g, "");
  return /^55\d{10,11}$/.test(numero) && remetente === numero;
}

/** Use the exact order UUID, avoiding ambiguous payments to a shared static Pix. */
export function pedidoParaLiberar(texto: string | undefined): string | null {
  const resultado = texto?.trim().match(/^liberar\s+([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i);
  return resultado?.[1]?.toLowerCase() ?? null;
}