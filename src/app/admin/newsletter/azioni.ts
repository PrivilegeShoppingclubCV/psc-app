"use server";

import { messaggioDb } from "@/lib/admin/form";
import { richiediAdmin } from "@/lib/admin/sessione";
import type { ProdottoNL } from "@/lib/newsletter/tipi";

const CAMPI =
  "id, ean, sku, marca, descrizione, colore, taglia, categoria, disponibilita, prezzo_listino, prezzo_soci, prezzo_promo, data_newsletter, valore_fermo, immagine_path, scadenza, arrivato_il";

export type Filtri = {
  cerca: string;
  /** disponibili | senza_foto | con_foto | tutti */
  filtro: string;
  /** AAAA-MM-GG = prodotti di quella newsletter del file importato */
  newsletter: string;
  /** valore | scadenza | pezzi | arrivi */
  ordine: string;
  limite: number;
};

export async function cercaProdottiNewsletter(f: Filtri): Promise<{ prodotti: ProdottoNL[]; totale: number; errore?: string }> {
  const { supabase } = await richiediAdmin();
  const limite = Math.min(500, Math.max(1, Math.floor(Number(f.limite) || 50)));
  let q = supabase.from("prodotti").select(CAMPI, { count: "exact" });
  const ordine =
    f.ordine === "scadenza" ? { col: "scadenza", asc: true } : f.ordine === "pezzi" ? { col: "disponibilita", asc: false } : f.ordine === "arrivi" ? { col: "arrivato_il", asc: false } : { col: "valore_fermo", asc: false };
  q = q.order(ordine.col, { ascending: ordine.asc, nullsFirst: false }).order("ean").limit(limite);
  for (const parola of String(f.cerca || "").replace(/[,()*%\\]/g, " ").split(/\s+/).filter(Boolean).slice(0, 8)) {
    q = q.or(["ean", "marca", "descrizione", "categoria", "sku"].map((c) => `${c}.ilike.%${parola}%`).join(","));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(f.newsletter)) q = q.eq("data_newsletter", f.newsletter);
  if (f.filtro !== "tutti") q = q.gt("disponibilita", 0);
  if (f.filtro === "senza_foto") q = q.is("immagine_path", null);
  if (f.filtro === "con_foto") q = q.not("immagine_path", "is", null);
  if (f.filtro !== "tutti") q = q.eq("nascosto", false);
  const { data, count, error } = await q;
  if (error) return { prodotti: [], totale: 0, errore: messaggioDb(error) };
  return { prodotti: (data ?? []) as ProdottoNL[], totale: count ?? 0 };
}

/** Prodotti dagli EAN incollati (zeri davanti ignorati), nello stesso ordine. Quelli che mancano tornano in `mancanti`. */
export async function prodottiPerEan(testo: string): Promise<{ prodotti: ProdottoNL[]; mancanti: string[]; errore?: string }> {
  const { supabase } = await richiediAdmin();
  const cercati = [...new Set(String(testo || "").split(/[\s,;]+/).map((x) => x.replace(/\D/g, "")).filter((x) => x.length >= 6 && x.length <= 14))].slice(0, 500);
  if (!cercati.length) return { prodotti: [], mancanti: [], errore: "Scrivi o incolla almeno un EAN (uno per riga)." };
  const senzaZeri = (e: string) => e.replace(/^0+/, "");
  const varianti = new Set<string>();
  for (const e of cercati) {
    const b = senzaZeri(e);
    varianti.add(e).add(b);
    for (let n = b.length + 1; n <= 14; n++) varianti.add(b.padStart(n, "0"));
  }
  const { data, error } = await supabase.from("prodotti").select(CAMPI).in("ean", [...varianti]);
  if (error) return { prodotti: [], mancanti: [], errore: messaggioDb(error) };
  const perChiave = new Map<string, ProdottoNL>();
  for (const p of (data ?? []) as ProdottoNL[]) perChiave.set(senzaZeri(p.ean), p);
  const prodotti: ProdottoNL[] = [];
  const mancanti: string[] = [];
  for (const e of cercati) {
    const p = perChiave.get(senzaZeri(e));
    if (p) prodotti.push(p);
    else mancanti.push(e);
  }
  return { prodotti, mancanti };
}

/** Date delle newsletter nel file importato, con quanti prodotti ha ciascuna. */
export async function dateNewsletter(): Promise<{ data: string; prodotti: number }[]> {
  const { supabase } = await richiediAdmin();
  const { data } = await supabase.from("prodotti").select("data_newsletter").not("data_newsletter", "is", null).limit(5000);
  const conta = new Map<string, number>();
  for (const r of (data ?? []) as { data_newsletter: string }[]) conta.set(r.data_newsletter, (conta.get(r.data_newsletter) ?? 0) + 1);
  return [...conta].sort(([a], [b]) => b.localeCompare(a)).map(([d, n]) => ({ data: d, prodotti: n }));
}

/** Tetto di spesa giornaliero per le foto (euro). */
export async function salvaTettoFoto(euro: number): Promise<{ ok: boolean; errore?: string }> {
  const { supabase } = await richiediAdmin();
  const v = Number(euro);
  if (!Number.isFinite(v) || v < 0 || v > 500) return { ok: false, errore: "Scrivi un importo tra 0 e 500 €." };
  const { data, error } = await supabase
    .from("impostazioni")
    .update({ valore: Math.round(v * 100) / 100 })
    .eq("chiave", "foto_tetto_giornaliero_eur")
    .select("chiave");
  if (error) return { ok: false, errore: messaggioDb(error) };
  if (!data?.length) return { ok: false, errore: "Impostazione non trovata: esegui prima il file SQL crea-newsletter.sql su Supabase." };
  return { ok: true };
}
