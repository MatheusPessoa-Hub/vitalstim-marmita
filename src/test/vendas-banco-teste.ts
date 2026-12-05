type Row = Record<string, any>;

/** Persisted-query adapter for the real processor, without external messages. */
export function bancoTeste() {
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
      let max = Infinity;
      const execute = () => {
        const selected = rows.filter(filter).slice(0, max);
        if (patch) for (const row of selected) Object.assign(row, patch);
        return { data: selected, error: null };
      };
      const query = {
        upsert(row: Row, opts: { onConflict: string }) {
          if (!rows.some((item) => item[opts.onConflict] === row[opts.onConflict])) rows.push({ reply_status: "pending", ...row });
          return query;
        },
        insert(row: Row) {
          rows.push({ id: "11111111-1111-4111-8111-111111111111", status: "creating", code_claimed_at: null, delivery_claimed_at: null, link_sent_at: null, ebook_sent_at: null, ...row });
          return query;
        },
        update(row: Row) { patch = row; return query; },
        select(_columns: string) { return query; },
        eq(key: string, value: unknown) { const p = filter; filter = (r) => p(r) && r[key] === value; return query; },
        neq(key: string, value: unknown) { const p = filter; filter = (r) => p(r) && r[key] !== value; return query; },
        is(key: string, value: null) { const p = filter; filter = (r) => p(r) && (r[key] ?? null) === value; return query; },
        in(key: string, values: unknown[]) { const p = filter; filter = (r) => p(r) && values.includes(r[key]); return query; },
        or(condition: string) {
          const key = condition.split(".")[0];
          if (!key) throw new Error("Missing claim column");
          const limit = condition.split(".lt.")[1];
          const p = filter;
          filter = (r) => p(r) && (r[key] == null || (limit !== undefined && r[key] < limit));
          return query;
        },
        order(_key: string, _opts: unknown) { return query; },
        limit(value: number) { max = value; return query; },
        single: async () => ({ data: execute().data[0], error: null }),
        maybeSingle: async () => ({ data: execute().data[0] ?? null, error: null }),
        then(resolve: (result: ReturnType<typeof execute>) => unknown) { return Promise.resolve(execute()).then(resolve); },
      };
      return query;
    },
  };
}

export function mensagem(id: string, body: string, phone = "5511999999999") {
  return {
    id, event: "whatsapp.message", processed_at: null, attempts: 0,
    payload: { entry: [{ changes: [{ value: { messages: [{ id, from: phone, type: "text", text: { body } }] } }] }] },
  };
}