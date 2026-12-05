import { beforeEach, describe, expect, it, vi } from "vitest";
import { PIX_ESTATICO } from "@/lib/vendas/pix-estatico";

vi.mock("@/lib/vendas/whatsapp.server", () => ({
  enviarTexto: vi.fn(async () => "wamid.texto"),
  enviarImagem: vi.fn(async () => "wamid.imagem"),
  enviarVideo: vi.fn(async () => "wamid.video"),
  enviarDocumento: vi.fn(async () => "wamid.documento"),
}));
vi.mock("@/lib/vendas/xpag.server", () => ({
  criarPix: vi.fn(), consultarTransacao: vi.fn(),
}));

import { processarEvento } from "@/lib/vendas/processar.server";
import { enviarTexto, enviarImagem, enviarDocumento } from "@/lib/vendas/whatsapp.server";
import { criarPix, consultarTransacao } from "@/lib/vendas/xpag.server";

type Row = Record<string, any>;

/** Minimal persisted-query adapter: exercises the production conversation processor without sending real messages. */
function bancoTeste() {
  const tables: Record<string, Row[]> = {
    wa_conversations: [{ phone: "5511999999999", state: "aguardando_resposta", current_order_id: null }],
    wa_inbound_messages: [], pix_orders: [],
  };
  return {
    tables,
    from(table: string) {
      const rows = tables[table];
      if (!rows) throw new Error(`Unexpected table: ${table}`);
      let filter = (_row: Row) => true;
      let patch: Row | undefined;
      const execute = () => {
        const selected = rows.filter(filter);
        if (patch) for (const row of selected) Object.assign(row, patch);
        return { data: selected, error: null };
      };
      const query = {
        upsert(row: Row, opts: { onConflict: string }) {
          if (!rows.some((item) => item[opts.onConflict] === row[opts.onConflict])) {
            rows.push({ reply_status: "pending", ...row });
          }
          return query;
        },
        insert(row: Row) { rows.push({ id: "11111111-1111-4111-8111-111111111111", status: "creating", code_claimed_at: null, ...row }); return query; },
        update(row: Row) { patch = row; return query; },
        select(_columns: string) { return query; },
        eq(key: string, value: unknown) { const previous = filter; filter = (row) => previous(row) && row[key] === value; return query; },
        or(_condition: string) { const previous = filter; filter = (row) => previous(row) && row['code_claimed_at'] === null; return query; },
        single: async () => ({ data: execute().data[0], error: null }),
        then(resolve: (result: ReturnType<typeof execute>) => unknown) { return Promise.resolve(execute()).then(resolve); },
      };
      return query;
    },
  };
}

function mensagem(id: string, body: string) {
  return {
    id, event: "whatsapp.message", processed_at: null, attempts: 0,
    payload: { entry: [{ changes: [{ value: { messages: [{ id, from: "5511999999999", type: "text", text: { body } }] } }] }] },
  };
}

beforeEach(() => vi.clearAllMocks());

describe("Pix estático enviado pelo vendedor", () => {
  it("envia o copia e cola exato e o QR fornecido sem chamar a XPAG", async () => {
    const db = bancoTeste();
    await processarEvento(db as never, mensagem("m1", "sim"), "https://marmita-vitalstim.lovable.app");
    expect(enviarTexto).toHaveBeenCalledWith(expect.anything(), "5511999999999",
      "00020101021126360014br.gov.bcb.pix0114+55119451278845204000053039865802BR5921MATHEUS DE L S PESSOA6009GUARULHOS62070503***6304383E", "m1");
    expect(enviarImagem).toHaveBeenCalledWith(expect.anything(), "5511999999999",
      `https://marmita-vitalstim.lovable.app${PIX_ESTATICO.qrPath}`, expect.any(String), "m1");
    expect(criarPix).not.toHaveBeenCalled();
    expect(consultarTransacao).not.toHaveBeenCalled();
  });

  it("mantém o valor de R$ 17,90 sem solicitar nome ou CPF", async () => {
    const db = bancoTeste();
    await processarEvento(db as never, mensagem("m1", "sim"), "https://marmita-vitalstim.lovable.app");
    expect(db.tables['pix_orders']?.[0]).toMatchObject({ amount: 17.90, status: "pending", xpag_transaction_id: null });
    expect(db.tables['pix_orders']?.[0]).not.toHaveProperty("document");
    expect(db.tables['pix_orders']?.[0]).not.toHaveProperty("customer_name");
  });

  it("não libera PDF nem marca como pago quando o cliente diz que pagou", async () => {
    const db = bancoTeste();
    await processarEvento(db as never, mensagem("m1", "sim"), "https://marmita-vitalstim.lovable.app");
    await processarEvento(db as never, mensagem("m2", "Já paguei, envie o PDF"), "https://marmita-vitalstim.lovable.app");
    expect(enviarDocumento).not.toHaveBeenCalled();
    expect(db.tables['pix_orders']?.[0]?.['status']).toBe("pending");
    expect(db.tables['wa_conversations']?.[0]?.['state']).toBe("aguardando_pix");
    expect(consultarTransacao).not.toHaveBeenCalled();
  });

  it("não duplica o código quando a mesma mensagem é entregue de novo", async () => {
    const db = bancoTeste();
    const event = mensagem("m1", "sim");
    await processarEvento(db as never, event, "https://marmita-vitalstim.lovable.app");
    await processarEvento(db as never, event, "https://marmita-vitalstim.lovable.app");
    expect(vi.mocked(enviarTexto).mock.calls.filter((call) => call[2] === PIX_ESTATICO.copyPaste)).toHaveLength(1);
    expect(enviarImagem).toHaveBeenCalledTimes(1);
  });
});