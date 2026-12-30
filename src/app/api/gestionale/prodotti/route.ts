import { NextResponse } from "next/server";
import { chiaveDa, errore, erroreDb, nonConfigurato, supabaseGestionale } from "@/lib/gestionale/api";
import { decodificaCsv, leggiCsv } from "@/lib/gestionale/csv";
import { leggiRighe } from "@/lib/prodotti/righe";

export const maxDuration = 60;

// Il server dei negozi manda qui prodotti.csv (filtro di esportazione prodotti di
// ReadyPro, tre volte al giorno), sempre intero, a blocchi:
//   POST /api/gestionale/prodotti
//   Authorization: Bearer <chiave>
//   X-Invio: <uuid>          lo stesso per tutti i blocchi dello stesso file
//   X-Ultimo-Blocco: 1       solo sull'ultimo: i prodotti assenti vanno a 0 pezzi
//   corpo = il blocco (riga dei titoli + righe)
// Le colonne si riconoscono dai titoli come nell'import a mano (src/lib/prodotti/righe.ts);
// si aggiornano solo le colonne che il file ha.

const MAX_BYTE = 4 * 1024 * 1024;
const RIGHE_PER_CHIAMATA = 250;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const supabase = supabaseGestionale();
  if (!supabase) return nonConfigurato();
  const chiave = chiaveDa(request);
  if (!chiave) return errore(401, "Chiave del gestionale mancante o non valida.");
  const invio = request.headers.get("x-invio") ?? "";
  if (!UUID.test(invio)) return errore(400, "Manca X-Invio (aggiorna sincronizza.ps1).");
  const ultimo = request.headers.get("x-ultimo-blocco") === "1";

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) return errore(400, "Il file è vuoto.");
  if (bytes.length > MAX_BYTE) return errore(413, "Blocco troppo grande: abbassa RighePerInvio nel config.json.");

  // Il CSV di ReadyPro (punto e virgola) diventa il testo a tabulazioni che legge l'import a mano.
  const { intestazioni, righe: csv, ultimaIncompleta } = leggiCsv(decodificaCsv(bytes));
  const pulisci = (s: string) => s.replace(/[\t\r\n]+/g, " ");
  const testo = [intestazioni.map((t) => pulisci(t.replace(/ \(\d+\)$/, ""))), ...csv.map((r) => intestazioni.map((t) => pulisci(r[t] ?? "")))]
    .map((celle) => celle.join("\t"))
    .join("\n");
  const lettura = leggiRighe(testo);
  if (lettura.formato !== "titoli") {
    return errore(400, `Non trovo la colonna del codice EAN nella riga dei titoli (colonne: ${intestazioni.join(", ")}).`);
  }
  if (!lettura.campi.includes("descrizione")) {
    return errore(400, `Non trovo la colonna della descrizione (colonne: ${intestazioni.join(", ")}).`);
  }

  let salvati = 0;
  for (let i = 0; i < lettura.righe.length; i += RIGHE_PER_CHIAMATA) {
    const { data, error } = await supabase.rpc("gestionale_ricevi_prodotti", {
      p_chiave: chiave,
      p_invio: invio,
      p_campi: lettura.campi,
      p_righe: lettura.righe.slice(i, i + RIGHE_PER_CHIAMATA),
    });
    if (error) {
      if (i === 0) return erroreDb(error);
      console.error("gestionale prodotti:", error);
      return errore(500, `${error.message} (dopo ${salvati} prodotti salvati)`);
    }
    salvati += Number(data ?? 0);
  }

  let azzerati: number | undefined;
  if (ultimo) {
    const { data, error } = await supabase.rpc("gestionale_chiudi_prodotti", { p_chiave: chiave, p_invio: invio });
    if (error) return erroreDb(error);
    azzerati = Number(data ?? 0);
  }

  // Gli articoli senza EAN in ReadyPro (es. molte scarpe) non possono entrare
  // nell'app: si contano a parte, non come errori, altrimenti il pannello
  // segnalerebbe un problema a ogni giro.
  const senzaEan = lettura.errori.filter((e) => e.motivo === "Manca il codice EAN").length;
  const errori = lettura.errori.filter((e) => e.motivo !== "Manca il codice EAN");
  return NextResponse.json({
    righe_ok: salvati,
    righe_errore: errori.length,
    ...(senzaEan > 0 && { senza_ean_saltate: senzaEan }),
    ...(errori.length > 0 && { errori: errori.slice(0, 10) }),
    ...(lettura.duplicati > 0 && { duplicati: lettura.duplicati }),
    ...(azzerati !== undefined && { azzerati }),
    ...(ultimaIncompleta && { ultima_riga_incompleta_scartata: true }),
    colonne_usate: lettura.campi,
  });
}
