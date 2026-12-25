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

// ─── Riempi fino a N ──────────────────────────────────────────────────────────

/**
 * Prodotti per riempire la newsletter: disponibili, non nascosti, con prezzo, esclusi quelli già scelti.
 * - scadenza: la prossima scadenza più vicina (solo prodotti con una scadenza futura)
 * - valore: valore fermo più alto
 * - punteggio: lo stesso della vetrina dell'app, valore fermo spinto fino a ×2 dalla scadenza vicina
 *   (finestra vetrina_finestra_scadenza_giorni, 180 di partenza). Qui contano anche i prodotti senza foto.
 */
export async function riempiProdotti(criterio: string, quanti: number, esclusi: string[]): Promise<{ prodotti: ProdottoNL[]; errore?: string }> {
  const { supabase } = await richiediAdmin();
  const n = Math.min(100, Math.max(0, Math.floor(Number(quanti) || 0)));
  if (!n) return { prodotti: [] };
  const [{ data, error }, { data: imp }] = await Promise.all([
    supabase
      .from("prodotti")
      .select(`${CAMPI}, scadenza_2`)
      .gt("disponibilita", 0)
      .gt("prezzo_soci", 0)
      .eq("nascosto", false)
      .order("valore_fermo", { ascending: false, nullsFirst: false })
      .limit(5000),
    supabase.from("impostazioni").select("valore").eq("chiave", "vetrina_finestra_scadenza_giorni").maybeSingle(),
  ]);
  if (error) return { prodotti: [], errore: messaggioDb(error) };
  const finestra = Math.max(1, Number((imp as { valore?: unknown } | null)?.valore) || 180);
  const oggi = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
  const giorni = (d: string) => Math.round((Date.parse(d) - Date.parse(oggi)) / 86400000);
  const via = new Set(esclusi.map((e) => e.replace(/^0+/, "")));
  const righe = ((data ?? []) as (ProdottoNL & { scadenza_2: string | null })[])
    .filter((p) => !via.has(p.ean.replace(/^0+/, "")))
    .map((p) => {
      const future = [p.scadenza, p.scadenza_2].filter((d): d is string => !!d && d >= oggi).sort();
      const prossima = future[0] ?? null;
      const scaduto = !prossima && !!(p.scadenza || p.scadenza_2);
      const spinta = prossima ? Math.max(0, finestra - giorni(prossima)) / finestra : 0;
      return { p, prossima, scaduto, punteggio: (p.valore_fermo ?? 0) * (1 + spinta) };
    })
    .filter((r) => !r.scaduto);
  if (criterio === "scadenza") righe.splice(0, righe.length, ...righe.filter((r) => r.prossima).sort((a, b) => a.prossima!.localeCompare(b.prossima!) || b.punteggio - a.punteggio));
  else if (criterio === "punteggio") righe.sort((a, b) => b.punteggio - a.punteggio);
  else righe.sort((a, b) => (b.p.valore_fermo ?? 0) - (a.p.valore_fermo ?? 0));
  return {
    prodotti: righe.slice(0, n).map(({ p }) => {
      const { scadenza_2: _s2, ...resto } = p;
      void _s2;
      return resto;
    }),
  };
}

// ─── Bozze delle newsletter ───────────────────────────────────────────────────

export type RiepilogoBozza = { foto: number; loghi: number | null; slide: boolean; totale: number };

export async function creaBozza(dataUscita: string): Promise<{ id?: string; errore?: string }> {
  const { supabase, email } = await richiediAdmin();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataUscita)) return { errore: "Scegli la data di uscita." };
  const { data, error } = await supabase
    .from("newsletter_bozze")
    .insert({ data_uscita: dataUscita, creata_da: email, lavoro: {} })
    .select("id")
    .single();
  if (error) return { errore: /newsletter_bozze/.test(error.message) ? "Manca la tabella delle bozze: esegui il file SQL newsletter-bozze.sql su Supabase." : messaggioDb(error) };
  return { id: data.id as string };
}

/** Salva il lavoro della newsletter (senza le foto di partenza, che restano nel browser). */
export async function salvaBozza(
  id: string,
  dati: { lavoro?: unknown; slide?: unknown; dataUscita?: string; completamento?: number; prodotti?: number; stato?: "bozza" | "pronta" },
): Promise<{ ok: boolean; errore?: string }> {
  const { supabase } = await richiediAdmin();
  const riga: Record<string, unknown> = {};
  if (dati.lavoro !== undefined) riga.lavoro = dati.lavoro;
  if (dati.slide !== undefined) riga.slide = dati.slide;
  if (dati.dataUscita && /^\d{4}-\d{2}-\d{2}$/.test(dati.dataUscita)) riga.data_uscita = dati.dataUscita;
  if (dati.completamento !== undefined) riga.completamento = Math.max(0, Math.min(100, Math.round(dati.completamento)));
  if (dati.prodotti !== undefined) riga.prodotti = Math.max(0, Math.round(dati.prodotti));
  if (dati.stato === "bozza" || dati.stato === "pronta") riga.stato = dati.stato;
  const { error } = await supabase.from("newsletter_bozze").update(riga).eq("id", id);
  return error ? { ok: false, errore: messaggioDb(error) } : { ok: true };
}

export async function eliminaBozza(id: string): Promise<{ ok: boolean; errore?: string }> {
  const { supabase } = await richiediAdmin();
  const { error } = await supabase.from("newsletter_bozze").delete().eq("id", id);
  return error ? { ok: false, errore: messaggioDb(error) } : { ok: true };
}
