import { afterEach, describe, expect, it, vi } from "vitest";
import ebookAsset from "@/assets/oferta/150-palavras-profundas.pdf.asset.json";

vi.mock("@/lib/vendas/whatsapp.server", () => ({
  enviarDocumento: vi.fn(async () => "wamid.documento"),
  enviarTexto: vi.fn(async () => "wamid.texto"),
  enviarImagem: vi.fn(async () => "wamid.imagem"),
  enviarVideo: vi.fn(async () => "wamid.video"),
}));

import { confirmarPago } from "@/lib/vendas/processar.server";
import { enviarDocumento, enviarTexto } from "@/lib/vendas/whatsapp.server";
import { criarPix } from "@/lib/vendas/xpag.server";
import { TEXTOS } from "@/lib/vendas/fluxo";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Pix e entrega do e-book", () => {
  it("cria a cobrança de R$ 17,90 sem enviar nome ou CPF", async () => {
    vi.stubEnv("XPAG_CLIENT_ID", "cliente-teste");
    vi.stubEnv("XPAG_CLIENT_SECRET", "segredo-teste");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      ok: true, transaction_id: "pr_teste", copyPaste: "pix-teste", qr_img: "qr-teste",
    })));
    vi.stubGlobal("fetch", fetchMock);

    await criarPix({ amount: 17.90, externalId: "pedido-teste", webhookUrl: "https://exemplo.com/webhook" });

    const chamada = fetchMock.mock.calls[0];
    expect(chamada).toBeDefined();
    const corpo = JSON.parse(String(chamada?.[1]?.body));
    expect(corpo).toMatchObject({ currency: "BRL", amount: 17.90, external_id: "pedido-teste" });
    expect(corpo).not.toHaveProperty("name");
    expect(corpo).not.toHaveProperty("document");
  });

  it("ao confirmar o pagamento, envia o PDF antes do agradecimento com bênçãos", async () => {
    const order = {
      id: "11111111-1111-4111-8111-111111111111",
      phone: "5543999999999",
      e2e: null,
      link_sent_at: null,
    };
    const atualizacoes: Record<string, unknown>[] = [];
    let primeiraAtualizacao = true;
    const db = {
      from: (table: string) => table === "pix_orders" ? {
        update: (patch: Record<string, unknown>) => {
          atualizacoes.push(patch);
          if (primeiraAtualizacao) {
            primeiraAtualizacao = false;
            return { eq: () => ({ neq: async () => ({ error: null }) }) };
          }
          return { eq: async () => ({ error: null }) };
        },
        select: () => ({ eq: () => ({ single: async () => ({ data: order, error: null }) }) }),
      } : {
        update: () => ({ eq: async () => ({ error: null }) }),
      },
    };

    await confirmarPago(db as never, order.id, null, "https://marmita-vitalstim.lovable.app");

    expect(enviarDocumento).toHaveBeenCalledWith(
      expect.anything(), order.phone,
      `https://marmita-vitalstim.lovable.app${ebookAsset.url}`,
      "150 Palavras Profundas.pdf", TEXTOS.ebookLegenda,
    );
    expect(enviarTexto).toHaveBeenCalledWith(expect.anything(), order.phone, TEXTOS.agradecimento);
    expect(vi.mocked(enviarDocumento).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(enviarTexto).mock.invocationCallOrder[0] ?? 0);
    expect(atualizacoes.some((patch) => "link_sent_at" in patch)).toBe(true);
  });
});
