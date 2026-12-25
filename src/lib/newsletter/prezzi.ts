// Prezzi con cui un prodotto esce in newsletter: stessi calcoli di «Esporta per newsletter» (Admin → Prodotti).
import type { ProdottoNL } from "./tipi";

const numero = (v: number | null | undefined) =>
  v === null || v === undefined ? "" : v.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Il promo, se c'è ed è più basso del prezzo tesserati. */
export function prezzoNewsletter(p: ProdottoNL): number | null {
  const promo = p.prezzo_promo ?? null;
  return promo !== null && (p.prezzo_soci === null || promo < p.prezzo_soci) ? promo : p.prezzo_soci;
}

export function prezziSlide(p: ProdottoNL) {
  const prezzo = prezzoNewsletter(p);
  const listino = p.prezzo_listino ?? prezzo;
  const sconto = listino && prezzo !== null && listino > prezzo ? `${numero((1 - prezzo / listino) * 100)}%` : "0%";
  return { listino: `€ ${numero(listino)}`, tesserati: `€ ${numero(prezzo)}`, sconto, prezzo, listinoNum: listino };
}

export const euro = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `€ ${numero(v)}`);
