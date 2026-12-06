import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bancoTeste, mensagem } from "./vendas-banco-teste";
import { pedidoParaLiberar, vendedorAutorizado } from "@/lib/vendas/confirmacao-manual";

vi.mock("@/lib/vendas/whatsapp.server", () => ({
  enviarTexto: vi.fn(async () => "wamid.texto"),
  enviarImagem: vi.fn(async () => "wamid.imagem"),
  enviarVideo: vi.fn(async () => "wamid.video"),
  enviarDocumento: vi.fn(async () => "wamid.documento"),
}));
import { confirmarPago, processarEvento } from "@/lib/vendas/processar.server";
import { enviarDocumento, enviarTexto } from "@/lib/vendas/whatsapp.server";

const vendedor = "5511888888888";
const pedido = "11111111-1111-4111-8111-111111111111";
const origin = "https://marmita-vitalstim.lovable.app";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("WHATSAPP_SELLER_PHONE", vendedor); });
afterEach(() => vi.unstubAllEnvs());

async function pedidoPendente() {
  const db = bancoTeste();
  await processarEvento(db as never, mensagem("cliente-pix", "sim"), origin);
  vi.clearAllMocks();
  return db;
}

describe("Liberação manual pelo vendedor", () => {
  it("fica desativada sem número autorizado e rejeita qualquer outro remetente", () => {
    expect(vendedorAutorizado(vendedor, undefined)).toBe(false);
    expect(vendedorAutorizado("5511999999999", vendedor)).toBe(false);
    expect(vendedorAutorizado(vendedor, "+55 (11) 88888-8888")).toBe(true);
    expect(pedidoParaLiberar(`liberar ${pedido}`)).toBe(pedido);
    expect(pedidoParaLiberar("liberar qualquer pedido")).toBeNull();
  });

  it("cliente não consegue liberar o próprio pedido por comando ou comprovante", async () => {
    const db = await pedidoPendente();
    await processarEvento(db as never, mensagem("cliente-liberar", `liberar ${pedido}`), origin);
    expect(db.tables['pix_orders']?.[0]?.['status']).toBe("pending");
    expect(enviarDocumento).not.toHaveBeenCalled();
    await expect(confirmarPago(db as never, pedido, null, origin)).rejects.toThrow("trusted seller confirmation");
    expect(db.tables['pix_orders']?.[0]?.['status']).toBe("pending");
  });

  it("vendedor confirma um pedido de R$ 17,90 e envia PDF e agradecimento uma única vez", async () => {
    const db = await pedidoPendente();
    await processarEvento(db as never, mensagem("vendedor-1", `liberar ${pedido}`, vendedor), origin);
    expect(db.tables['pix_orders']?.[0]).toMatchObject({ status: "paid", amount: 17.90, manual_confirmed_by: vendedor, manual_confirmation_message_id: "vendedor-1" });
    expect(db.tables['wa_conversations']?.[0]?.['state']).toBe("pago");
    expect(enviarDocumento).toHaveBeenCalledTimes(1);
    await processarEvento(db as never, mensagem("vendedor-1", `liberar ${pedido}`, vendedor), origin);
    await processarEvento(db as never, mensagem("vendedor-2", `liberar ${pedido}`, vendedor), origin);
    expect(enviarDocumento).toHaveBeenCalledTimes(1);
    expect(vi.mocked(enviarTexto).mock.calls.filter(c => c[1] === "5511999999999")).toHaveLength(1);
  });

  it("dois comandos simultâneos não enviam dois PDFs", async () => {
    const db = await pedidoPendente();
    await Promise.all([
      processarEvento(db as never, mensagem("vendedor-a", `liberar ${pedido}`, vendedor), origin),
      processarEvento(db as never, mensagem("vendedor-b", `liberar ${pedido}`, vendedor), origin),
    ]);
    expect(enviarDocumento).toHaveBeenCalledTimes(1);
  });

  it("retoma apenas o agradecimento se ele falhou após o envio do PDF", async () => {
    const db = await pedidoPendente();
    vi.mocked(enviarTexto).mockRejectedValueOnce(new Error("WhatsApp send failed [400]: rejeitado"));
    await expect(processarEvento(db as never, mensagem("vendedor-falha", `liberar ${pedido}`, vendedor), origin)).rejects.toThrow();
    expect(db.tables['pix_orders']?.[0]?.['ebook_sent_at']).toEqual(expect.any(String));
    await processarEvento(db as never, mensagem("vendedor-retry", `liberar ${pedido}`, vendedor), origin);
    expect(enviarDocumento).toHaveBeenCalledTimes(1);
    expect(db.tables['pix_orders']?.[0]?.['link_sent_at']).toEqual(expect.any(String));
  });

  it("comando pedidos lista somente para o vendedor, sem avançar a conversa de venda", async () => {
    const db = await pedidoPendente();
    await processarEvento(db as never, mensagem("lista", "pedidos", vendedor), origin);
    expect(enviarTexto).toHaveBeenCalledWith(expect.anything(), vendedor, expect.stringContaining(pedido), "lista");
    expect(db.tables['wa_conversations']).toHaveLength(1);
    expect(enviarDocumento).not.toHaveBeenCalled();
  });

  it("não reenvia o PDF quando o resultado do envio anterior é incerto", async () => {
    const db = await pedidoPendente();
    vi.mocked(enviarDocumento).mockRejectedValueOnce(new Error("Timeout"));
    await expect(processarEvento(db as never, mensagem("timeout", `liberar ${pedido}`, vendedor), origin)).rejects.toThrow("Timeout");
    await processarEvento(db as never, mensagem("novo-comando", `liberar ${pedido}`, vendedor), origin);
    expect(enviarDocumento).toHaveBeenCalledTimes(1);
    expect(db.tables['pix_orders']?.[0]?.['error']).toContain("incerto");
    expect(db.tables['pix_orders']?.[0]?.['link_sent_at']).toBeNull();
  });

  it("não aprova pedidos inexistentes ou com valor diferente de R$ 17,90", async () => {
    const db = await pedidoPendente();
    const order = db.tables['pix_orders']?.[0];
    if (!order) throw new Error("Missing fixture");
    order['amount'] = 1;
    await processarEvento(db as never, mensagem("valor-incorreto", `liberar ${pedido}`, vendedor), origin);
    await processarEvento(db as never, mensagem("inexistente", "liberar 22222222-2222-4222-8222-222222222222", vendedor), origin);
    expect(order['status']).toBe("pending");
    expect(enviarDocumento).not.toHaveBeenCalled();
  });
});