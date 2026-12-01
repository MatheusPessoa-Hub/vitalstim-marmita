import { describe, expect, it } from "vitest";
import { TEXTOS, proximoPasso } from "@/lib/vendas/fluxo";

describe("fluxo de venda do e-book no WhatsApp", () => {
  it("começa com saudação cristã, vídeo separado e pergunta formal", () => {
    const r = proximoPasso("menu");
    expect(r.estado).toBe("aguardando_resposta");
    expect(r.acoes.map((a) => a.tipo)).toEqual(["texto", "video", "texto"]);
    expect(TEXTOS.saudacao).toContain("Jesus");
    expect(TEXTOS.videoLegenda).toContain("150 reflexões bíblicas");
    expect(TEXTOS.pergunta).toContain("R$ 17,90");
  });

  it("qualquer resposta após a pergunta gera o Pix diretamente", () => {
    const r = proximoPasso("aguardando_resposta");
    expect(r).toEqual({ estado: "aguardando_pix", acoes: [{ tipo: "gerar_pix" }] });
  });

  it("não usa botões nem pede nome ou CPF em nenhuma etapa", () => {
    const estados = ["menu", "aguardando_resposta", "aguardando_pix", "pago", "pedir_nome", "pedir_cpf"] as const;
    for (const estado of estados) {
      const r = proximoPasso(estado);
      expect(r.acoes.map((a) => a.tipo)).not.toContain("botoes");
    }
    const mensagens = Object.values(TEXTOS).join(" ");
    expect(mensagens).not.toContain("nome completo");
    expect(mensagens).not.toContain("envie seu CPF");
  });

  it("após o Pix, uma nova mensagem confere o pagamento sem gerar outra cobrança", () => {
    expect(proximoPasso("aguardando_pix").acoes).toEqual([{ tipo: "conferir_pix" }]);
  });

  it("a entrega é o PDF e o agradecimento deseja boa leitura e bênçãos de Jesus", () => {
    expect(TEXTOS.ebookLegenda).toContain("PDF");
    expect(TEXTOS.agradecimento).toContain("boa leitura");
    expect(TEXTOS.agradecimento).toContain("Jesus abençoe");
    expect(TEXTOS.agradecimento).not.toContain("marmita-vitalstim");
  });

  it("conversas antigas entram no novo fluxo sem solicitar os dados antigos", () => {
    expect(proximoPasso("pedir_nome").estado).toBe("aguardando_resposta");
    expect(proximoPasso("pedir_cpf").acoes.map((a) => a.tipo)).toEqual(["texto", "video", "texto"]);
  });
});
