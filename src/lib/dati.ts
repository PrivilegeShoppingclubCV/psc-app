// Letture dal database per le pagine (Server Components).
// Finché Supabase non è configurato restituiscono i dati finti di mock-data.ts,
// così le anteprime senza chiavi continuano a funzionare.

import { haSconto } from "./format";
import { euroPerPunto, negoziAttivi, premiAttivi, puntiDaReadypro } from "./pubblico";
import { cache } from "react";
import * as mock from "./mock-data";
import { createClient } from "./supabase/server";
import { tesseraDaMostrare, type Buono, type MovimentoPunti, type Negozio, type Offerta, type Premio, type Recapiti, type RigaScontrino, type Scontrino, type Socio, type TesseraSocio } from "./tipi";

export interface Sessione {
  /** false = Supabase non configurato, l'app usa i dati finti. */
  configurato: boolean;
  /** null = non ha fatto l'accesso. */
  email: string | null;
  /** null = account senza tessera collegata (o tessera non attiva). */
  socio: (Socio & { id: string }) | null;
}

// Una sola istanza del client e una sola lettura della sessione per richiesta.
export const getSupabase = cache(createClient);

const DESCRIZIONI: Record<string, string> = {
  saldo_iniziale: "Saldo importato dal gestionale",
  acquisto: "Acquisto",
  riscatto: "Premio riscattato",
  bonus: "Bonus",
  invito: "Invito di un amico",
  rettifica: "Rettifica",
  storno: "Storno",
  scadenza: "Punti scaduti",
};

/** 18 anni compiuti (o data di nascita non indicata: soci importati). */
function maggiorenne(nascita: string | null) {
  if (!nascita) return true;
  const n = new Date(nascita);
  const oggi = new Date();
  const eta = oggi.getFullYear() - n.getFullYear() - (oggi < new Date(oggi.getFullYear(), n.getMonth(), n.getDate()) ? 1 : 0);
  return eta >= 18;
}

// I soci importati dal negozio hanno i punti già accesi: a loro non si chiede nulla.
function attesaGenitore(s: { stato: string; data_nascita: string | null; punti_attivi: boolean; autorizzazioni_genitore: { approvato_il: string | null }[] | null }): Socio["attesaGenitore"] {
  if (s.stato === "in_attesa") return "iscrizione";
  if (maggiorenne(s.data_nascita) || s.punti_attivi) return null;
  const approvato = (s.autorizzazioni_genitore ?? []).some((a) => a.approvato_il);
  return approvato ? null : "punti_offerte";
}

/**
 * Se chi è entrato fa parte dello staff: serve solo a mostrare nell'app il tasto
 * per il pannello admin o per la cassa. I permessi veri restano quelli di /admin,
 * /cassa e delle regole del database: il tasto da solo non apre nulla.
 */
export const getRuoloStaff = cache(async (): Promise<"admin" | "operatore" | null> => {
  const supabase = await getSupabase();
  if (!supabase) return null;
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims.sub;
  if (!userId) return null;
  const { data } = await supabase.from("staff").select("ruolo").eq("user_id", userId).maybeSingle();
  if (data?.ruolo === "admin") return "admin";
  if (data?.ruolo === "operatore") return "operatore";
  return null;
});

export const getSessione = cache(async (): Promise<Sessione> => {
  const supabase = await getSupabase();
  if (!supabase) return { configurato: false, email: mock.socio.email, socio: { ...mock.socio, id: "mock" } };

  // getClaims verifica il token sul server dell'app con le chiavi pubbliche di
  // Supabase (in cache), senza chiamare ogni volta il servizio Auth come getUser.
  const { data: claims } = await supabase.auth.getClaims();
  const user = claims?.claims.sub ? { id: claims.claims.sub, email: claims.claims.email as string | undefined } : null;
  if (!user) return { configurato: true, email: null, socio: null };

  const { data, error } = await supabase
    .from("soci")
    .select("id, nome, cognome, email, iscritto_il, codice_invito, stato, data_nascita, punti_attivi, da_unire_con, livelli(nome), tessere(codice, tipo, stato_cassa), autorizzazioni_genitore(approvato_il)")
    .eq("user_id", user.id)
    .in("stato", ["attivo", "in_attesa"])
    .eq("tessere.stato", "attiva")
    .maybeSingle();
  if (error) throw error;

  const tessere: TesseraSocio[] = (data?.tessere ?? []).map((t) => ({
    codice: t.codice,
    tipo: t.tipo === "digitale" ? "digitale" : "fisica",
    inAttivazione: t.stato_cassa === "in_attivazione",
  }));
  const daMostrare = tesseraDaMostrare(tessere);

  return {
    configurato: true,
    email: user.email ?? null,
    socio: data && {
      id: data.id,
      numeroTessera: daMostrare?.codice ?? null,
      nome: data.nome ?? "",
      cognome: data.cognome ?? "",
      email: data.email ?? user.email ?? "",
      iscrittoDal: data.iscritto_il,
      codiceInvito: data.codice_invito,
      inAttivazione: daMostrare?.inAttivazione ?? false,
      tessere,
      livello: (data.livelli as unknown as { nome: string } | null)?.nome ?? "Classic",
      attesaGenitore: attesaGenitore(data),
      puntiAttivi: data.punti_attivi || maggiorenne(data.data_nascita),
      daUnire: data.da_unire_con !== null,
    },
  };
});

// Le query filtrano sempre per socio_id: lo staff, per le regole di accesso,
// vedrebbe anche i movimenti degli altri soci.

export async function getSaldo(socioId: string): Promise<number> {
  const supabase = await getSupabase();
  if (!supabase) return mock.saldoPunti;
  const { data, error } = await supabase.from("saldi_punti").select("saldo").eq("socio_id", socioId).maybeSingle();
  if (error) throw error;
  return data?.saldo ?? 0;
}

/** Euro di spesa per 1 punto (impostazioni.euro_per_punto, letta con una funzione: la tabella è solo per lo staff). */
export async function getEuroPerPunto(): Promise<number> {
  if (!(await getSupabase())) return 5;
  // Se la migrazione non è ancora applicata la funzione manca: si mostra la regola di default invece di un errore.
  return (await euroPerPunto()) ?? 5;
}

/** Punti gestiti da ReadyPro: saldo dalle casse, premi solo in cassa, niente movimenti in app. */
export async function getPuntiDaReadypro(): Promise<boolean> {
  if (!(await getSupabase())) return false;
  return puntiDaReadypro();
}

export async function getMovimenti(socioId: string): Promise<MovimentoPunti[]> {
  const supabase = await getSupabase();
  if (!supabase) return mock.movimenti;
  const { data, error } = await supabase
    .from("movimenti_punti")
    .select("id, data_movimento, tipo, descrizione, punti, negozi(nome)")
    .eq("socio_id", socioId)
    .order("data_movimento", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data.map((m) => ({
    id: m.id,
    data: m.data_movimento,
    descrizione: m.descrizione ?? DESCRIZIONI[m.tipo] ?? m.tipo,
    negozio: (m.negozi as unknown as { nome: string } | null)?.nome,
    punti: m.punti,
  }));
}

/** Scontrini degli ultimi 30 giorni (i più vecchi il database li cancella ogni notte). */
/** Quanti scontrini si caricano alla volta nella pagina del socio. */
export const SCONTRINI_PER_VOLTA = 10;

/**
 * Scontrini del socio degli ultimi 30 giorni, i più recenti prima, a gruppi di
 * SCONTRINI_PER_VOLTA. "dopo" è l'ultimo già mostrato: si leggono solo i successivi.
 */
export async function getScontrini(socioId: string, dopo?: { data: string; id: string }): Promise<{ scontrini: Scontrino[]; altri: boolean }> {
  const supabase = await getSupabase();
  if (!supabase) {
    const da = dopo ? mock.scontrini.findIndex((s) => s.id === dopo.id) + 1 : 0;
    return { scontrini: mock.scontrini.slice(da, da + SCONTRINI_PER_VOLTA), altri: mock.scontrini.length > da + SCONTRINI_PER_VOLTA };
  }
  const dal = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
  let query = supabase
    .from("scontrini")
    .select(COLONNE_SCONTRINO)
    .eq("socio_id", socioId)
    .gte("data_scontrino", dal)
    .order("data_scontrino", { ascending: false })
    .order("id", { ascending: false })
    .limit(SCONTRINI_PER_VOLTA + 1);
  if (dopo) {
    const d = new Date(dopo.data).toISOString();
    if (!/^[0-9a-f-]{36}$/i.test(dopo.id)) return { scontrini: [], altri: false };
    query = query.or(`data_scontrino.lt.${d},and(data_scontrino.eq.${d},id.lt.${dopo.id})`);
  }
  const { data, error } = await query;
  if (error) throw error;
  return { scontrini: await conRighe(supabase, data.slice(0, SCONTRINI_PER_VOLTA)), altri: data.length > SCONTRINI_PER_VOLTA };
}

type RigaDb = { id: string; numero_documento: string; data_scontrino: string; totale: number | string; punti: number; righe: unknown; cassa: string | null; negozi: unknown };

/** Colonne di scontrini che servono a conRighe. */
export const COLONNE_SCONTRINO = "id, numero_documento, data_scontrino, totale, punti, righe, cassa, negozi(nome)";

/** Scontrini letti dal database con i prodotti del CSV righe di ReadyPro, agganciati per numero di documento. */
export async function conRighe(supabase: NonNullable<Awaited<ReturnType<typeof getSupabase>>>, data: RigaDb[]): Promise<Scontrino[]> {
  const numeri = data.map((s) => numeroDocumento(s.numero_documento));
  const perNumero = new Map<string, RigaScontrino[]>();
  if (numeri.length) {
    const { data: righe } = await supabase
      .from("scontrini_righe")
      .select("numero_documento, descrizione, quantita, importo, ordine")
      .in("numero_documento", numeri)
      .order("ordine");
    for (const r of righe ?? []) {
      const lista = perNumero.get(r.numero_documento) ?? [];
      lista.push({ descrizione: r.descrizione, quantita: r.quantita == null ? undefined : Number(r.quantita), importo: Number(r.importo ?? 0) });
      perNumero.set(r.numero_documento, lista);
    }
  }

  return data.map((s) => ({
    id: s.id,
    numero: s.numero_documento,
    data: s.data_scontrino,
    totale: Number(s.totale),
    negozio: (s.negozi as { nome: string } | null)?.nome ?? s.cassa ?? undefined,
    punti: s.punti,
    righe: perNumero.get(numeroDocumento(s.numero_documento)) ?? (Array.isArray(s.righe) ? (s.righe as RigaScontrino[]) : []),
  }));
}

/** Come interno.numero_documento: "000123" o "123/A" → "123". */
function numeroDocumento(n: string): string {
  const cifre = /^\s*(\d+)/.exec(n)?.[1]?.replace(/^0+/, "");
  return cifre || n.trim();
}

const CAMPI_BUONO = "id, codice, nome_premio, punti, stato, creato_il, scade_il, usato_il";
type RigaBuono = { id: string; codice: string; nome_premio: string; punti: number; stato: Buono["stato"]; creato_il: string; scade_il: string; usato_il: string | null };
const buono = (b: RigaBuono): Buono => ({
  id: b.id, codice: b.codice, premio: b.nome_premio, punti: b.punti, stato: b.stato,
  creatoIl: b.creato_il, scadeIl: b.scade_il, usatoIl: b.usato_il,
});

/** Buoni ancora da usare (quelli scaduti prima restituiscono i punti). */
export async function getBuoniAttivi(socioId: string): Promise<Buono[]> {
  const supabase = await getSupabase();
  if (!supabase) return mock.buoni;
  const leggi = () => supabase
    .from("buoni")
    .select(CAMPI_BUONO)
    .eq("socio_id", socioId)
    .eq("stato", "attivo")
    .order("creato_il", { ascending: false });
  // Senza la migrazione dei buoni la tabella manca: la pagina Punti resta com'era.
  let { data, error } = await leggi();
  if (error) return [];
  // Un buono scaduto restituisce i punti: si chiama la funzione solo se ce n'è uno.
  if ((data as RigaBuono[]).some((b) => new Date(b.scade_il) < new Date())) {
    await supabase.rpc("scadi_miei_buoni");
    ({ data, error } = await leggi());
    if (error) return [];
  }
  return (data as RigaBuono[]).map(buono);
}

export async function getBuono(socioId: string, id: string): Promise<Buono | null> {
  const supabase = await getSupabase();
  if (!supabase) return mock.buoni.find((b) => b.id === id) ?? null;
  const { data } = await supabase.from("buoni").select(CAMPI_BUONO).eq("socio_id", socioId).eq("id", id).maybeSingle();
  return data ? buono(data as RigaBuono) : null;
}

export async function getRecapiti(socioId: string): Promise<Recapiti> {
  const supabase = await getSupabase();
  if (!supabase) return mock.recapiti;
  const { data, error } = await supabase
    .from("soci")
    .select("telefono, data_nascita, indirizzo, cap, citta, negozio_preferito_id")
    .eq("id", socioId)
    .single();
  if (error) throw error;
  return {
    telefono: data.telefono ?? "",
    nascita: data.data_nascita ?? "",
    indirizzo: data.indirizzo ?? "",
    cap: data.cap ?? "",
    citta: data.citta ?? "",
    negozioPreferitoId: data.negozio_preferito_id,
  };
}

export async function getPremi(): Promise<Premio[]> {
  if (!(await getSupabase())) return mock.premi;
  return (await premiAttivi()).map((p) => ({ id: p.id, nome: p.nome, soglia: p.soglia_punti }));
}

export async function getNegozi(): Promise<Negozio[]> {
  if (!(await getSupabase())) return mock.negozi;
  return (await negoziAttivi()).map((n) => ({
    id: n.id,
    nome: n.nome,
    indirizzo: [n.indirizzo, [n.cap, n.citta].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    orari: n.orari_testo ?? "",
  }));
}

export async function getOfferte(): Promise<Offerta[]> {
  const supabase = await getSupabase();
  if (!supabase) return mock.offerte;
  const adesso = new Date().toISOString();
  // Le regole di accesso nascondono già le bozze ai soci; i filtri servono
  // perché admin e operatori, che vedono tutto, nell'app vedano solo le offerte in corso.
  const { data, error } = await supabase
    .from("offerte")
    .select("id, titolo, marca, descrizione, prezzo_soci, prezzo_listino, etichetta, valida_al, solo_tesserati, immagine_path, punti_extra, nota_extra")
    .eq("pubblicata", true)
    .lte("valida_dal", adesso)
    .or(`valida_al.is.null,valida_al.gt.${adesso}`)
    .order("in_evidenza", { ascending: false })
    .order("ordine")
    .order("valida_al", { nullsFirst: false });
  if (error) throw error;
  return data.map((o) => ({
    id: o.id,
    tipo: "staff" as const,
    marca: o.marca ?? "",
    nome: o.titolo,
    prezzoSoci: o.prezzo_soci,
    prezzoListino: o.prezzo_listino,
    etichetta: o.etichetta ?? undefined,
    scadenza: o.valida_al,
    soloTesserati: o.solo_tesserati,
    // Di solito un file del bucket offerte; per le offerte nate da un prodotto, l'indirizzo della sua foto.
    immagineUrl: !o.immagine_path
      ? undefined
      : /^https?:\/\//i.test(o.immagine_path)
        ? o.immagine_path
        : supabase.storage.from("offerte").getPublicUrl(o.immagine_path).data.publicUrl,
    descrizione: o.descrizione ?? undefined,
    puntiExtra: o.punti_extra ?? undefined,
    notaExtra: o.nota_extra ?? undefined,
  }));
}

interface ProdottoDb {
  id: string;
  marca: string | null;
  descrizione: string;
  colore: string | null;
  taglia: string | null;
  prezzo_listino: number | null;
  prezzo_soci: number;
  immagine_path: string;
  /** Promo valido oggi (dal giorno della newsletter), già filtrato dal database. */
  prezzo_promo?: number | null;
  /** Ultimo giorno del promo, se nel pannello è stata messa una fine. */
  promo_fino_al?: string | null;
}

function daProdotto(supabase: NonNullable<Awaited<ReturnType<typeof getSupabase>>>, p: ProdottoDb): Offerta {
  // Con il promo attivo il prezzo tesserati è il promo, e quello normale si mostra barrato.
  const promo = p.prezzo_promo !== null && p.prezzo_promo !== undefined && p.prezzo_promo < p.prezzo_soci ? Number(p.prezzo_promo) : null;
  const soci = promo ?? p.prezzo_soci;
  return {
    id: p.id,
    tipo: "prodotto",
    marca: p.marca ?? "",
    nome: p.descrizione,
    dettaglio: [p.colore, p.taglia].filter(Boolean).join(" · ") || undefined,
    prezzoSoci: soci,
    prezzoListino: haSconto(p.prezzo_listino, soci) ? p.prezzo_listino : null,
    prezzoPrima: promo !== null ? p.prezzo_soci : undefined,
    // «Fino al» sulla card: l'ultimo giorno del promo, a fine giornata.
    scadenza: promo !== null && p.promo_fino_al ? `${p.promo_fino_al}T23:59:59` : null,
    // I prodotti li vedono solo i soci: il bollino su ogni card sarebbe ripetitivo.
    soloTesserati: false,
    // Foto dal sito (URL completo) o dal bucket "prodotti".
    immagineUrl: /^https?:\/\//i.test(p.immagine_path)
      ? p.immagine_path
      : supabase.storage.from("prodotti").getPublicUrl(p.immagine_path).data.publicUrl,
  };
}

/**
 * Extra della scheda (punti in più, altra offerta) dei prodotti mostrati.
 * Non sono nella vista prodotti_in_offerta: si leggono dalla tabella, solo per
 * i prodotti che ne hanno. Se la lettura non riesce, le card restano senza extra.
 */
async function conExtra(supabase: NonNullable<Awaited<ReturnType<typeof getSupabase>>>, prodotti: Offerta[]): Promise<Offerta[]> {
  if (!prodotti.length) return prodotti;
  const { data, error } = await supabase
    .from("prodotti")
    .select("id, punti_extra, nota_extra")
    .in("id", prodotti.map((p) => p.id))
    .or("punti_extra.gt.0,nota_extra.not.is.null");
  if (error || !data?.length) return prodotti;
  const extra = new Map(data.map((e) => [e.id as string, e]));
  return prodotti.map((p) => {
    const e = extra.get(p.id);
    return e ? { ...p, puntiExtra: e.punti_extra ?? undefined, notaExtra: e.nota_extra ?? undefined } : p;
  });
}

/**
 * Pagina Offerte: prima tutte le offerte dello staff in corso, poi i prodotti
 * della vetrina di oggi fino a vetrina_totale (scelti dal database, vedi la
 * migrazione prodotti_vetrina).
 */
export async function getVetrina(): Promise<Offerta[]> {
  const supabase = await getSupabase();
  if (!supabase) return mock.offerte;
  const [staff, prodotti, totale] = await Promise.all([
    getOfferte(),
    supabase.rpc("vetrina_del_giorno"),
    supabase.rpc("vetrina_impostazione", { p_chiave: "vetrina_totale", p_default: 10 }),
  ]);
  if (prodotti.error) throw prodotti.error;
  const posti = Math.max(0, Number(totale.data ?? 10) - staff.length);
  return [...staff, ...(await conExtra(supabase, (prodotti.data as ProdottoDb[]).slice(0, posti).map((p) => daProdotto(supabase, p))))];
}

export const PRODOTTI_PER_PAGINA = 40;

/** "Vedi tutte le offerte": i prodotti con foto che possono andare in offerta, dal punteggio più alto. */
export async function getCatalogo(pagina: number, cerca: string): Promise<{ prodotti: Offerta[]; totale: number }> {
  const supabase = await getSupabase();
  if (!supabase) return { prodotti: [], totale: 0 };
  let query = supabase
    .from("prodotti_in_offerta")
    .select("id, marca, descrizione, colore, taglia, prezzo_listino, prezzo_soci, prezzo_promo, promo_fino_al, immagine_path", { count: "exact" })
    .order("punteggio", { ascending: false })
    .order("ean")
    .range((pagina - 1) * PRODOTTI_PER_PAGINA, pagina * PRODOTTI_PER_PAGINA - 1);
  for (const parola of cerca.replace(/[,()*%\\]/g, " ").split(/\s+/).filter(Boolean)) {
    query = query.or(["marca", "descrizione", "categoria"].map((c) => `${c}.ilike.%${parola}%`).join(","));
  }
  const { data, count, error } = await query;
  if (error) throw error;
  return { prodotti: await conExtra(supabase, (data as ProdottoDb[]).map((p) => daProdotto(supabase, p))), totale: count ?? 0 };
}
