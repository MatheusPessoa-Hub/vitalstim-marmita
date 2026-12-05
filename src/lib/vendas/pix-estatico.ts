import qrAsset from "@/assets/oferta/pix-150-palavras.jpeg.asset.json";

/** Static Pix is not a payment confirmation source. Never release a PDF on a customer reply. */
export const PIX_ESTATICO = {
  copyPaste: "00020101021126360014br.gov.bcb.pix0114+55119451278845204000053039865802BR5921MATHEUS DE L S PESSOA6009GUARULHOS62070503***6304383E",
  qrPath: qrAsset.url,
  confirmacaoAutomatica: false,
} as const;