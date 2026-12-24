import Link from "next/link";
import { attesa, MOTIVI, type TesseraInRitardo } from "@/lib/avvisi/tessere";
import { getSupabase } from "@/lib/dati";

/**
 * Errore importante in cima a ogni pagina del pannello: tessere che dopo
 * tessere_minuti_avviso (70) ReadyPro non conosce ancora. Se la vista non c'è
 * (migrazione non ancora eseguita) non mostra niente.
 */
export async function AvvisoTessere() {
  const supabase = await getSupabase();
  if (!supabase) return null;
  const { data, count } = await supabase
    .from("tessere_in_ritardo")
    .select("id, codice, tipo, socio_id, nome, cognome, email, minuti_di_attesa, motivo", { count: "exact" })
    .limit(5);
  const tessere = (data ?? []) as Pick<TesseraInRitardo, "id" | "codice" | "tipo" | "socio_id" | "nome" | "cognome" | "email" | "minuti_di_attesa" | "motivo">[];
  if (!tessere.length) return null;
  const n = count ?? tessere.length;
  const motivi = [...new Set(tessere.map((t) => t.motivo))];

  return (
    <section className="admin-allarme" role="alert">
      <p className="admin-allarme__titolo">
        Errore importante: {n === 1 ? "una tessera non è passata" : `${n} tessere non sono passate`} a ReadyPro
      </p>
      <ul>
        {tessere.map((t) => (
          <li key={t.id}>
            <Link href={`/admin/soci/${t.socio_id}`}>{t.codice}</Link> ({t.tipo}) · {[t.nome, t.cognome].filter(Boolean).join(" ") || t.email} · in attesa da {attesa(t.minuti_di_attesa)}
          </li>
        ))}
        {n > tessere.length && <li><Link href="/admin/soci?filtro=attesa">e altre {n - tessere.length}</Link></li>}
      </ul>
      {motivi.map((m) => <p key={m} className="t-caption">{MOTIVI[m]}</p>)}
      <p className="t-caption">Finché ReadyPro non la conosce, il socio non vede il codice a barre e in cassa la tessera non funziona. Controlla il server dei negozi e il log di sincronizza.ps1.</p>
    </section>
  );
}
