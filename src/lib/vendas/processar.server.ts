import { PRECO, PRECO_TEXTO } from "@/lib/checkout";
import videoAsset from "@/assets/oferta/previa-150-palavras.mp4.asset.json";
import ebookAsset from "@/assets/oferta/150-palavras-profundas.pdf.asset.json";
import { TEXTOS, proximoPasso, type Estado } from "./fluxo";
import { enviarDocumento, enviarImagem, enviarTexto, enviarVideo } from "./whatsapp.server";
import { PIX_ESTATICO } from "./pix-estatico";
import { pedidoParaLiberar, vendedorAutorizado } from "./confirmacao-manual";

export async function getDb() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}
type Db = Awaited<ReturnType<typeof getDb>>;

type EventRow = { id: string; event: string; payload: any; processed_at: string | null; attempts: number };

const tsFromUnix = (s?: string) => (s ? new Date(Number(s) * 1000).toISOString() : null);

function must<T extends { error: any; data?: any }>(r: T, ctx: string): T & { data: NonNullable<T["data"]> } {
  if (r.error) throw new Error(`${ctx}: ${r.error.message}`);
  return r as T & { data: NonNullable<T["data"]> };
}

export async function processarEvento(db: Db, row: EventRow, origin: string) {
  const value = row.payload?.entry?.[0]?.changes?.[0]?.value ?? {};
  if (row.event === "whatsapp.message") {
    for (const m of value.messages ?? []) await processarMensagem(db, m, origin);
  } else if (row.event === "whatsapp.status") {
    for (const s of value.statuses ?? []) {
      must(await db.from("wa_message_statuses").upsert({
        wa_message_id: s.id, status: s.status, provider_timestamp: tsFromUnix(s.timestamp),
        recipient_id: s.recipient_id ?? null, errors: s.errors ?? null,
      }, { onConflict: "wa_message_id,status", ignoreDuplicates: true }), "status insert");
      // Backfill a missing provider timestamp without replacing an established one.
      if (s.timestamp) {
        must(await db.from("wa_message_statuses").update({ provider_timestamp: tsFromUnix(s.timestamp) })
          .eq("wa_message_id", s.id).eq("status", s.status).is("provider_timestamp", null), "status backfill");
      }
      must(await db.rpc("wa_apply_statuses", { _wa_message_id: s.id }), "apply statuses");
    }
  }
  // Other event types are stored in the inbox and acknowledged.
}

async function processarMensagem(db: Db, m: any, origin: string) {
  const phone: string = m.from;
  const texto: string | undefined = m.text?.body ?? m.image?.caption ?? m.video?.caption ?? m.document?.caption;

  must(await db.from("wa_inbound_messages").upsert({
    wa_message_id: m.id, phone, message_type: m.type, body: texto ?? null,
    media_id: m.image?.id ?? m.document?.id ?? m.audio?.id ?? m.video?.id ?? m.sticker?.id ?? null,
    provider_timestamp: tsFromUnix(m.timestamp),
  }, { onConflict: "wa_message_id", ignoreDuplicates: true }), "inbound insert");

  const { data: inbound } = must(await db.from("wa_inbound_messages").select("reply_status").eq("wa_message_id", m.id).single(), "inbound read");
  if (inbound.reply_status === "done" || inbound.reply_status === "unresolved") return;
  if (vendedorAutorizado(phone, process.env["WHATSAPP_SELLER_PHONE"])) {
    await processarVendedor(db, phone, texto, m.id, origin);
    must(await db.from("wa_inbound_messages").update({ reply_status: "done" }).eq("wa_message_id", m.id), "seller reply done");
    return;
  }
  if (inbound.reply_status === "sending") {
    // A previous attempt may have sent part of the reply; do not blindly resend.
    try {
      if (await retomarPix(db, phone, origin, m.id)) {
        must(await db.from("wa_inbound_messages").update({ reply_status: "done" }).eq("wa_message_id", m.id), "reply done");
        return;
      }
    } catch (e) {
      console.error("retomarPix failed", e);
    }
    must(await db.from("wa_inbound_messages").update({ reply_status: "unresolved" }).eq("wa_message_id", m.id), "mark unresolved");
    return;
  }
  must(await db.from("wa_inbound_messages").update({ reply_status: "sending" }).eq("wa_message_id", m.id), "claim reply");

  try {
    must(await db.from("wa_conversations").upsert({ phone }, { onConflict: "phone", ignoreDuplicates: true }), "conv upsert");
    const { data: conv } = must(await db.from("wa_conversations").select("*").eq("phone", phone).single(), "conv read");

    const r = proximoPasso(conv.state as Estado);
    must(await db.from("wa_conversations").update({ state: r.estado, updated_at: new Date().toISOString() }).eq("phone", phone), "conv update");

    for (const a of r.acoes) {
      if (a.tipo === "texto") await enviarTexto(db, phone, a.texto, m.id);
      else if (a.tipo === "video") await enviarVideo(db, phone, `${origin}${videoAsset.url}`, a.legenda, m.id);
      else if (a.tipo === "gerar_pix") await gerarPix(db, phone, origin, m.id);
      else if (a.tipo === "conferir_pix") await conferirPix(db, phone, conv.current_order_id, origin, m.id);
    }
    must(await db.from("wa_inbound_messages").update({ reply_status: "done", reply_error: null }).eq("wa_message_id", m.id), "reply done");
  } catch (e) {
    await db.from("wa_inbound_messages").update({ reply_status: "failed", reply_error: String(e).slice(0, 2000) }).eq("wa_message_id", m.id);
    throw e;
  }
}

/** Only called for a configured sender from the signature-verified webhook. */
async function processarVendedor(db: Db, phone: string, texto: string | undefined, messageId: string, origin: string) {
  if (texto?.trim().toLowerCase() === "pedidos") {
    const { data: pedidos } = must(await db.from("pix_orders")
      .select("id,phone,amount,status,error").in("status", ["pending", "paid"])
      .eq("copy_paste", PIX_ESTATICO.copyPaste).is("link_sent_at", null)
      .order("created_at", { ascending: false }).limit(10), "seller orders");
    const lista = pedidos.map((pedido) =>
      `Pedido: ${pedido.id}\nCliente: +${pedido.phone}\nValor: R$ ${Number(pedido.amount).toFixed(2).replace(".", ",")}\n${pedido.status === "paid" ? "Recebimento confirmado; entrega pendente." : "Aguardando sua conferência no banco."}${pedido.error ? `\nAtenção: ${pedido.error}` : ""}\nPara liberar: liberar ${pedido.id}`
    ).join("\n\n");
    await enviarTexto(db, phone, lista || "Não há pedidos pendentes de confirmação ou entrega.", messageId);
    return;
  }
  const orderId = pedidoParaLiberar(texto);
  if (!orderId) {
    await enviarTexto(db, phone, `Olá! Envie pedidos para consultar os 10 pedidos mais recentes ainda não entregues. Após conferir no banco o recebimento de ${PRECO_TEXTO} e identificar o cliente, envie liberar seguido do código do pedido. Nunca libere apenas com base no comprovante enviado pelo cliente.`, messageId);
    return;
  }
  const { data: order, error } = await db.from("pix_orders").select("*").eq("id", orderId).maybeSingle();
  if (error) throw new Error("seller order lookup failed");
  if (!order || order.copy_paste !== PIX_ESTATICO.copyPaste || Number(order.amount) !== PRECO || !["pending", "paid"].includes(order.status)) {
    await enviarTexto(db, phone, "Pedido não encontrado ou não disponível para confirmação manual. Envie pedidos para consultar.", messageId);
    return;
  }
  if (order.link_sent_at) {
    await enviarTexto(db, phone, "O PDF e o agradecimento deste pedido já foram enviados. Nenhum novo envio foi feito.", messageId);
    return;
  }
  const now = new Date().toISOString();
  must(await db.from("pix_orders").update({
    status: "paid", paid_at: now, updated_at: now,
    manual_confirmed_by: phone, manual_confirmation_message_id: messageId, manual_confirmed_at: now,
  }).eq("id", orderId).eq("status", "pending"), "manual payment confirmation");
  const entregue = await confirmarPago(db, orderId, order.e2e, origin);
  await enviarTexto(db, phone, entregue
    ? "Recebimento confirmado por você. O PDF e o agradecimento foram enviados ao cliente. Que Jesus abençoe!"
    : "Existe um envio reservado para este pedido; nenhum PDF adicional foi enviado. Consulte pedidos e confira a conversa do cliente antes de reenviar manualmente.", messageId);
}

// Copy-paste goes first: it is the essential part and must arrive even if the
// request is cut short while the slower QR image is being sent.
async function enviarCodigoPix(db: Db, phone: string, orderId: string, copyPaste: string, origin: string, replyTo: string) {
  // Atomic claim: only one attempt (original or webhook retry) may send the code.
  // A stale claim (>5 min, sender died) may be retaken by recovery.
  const limite = new Date(Date.now() - 5 * 60_000).toISOString();
  const { data: claim } = must(await db.from("pix_orders").update({ code_claimed_at: new Date().toISOString() })
    .eq("id", orderId).or(`code_claimed_at.is.null,code_claimed_at.lt.${limite}`).select("id"), "code claim");
  if (!claim?.length) return;
  await enviarTexto(db, phone, TEXTOS.pixIntro, replyTo);
  await enviarTexto(db, phone, copyPaste, replyTo);
  await enviarTexto(db, phone, TEXTOS.pixAviso, replyTo);
  try {
    await enviarImagem(db, phone, `${origin}${PIX_ESTATICO.qrPath}`, TEXTOS.qrLegenda, replyTo);
  } catch (e) {
    console.error("QR image send failed; copy-paste already sent", e);
  }
}

// A retry found a reply cut short mid-send. If a Pix already exists, resume its code.
async function retomarPix(db: Db, phone: string, origin: string, replyTo: string) {
  const { data: conv } = await db.from("wa_conversations").select("state,current_order_id").eq("phone", phone).single();
  if (conv?.state !== "aguardando_pix" || !conv.current_order_id) return false;
  const { data: order } = await db.from("pix_orders").select("id,status,copy_paste").eq("id", conv.current_order_id).single();
  if (!order || order.status !== "pending" || order.copy_paste !== PIX_ESTATICO.copyPaste) return false;
  await enviarCodigoPix(db, phone, order.id, order.copy_paste, origin, replyTo);
  return true;
}

async function gerarPix(db: Db, phone: string, origin: string, replyTo: string) {
  const { data: order } = must(await db.from("pix_orders").insert({
    phone, amount: PRECO,
  }).select("id").single(), "order insert");

  try {
    must(await db.from("pix_orders").update({
      status: "pending", xpag_transaction_id: null, copy_paste: PIX_ESTATICO.copyPaste,
      qr_img: `${origin}${PIX_ESTATICO.qrPath}`, updated_at: new Date().toISOString(),
    }).eq("id", order.id), "order update");
    must(await db.from("wa_conversations").update({ current_order_id: order.id }).eq("phone", phone), "conv order");

    await enviarCodigoPix(db, phone, order.id, PIX_ESTATICO.copyPaste, origin, replyTo);
  } catch (e) {
    const { data: atual } = await db.from("pix_orders").select("copy_paste").eq("id", order.id).single();
    if (atual?.copy_paste) {
      // Static Pix was stored; only the WhatsApp send failed. Keep the order pending.
      await db.from("wa_conversations").update({ state: "aguardando_pix" }).eq("phone", phone);
      throw e;
    }
    await db.from("pix_orders").update({ status: "error", error: String(e).slice(0, 2000) }).eq("id", order.id);
    await db.from("wa_conversations").update({ state: "aguardando_resposta" }).eq("phone", phone);
    await enviarTexto(db, phone, TEXTOS.erroPix, replyTo);
  }
}

async function conferirPix(db: Db, phone: string, orderId: string | null, origin: string, replyTo: string) {
  if (!orderId) {
    await enviarTexto(db, phone, TEXTOS.semPix, replyTo);
    await gerarPix(db, phone, origin, replyTo);
    return;
  }
  const { data: order } = must(await db.from("pix_orders").select("*").eq("id", orderId).single(), "order read");
  if (order.status === "paid") {
    await confirmarPago(db, order.id, order.e2e, origin);
    return;
  }
  if (order.copy_paste !== PIX_ESTATICO.copyPaste) {
    await gerarPix(db, phone, origin, replyTo);
    return;
  }
  await enviarTexto(db, phone, TEXTOS.aguardando, replyTo);
}

export function pagamentoValido(c: { status: string; amount: number; type?: string }, esperado: number) {
  return (c.status === "confirmed" || c.status === "completed") && c.amount + 0.001 >= esperado && (!c.type || c.type === "cashin");
}

/** Marks the order as paid once and sends the PDF and thank-you message once. */
export async function confirmarPago(db: Db, orderId: string, e2e: string | null, origin: string) {
  const { data: antes } = must(await db.from("pix_orders").select("*").eq("id", orderId).single(), "order before delivery");
  // Neither a customer message nor the unsigned legacy Pix callback can approve static Pix.
  if (antes.copy_paste === PIX_ESTATICO.copyPaste && (!antes.manual_confirmed_by || !antes.manual_confirmed_at || antes.status !== "paid")) {
    throw new Error("Static Pix requires trusted seller confirmation");
  }
  must(await db.from("pix_orders").update({
    status: "paid", e2e, paid_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", orderId).neq("status", "paid"), "order paid");
  const { data: order } = must(await db.from("pix_orders").select("*").eq("id", orderId).single(), "order read");
  if (order.link_sent_at) return true;
  const { data: claim } = must(await db.from("pix_orders").update({ delivery_claimed_at: new Date().toISOString() })
    .eq("id", orderId).is("link_sent_at", null)
    .is("delivery_claimed_at", null).select("id"), "delivery claim");
  if (!claim.length) return false;
  try {
    if (!order.ebook_sent_at) {
      await enviarDocumento(db, order.phone, `${origin}${ebookAsset.url}`, "150 Palavras Profundas.pdf", TEXTOS.ebookLegenda);
      must(await db.from("pix_orders").update({ ebook_sent_at: new Date().toISOString() }).eq("id", orderId), "pdf sent");
    }
    await enviarTexto(db, order.phone, TEXTOS.agradecimento);
    must(await db.from("pix_orders").update({ link_sent_at: new Date().toISOString() }).eq("id", orderId), "ebook sent");
    must(await db.from("wa_conversations").update({ state: "pago" }).eq("phone", order.phone), "conv paid");
    return true;
  } catch (error) {
    // Retry only an explicit provider rejection. A timeout/unknown outcome must
    // keep the reservation for operator review, not risk sending another PDF.
    const conhecido = /WhatsApp send failed \[\d{3}\]/.test(String(error));
    must(await db.from("pix_orders").update({
      error: conhecido ? "Envio recusado pelo WhatsApp; pode tentar novamente." : "Resultado do envio incerto; confira a conversa antes de reenviar manualmente.",
      ...(conhecido ? { delivery_claimed_at: null } : {}),
    }).eq("id", orderId), "delivery failure recorded");
    throw error;
  }
}

/** Bounded recovery of unfinished webhook rows, fair by next_attempt_at. */
export async function recuperarPendentes(db: Db, origin: string, excluirId?: string) {
  const agora = new Date();
  const { data: rows } = await db.from("whatsapp_webhook_events").select("id,event,payload,processed_at,attempts")
    .is("processed_at", null).lte("next_attempt_at", agora.toISOString())
    .lt("received_at", new Date(agora.getTime() - 30_000).toISOString())
    .order("next_attempt_at", { ascending: true }).limit(3);
  for (const row of rows ?? []) {
    if (row.id === excluirId) continue;
    await executar(db, row as EventRow, origin).catch(() => {});
  }
}

export async function executar(db: Db, row: EventRow, origin: string) {
  const tentativas = row.attempts + 1;
  // Lease the row so concurrent calls do not pick it up at the same time.
  must(await db.from("whatsapp_webhook_events").update({
    attempts: tentativas, next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** tentativas) * 60_000).toISOString(),
  }).eq("id", row.id), "lease");
  try {
    await processarEvento(db, row, origin);
    must(await db.from("whatsapp_webhook_events").update({ processed_at: new Date().toISOString(), processing_error: null }).eq("id", row.id), "processed");
  } catch (e) {
    console.error("whatsapp event failed", row.id, e);
    await db.from("whatsapp_webhook_events").update({ processing_error: String(e).slice(0, 2000) }).eq("id", row.id);
    throw e;
  }
}
