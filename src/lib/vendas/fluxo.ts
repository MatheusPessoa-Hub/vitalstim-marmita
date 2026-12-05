/** Conversa de venda do e-book, sem I/O e sem botões interativos. */
import { PRECO_TEXTO } from "@/lib/checkout";

/** Os estados antigos continuam aceitos para conversas que já existiam. */
export type Estado = "menu" | "aguardando_resposta" | "aguardando_pix" | "pago" | "pedir_nome" | "pedir_cpf";

export type Acao =
  | { tipo: "texto"; texto: string }
  | { tipo: "video"; legenda: string }
  | { tipo: "gerar_pix" }
  | { tipo: "conferir_pix" };

export type Resultado = { estado: Estado; acoes: Acao[] };

export const TEXTOS = {
  saudacao:
    "Olá! A paz de Jesus. Seja muito bem-vindo(a)! 🙏\n\nQue alegria receber sua mensagem. Espero que você e sua família estejam bem. É um prazer falar com você.",
  videoLegenda:
    "Quero apresentar com carinho o e-book *150 Palavras Profundas*. 📖\n\nSão 150 reflexões bíblicas com versículos, mensagens de fé, esperança e pequenas orações. Você pode ler uma palavra por dia ou seguir no seu próprio ritmo, anotando no diário o que Deus falar ao seu coração.\n\nO e-book tem 191 páginas e chega em PDF para ler no celular, tablet ou computador.",
  pergunta:
    `Você gostaria de prosseguir com a compra do e-book por *${PRECO_TEXTO}*?\n\nQuando você responder esta mensagem, eu já envio o QR Code e o código Pix copia e cola. Não precisa informar nome nem CPF. Fico à disposição. 🙏`,
  pixIntro:
    `Obrigado pela confiança! O valor do e-book *150 Palavras Profundas* é *${PRECO_TEXTO}*.\n\nCopie o código que enviarei na próxima mensagem e cole no aplicativo do seu banco. Como este Pix não tem valor preenchido, informe *${PRECO_TEXTO}* e confira o destinatário *MATHEUS DE L S PESSOA* antes de confirmar.`,
  pixAviso:
    "Também enviarei o QR Code logo em seguida. Após pagar, por gentileza, envie o comprovante aqui na conversa para conferência. A entrega do PDF depende da confirmação do recebimento. Se precisar de ajuda, estou à disposição. 🙏",
  qrLegenda: "📲 Você também pode escanear este QR Code no aplicativo do seu banco.",
  aguardando:
    "Obrigado pela sua mensagem! Se já fez o Pix, envie o comprovante aqui, por gentileza. O recebimento precisa ser conferido antes da entrega do e-book; neste momento, não há confirmação automática pelo banco. Agradeço pela compreensão. 🙏",
  semPix: "Vou preparar um novo Pix para você. Só um momento, por favor.",
  pixVencido: "O Pix anterior venceu, mas não há problema. Vou gerar um novo para você agora.",
  erroPix:
    "Desculpe, tive uma dificuldade para gerar seu Pix neste momento. Por favor, responda esta mensagem em alguns minutos e eu tentarei novamente.",
  ebookLegenda:
    "Aqui está o seu e-book *150 Palavras Profundas* em PDF. Você pode abrir, salvar e ler quando quiser. 📖",
  agradecimento:
    "Muito obrigado pela sua compra e pela sua confiança! Desejo uma boa leitura; que cada palavra fortaleça sua fé e aproxime você de Deus.\n\nQue Jesus abençoe grandemente você e sua família. 🙏✨",
  ebookJaEnviado:
    "Seu e-book *150 Palavras Profundas* já foi enviado aqui nesta conversa. Se não conseguir localizar ou abrir o PDF, me avise que eu ajudo você. Boa leitura! 📖",
};

/**
 * Cada mensagem recebida avança uma etapa. Na etapa de confirmação, qualquer
 * resposta gera o Pix — inclusive "não", mídia ou uma mensagem sem texto.
 */
export function proximoPasso(estado: Estado): Resultado {
  if (estado === "pago") {
    return { estado, acoes: [{ tipo: "texto", texto: TEXTOS.ebookJaEnviado }] };
  }
  if (estado === "aguardando_pix") {
    return { estado, acoes: [{ tipo: "conferir_pix" }] };
  }
  if (estado === "aguardando_resposta") {
    return { estado: "aguardando_pix", acoes: [{ tipo: "gerar_pix" }] };
  }

  return {
    estado: "aguardando_resposta",
    acoes: [
      { tipo: "texto", texto: TEXTOS.saudacao },
      { tipo: "video", legenda: TEXTOS.videoLegenda },
      { tipo: "texto", texto: TEXTOS.pergunta },
    ],
  };
}
