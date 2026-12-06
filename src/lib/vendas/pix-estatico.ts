import qrAsset from "@/assets/oferta/pix-150-palavras-17-90.jpeg.asset.json";

/** Static Pix is not a payment confirmation source. Never release a PDF on a customer reply. */
export const PIX_ESTATICO = {
  copyPaste: "00020101021126360014br.gov.bcb.pix0114+5511945127884520400005303986540517.905802BR5921MATHEUS DE L S PESSOA6009GUARULHOS62070503***63048A3C",
  qrPath: qrAsset.url,
  confirmacaoAutomatica: false,
} as const;