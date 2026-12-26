import Link from "next/link";
import { dataOra } from "@/lib/admin/form";
import { getSupabase } from "@/lib/dati";

/**
 * Errore importante in cima al pannello quando i file di ReadyPro non arrivano:
 * lo script del server dice a ogni giro com'è andata (gestionale_file_stato),
 * anche quando salta il file perché è tenuto aperto o ancora in scrittura.
 * Senza la migrazione 20261224120000 (tabella assente) non mostra niente.
 */

const MINUTI_PROBLEMA = 60; // un file che non passa da più di un'ora
const MINUTI_SILENZIO = 30; // lo script gira ogni pochi minuti
const ORE_FILE_FERMO = 3; // l'export clienti di ReadyPro è orario (ore dentro l'orario dell'export)

const NOMI: Record<string, string> = { clienti: "clienti.csv", vendite: "vendite.csv", righe: "righe degli scontrini" };

type Stato = {
  file: string; esito: string; messaggio: string | null;
  file_modificato_il: string | null; controllato_il: string; problema_dal: string | null;
};

const piuVecchio = (iso: string | null, minuti: number) => !!iso && Date.parse(iso) < Date.now() - minuti * 60_000;

type Rifiuto = { creato_il: string; righe_totali: number; righe_errore: number };

/**
 * Invii clienti delle ultime 24 ore con righe rifiutate dall'app (lo script non
 * le rimanda a ogni giro). La vista della migrazione 20261224160000 conta solo
 * i clienti non più arrivati bene dopo, così l'avviso si spegne da solo; senza
 * la vista si ripiega sul conteggio dell'invio.
 */
async function clientiRifiutati(supabase: NonNullable<Awaited<ReturnType<typeof getSupabase>>>): Promise<Rifiuto[]> {
  const vista = await supabase.from("gestionale_clienti_rifiutati")
    .select("creato_il, righe_totali, righe_errore")
    .order("creato_il", { ascending: false }).limit(3);
  if (!vista.error) return vista.data ?? [];
  const { data } = await supabase.from("import_batch").select("creato_il, righe_totali, righe_errore")
    .eq("tipo", "soci").gt("righe_errore", 0).gt("creato_il", new Date(Date.now() - 24 * 3600_000).toISOString())
    .order("creato_il", { ascending: false }).limit(3);
  return data ?? [];
}

/**
 * clienti.csv non riscritto da più di ORE_FILE_FERMO ore, contando solo le ore
 * in cui ReadyPro esporta (impostazione gestionale_orario_export, migrazione
 * 20261226100000): di notte i negozi sono chiusi e l'export si ferma. Senza la
 * funzione nel database conta tutte le ore, come prima.
 */
async function clientiFermo(supabase: NonNullable<Awaited<ReturnType<typeof getSupabase>>>, modificato: string | null) {
  if (!piuVecchio(modificato, ORE_FILE_FERMO * 60)) return false;
  const { data, error } = await supabase.rpc("minuti_in_orario_export", { p_da: modificato, p_a: new Date().toISOString() });
  if (error || typeof data !== "number") return true;
  return data > ORE_FILE_FERMO * 60;
}

export async function AvvisoFileGestionale() {
  const supabase = await getSupabase();
  if (!supabase) return null;
  const [{ data, error }, rifiuti] = await Promise.all([
    supabase.from("gestionale_file_stato").select("file, esito, messaggio, file_modificato_il, controllato_il, problema_dal"),
    clientiRifiutati(supabase),
  ]);
  const stati = (error ? [] : data ?? []) as Stato[];

  const problemi: string[] = [];
  for (const b of rifiuti) {
    problemi.push(`Nell'invio clienti del ${dataOra(b.creato_il)} l'app ha rifiutato ${b.righe_errore} righe su ${b.righe_totali}: quei clienti non sono aggiornati.`);
  }
  const ultimoGiro = stati.map((s) => s.controllato_il).sort().at(-1) ?? null;
  if (piuVecchio(ultimoGiro, MINUTI_SILENZIO)) {
    problemi.push(`Lo script del server dei negozi non si fa sentire dal ${dataOra(ultimoGiro)}: server spento o attività pianificata ferma.`);
  }
  for (const s of stati) {
    if (piuVecchio(s.problema_dal, MINUTI_PROBLEMA)) {
      problemi.push(`Il file ${NOMI[s.file] ?? s.file} non arriva all'app dal ${dataOra(s.problema_dal)}: ${s.messaggio ?? s.esito}`);
    } else if (s.file === "clienti" && !s.problema_dal && await clientiFermo(supabase, s.file_modificato_il)) {
      problemi.push(`ReadyPro non riscrive ${NOMI.clienti} dal ${dataOra(s.file_modificato_il)}: l'export orario dei clienti sembra fermo.`);
    }
  }
  if (!problemi.length) return null;

  return (
    <section className="admin-allarme" role="alert">
      <p className="admin-allarme__titolo">Errore importante: i dati di ReadyPro non arrivano all&apos;app</p>
      <ul>{problemi.map((p) => <li key={p}>{p}</li>)}</ul>
      <p className="t-caption">
        Finché non arrivano, le tessere nuove restano in attesa e saldi e recapiti non si aggiornano. Controlla il server dei negozi
        e il log di sincronizza.ps1. Dettagli in <Link href="/admin/gestionale">Gestionale</Link>.
      </p>
    </section>
  );
}
