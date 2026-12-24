import type { Metadata } from "next";
import Link from "next/link";
import { Conferma } from "@/components/admin/Conferma";
import { Esito } from "@/components/admin/Esito";
import { dataOra } from "@/lib/admin/form";
import { richiediAdmin } from "@/lib/admin/sessione";
import { smtpConfigurato } from "@/lib/avvisi/email";
import { elaboraImport, emailDiProva, revocaChiave, salvaAvvisoTessere, salvaMappatura, salvaPuntiDaReadypro, salvaRegolaPunti } from "./azioni";
import { CreaChiave } from "./CreaChiave";

export const metadata: Metadata = { title: "Gestionale" };

export default async function Gestionale({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const { supabase } = await richiediAdmin();
  const [chiavi, impostazioni, importi, attesa, riepilogo, ritardo, pianificati, statoFile] = await Promise.all([
    supabase.from("gestionale_chiavi").select("id, nome, prefisso, creata_il, ultimo_uso, revocata_il").order("creata_il", { ascending: false }),
    supabase.from("impostazioni").select("chiave, valore").in("chiave", ["gestionale_mappatura_soci", "gestionale_mappatura_vendite", "gestionale_mappatura_righe", "euro_per_punto", "punti_dal", "tessere_minuti_avviso"]),
    supabase.from("import_batch").select("id, tipo, nome_file, stato, righe_totali, righe_ok, righe_saltate, righe_errore, note, creato_il").order("creato_il", { ascending: false }).limit(20),
    supabase.from("tessere_in_attesa_cassa").select("id", { count: "exact", head: true }),
    supabase.rpc("admin_riepilogo_punti_readypro"),
    supabase.from("tessere_in_ritardo").select("id", { count: "exact", head: true }),
    supabase.rpc("admin_avvisi_pianificati"),
    supabase.from("gestionale_file_stato").select("file, esito, messaggio, file_modificato_il, controllato_il, ultimo_ok_il, problema_dal").order("file"),
  ]);

  const valore = (chiave: string) => impostazioni.data?.find((i) => i.chiave === chiave)?.valore;

  // Per ogni tipo di file, il più recente ancora da elaborare: se ne mostrano le colonne per scrivere la mappatura.
  const [daElaborareSoci, daElaborareVendite] = await Promise.all(
    (["soci", "movimenti_punti"] as const).map(async (tipo) => {
      const batch = importi.data?.find((b) => b.stato === "caricato" && b.tipo === tipo);
      if (!batch) return undefined;
      const { data } = await supabase.from("import_righe").select("dati").eq("batch_id", batch.id).order("numero_riga").limit(1).maybeSingle();
      return { ...batch, colonne: data ? Object.keys(data.dati as Record<string, unknown>) : [] };
    }),
  );

  return (
    <>
      <div className="admin-head">
        <div>
          <p className="t-eyebrow">ReadyPro</p>
          <h1 className="t-display-l">Gestionale</h1>
        </div>
      </div>
      <Esito q={q} />

      <div className="admin-stats">
        <Link href="/admin/soci?filtro=attesa" className="admin-stat">
          <span className="t-eyebrow">Tessere in attesa della cassa</span>
          <span className="admin-stat__valore">{attesa.count ?? "—"}</span>
        </Link>
        <Link href="/admin/soci?filtro=attesa" className="admin-stat">
          <span className="t-eyebrow">Di cui in errore</span>
          <span className="admin-stat__valore">{ritardo.error ? "—" : ritardo.count ?? 0}</span>
        </Link>
      </div>

      <section className="admin-card">
        <h2 className="t-title">Errore se una tessera non passa</h2>
        <p className="t-caption">
          Una tessera data dall&apos;app che ReadyPro non conosce ancora dopo questi minuti diventa un errore importante in cima al pannello,
          e gli admin ricevono un&apos;email (una volta per tessera). 70 = l&apos;ora della sincronizzazione più 10 minuti di margine.
        </p>
        <form action={salvaAvvisoTessere} className="admin-form">
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="minuti-avviso">Minuti prima dell&apos;errore</label>
            <input id="minuti-avviso" name="minuti" className="psc-field__input" inputMode="numeric" defaultValue={String(valore("tessere_minuti_avviso") ?? 70)} />
          </div>
          <div className="admin-azioni"><button type="submit" className="psc-btn psc-btn--secondary">Salva</button></div>
        </form>
        <ul className="t-caption">
          <li>Invio email (SMTP su Vercel): {smtpConfigurato ? "configurato" : "manca: aggiungi SMTP_HOST, SMTP_PORT, SMTP_USER e SMTP_PASS nelle variabili di Vercel"}</li>
          <li>Controllo ogni 10 minuti (pg_cron e pg_net su Supabase): {pianificati.data === true ? "attivo" : "non attivo: attiva le estensioni pg_cron e pg_net e riesegui la migrazione tessere_in_ritardo"}</li>
        </ul>
        {smtpConfigurato && (
          <form action={emailDiProva}>
            <button type="submit" className="psc-btn psc-btn--ghost">Mandami un&apos;email di prova</button>
          </form>
        )}
      </section>

      {statoFile.data?.length ? (
        <section className="admin-card">
          <h2 className="t-title">Ultimo giro dello script</h2>
          <p className="t-caption">
            Com&apos;è andata, file per file, l&apos;ultima volta che sincronizza.ps1 ha controllato. «Invariato» = uguale a quello già arrivato.
            Qui si vede anche un file saltato (tenuto aperto, ancora in scrittura), che nell&apos;elenco dei file arrivati non compare.
          </p>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>File</th><th>Esito</th><th>Controllato</th><th>Scritto da ReadyPro</th><th>Ultimo ok</th></tr></thead>
              <tbody>
                {statoFile.data.map((f) => (
                  <tr key={f.file}>
                    <td className="min">{f.file}</td>
                    <td>
                      <span className={`psc-badge${f.problema_dal ? " psc-badge--danger" : ""}`}>{f.esito}</span>
                      {f.messaggio && <span className="t-caption"> {f.messaggio}</span>}
                    </td>
                    <td className="min">{dataOra(f.controllato_il)}</td>
                    <td className="min">{dataOra(f.file_modificato_il)}</td>
                    <td className="min">{dataOra(f.ultimo_ok_il)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="admin-card">
        <h2 className="t-title">Chiavi del server dei negozi</h2>
        <p className="t-caption">Lo script di sincronizzazione (tools/readypro) usa una chiave per inviare i clienti e ritirare le tessere nuove.</p>
        <CreaChiave />
        {chiavi.data?.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>Nome</th><th>Inizia con</th><th>Creata</th><th>Ultimo uso</th><th></th></tr></thead>
              <tbody>
                {chiavi.data.map((c) => (
                  <tr key={c.id}>
                    <td>{c.nome}</td>
                    <td className="min"><code>{c.prefisso}…</code></td>
                    <td className="min">{dataOra(c.creata_il)}</td>
                    <td className="min">{dataOra(c.ultimo_uso)}</td>
                    <td>
                      {c.revocata_il ? (
                        <span className="psc-badge psc-badge--danger">Revocata</span>
                      ) : (
                        <form action={revocaChiave}>
                          <input type="hidden" name="id" value={c.id} />
                          <Conferma messaggio={`Revocare la chiave "${c.nome}"? Lo script che la usa smetterà subito di funzionare.`} className="psc-btn psc-btn--secondary admin-btn--small admin-btn--danger">Revoca</Conferma>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <Mappatura
        tipo="soci"
        titolo="Colonne del CSV clienti"
        campi="numero_tessera (obbligatorio), altra_tessera (un vecchio codice dello stesso cliente, usato solo per riconoscerlo), nome, cognome, email, telefono, data_nascita, indirizzo, cap, citta, livello, punti (saldo della campagna fidelity di ReadyPro, es. la colonna Script: sostituisce ogni volta quello di prima), negozio, iscritto_il, consenso_privacy, consenso_marketing, consenso_profilazione."
        valore={valore("gestionale_mappatura_soci")}
        daElaborare={daElaborareSoci}
      />

      <PuntiReadypro r={riepilogo.data as Riepilogo | null} mappata={Boolean((valore("gestionale_mappatura_soci") as Record<string, string> | undefined)?.punti)} />

      <Mappatura
        tipo="vendite"
        titolo="Colonne del CSV vendite (punti)"
        campi="numero_tessera e importo (obbligatori), riferimento (id univoco della vendita: senza, un reinvio raddoppierebbe i punti), data, ora (se manca, si mostra solo la data), negozio, descrizione. Se il file ha già i punti calcolati, mappa punti al posto di importo."
        valore={valore("gestionale_mappatura_vendite")}
        daElaborare={daElaborareVendite}
      >
        <form action={salvaRegolaPunti} className="admin-form">
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="euro-per-punto">Euro di spesa per 1 punto</label>
            <input id="euro-per-punto" name="euro_per_punto" className="psc-field__input" inputMode="decimal" defaultValue={String(valore("euro_per_punto") ?? 5)} />
          </div>
          <p className="t-caption">Per difetto su ogni vendita: con 5, una spesa di 24,90 € dà 4 punti e una da 4,99 € nessuno. Un reso toglie i punti allo stesso modo.</p>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="punti-dal">Punti dalle vendite del</label>
            <input id="punti-dal" name="punti_dal" type="date" className="psc-field__input" defaultValue={String(valore("punti_dal") ?? "")} />
          </div>
          <p className="t-caption">Giorno del lancio: le vendite precedenti non danno punti, anche se ReadyPro le rimanda. Vuoto = nessun limite.</p>
          <div className="admin-azioni"><button type="submit" className="psc-btn psc-btn--secondary">Salva</button></div>
        </form>
      </Mappatura>

      <Mappatura
        tipo="righe"
        titolo="Colonne del CSV righe scontrini (prodotti)"
        campi="numero_documento e descrizione (obbligatori), quantita, importo (totale della riga, scontato e IVA compresa), id_riga (id univoco della riga: senza, si usa numero + testo), codice, ordine. Vuota = l'app riconosce le colonne dal nome."
        valore={valore("gestionale_mappatura_righe")}
      />

      <section className="admin-card">
        <h2 className="t-title">Ultimi import</h2>
        {importi.data?.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>File</th><th>Ricevuto</th><th>Stato</th><th className="num">Righe</th><th className="num">Ok</th><th className="num">Saltate</th><th className="num">Errori</th></tr></thead>
              <tbody>
                {importi.data.map((b) => (
                  <tr key={b.id}>
                    <td>{b.nome_file}<div className="t-caption">{b.tipo === "soci" ? "Clienti" : "Movimenti punti"}{b.note ? ` · ${b.note}` : ""}</div></td>
                    <td className="min">{dataOra(b.creato_il)}</td>
                    <td>{b.stato}</td>
                    <td className="num">{b.righe_totali}</td>
                    <td className="num">{b.righe_ok}</td>
                    <td className="num">{b.righe_saltate}</td>
                    <td className="num">{b.righe_errore}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="admin-vuoto">Ancora nessun import.</p>}
      </section>
    </>
  );
}

function Mappatura({ tipo, titolo, campi, valore, daElaborare, children }: {
  tipo: "soci" | "vendite" | "righe";
  titolo: string;
  campi: string;
  valore: unknown;
  daElaborare?: { id: string; nome_file: string; creato_il: string; colonne: string[] };
  children?: React.ReactNode;
}) {
  return (
    <section className="admin-card">
      <h2 className="t-title">{titolo}</h2>
      <p className="t-caption">
        Per ogni campo dell&apos;app, il nome esatto della colonna nel file di ReadyPro. Campi possibili: {campi} Un valore che inizia con = vale per tutte le righe (es. &quot;consenso_privacy&quot;: &quot;=si&quot;). Finché è vuota, i file arrivano ma restano da elaborare.
      </p>
      {daElaborare && (
        <div className="notice">
          <p style={{ margin: 0 }}>
            <strong>{daElaborare.nome_file}</strong> ({dataOra(daElaborare.creato_il)}) aspetta di essere elaborato. Le sue colonne sono:{" "}
            {daElaborare.colonne.length
              ? daElaborare.colonne.map((c) => <code key={c}>{c}</code>).reduce<React.ReactNode[]>((a, c) => (a.length ? [...a, ", ", c] : [c]), [])
              : "nessuna riga"}.
          </p>
        </div>
      )}
      <form action={salvaMappatura} className="admin-form">
        <input type="hidden" name="tipo" value={tipo} />
        <textarea
          name="mappatura"
          aria-label={`${titolo}: mappatura delle colonne (JSON)`}
          className="psc-field__input admin-textarea admin-chiave"
          rows={8}
          defaultValue={JSON.stringify(valore ?? {}, null, 2)}
        />
        <div className="admin-azioni"><button type="submit" className="psc-btn psc-btn--primary">Salva mappatura</button></div>
      </form>
      {daElaborare && (
        <form action={elaboraImport}>
          <input type="hidden" name="tipo" value={tipo} />
          <input type="hidden" name="id" value={daElaborare.id} />
          <button type="submit" className="psc-btn psc-btn--secondary">Elabora {daElaborare.nome_file} con la mappatura salvata</button>
        </form>
      )}
      {children}
    </section>
  );
}

type Riepilogo = { acceso: boolean; con_saldo: number; ultimo_cambio: string | null; punti_readypro: number; punti_app: number; diversi: number };

/** Saldo punti da ReadyPro: quanti soci ce l'hanno, confronto con l'app e interruttore per mostrarlo ai soci. */
function PuntiReadypro({ r, mappata }: { r: Riepilogo | null; mappata: boolean }) {
  if (!r) return null;
  const n = (v: number) => v.toLocaleString("it-IT");
  return (
    <section className="admin-card">
      <h2 className="t-title">Saldo punti da ReadyPro</h2>
      {!mappata && (
        <p className="notice">Nella mappatura clienti qui sopra manca &quot;punti&quot;: aggiungi per esempio <code>&quot;punti&quot;: &quot;Script&quot;</code> (il titolo della colonna del saldo nel CSV). I saldi arrivano col prossimo invio.</p>
      )}
      <p className="t-caption">
        Soci con saldo ReadyPro: <strong>{n(r.con_saldo)}</strong>
        {r.ultimo_cambio ? ` · ultimo cambio ${dataOra(r.ultimo_cambio)}` : ""}
        {" · "}punti totali ReadyPro {n(r.punti_readypro)}, app {n(r.punti_app)}
        {" · "}soci con saldo diverso: <strong>{n(r.diversi)}</strong>
      </p>
      {r.diversi > 0 && (
        <p><a href="/admin/gestionale/confronto-punti" className="psc-btn psc-btn--secondary admin-btn--small" download>Scarica il confronto (CSV)</a></p>
      )}
      <p className="t-caption">
        {r.acceso
          ? "Acceso: i soci vedono il saldo di ReadyPro, le vendite non danno più punti in app e i premi si chiedono in cassa. Gli scontrini continuano ad arrivare."
          : "Spento: i soci vedono ancora il saldo calcolato dall'app. Il saldo ReadyPro si salva lo stesso, per il confronto."}
      </p>
      <form action={salvaPuntiDaReadypro} className="admin-azioni">
        <input type="hidden" name="acceso" value={r.acceso ? "no" : "si"} />
        <Conferma
          messaggio={r.acceso
            ? "Tornare al saldo calcolato dall'app? Le vendite ricominciano a dare punti in app."
            : "Mostrare ai soci il saldo di ReadyPro? Da subito le vendite non danno più punti in app e i premi si ritirano solo in cassa."}
          className={r.acceso ? "psc-btn psc-btn--secondary admin-btn--danger" : "psc-btn psc-btn--primary"}
        >
          {r.acceso ? "Torna al saldo dell'app" : "Mostra ai soci il saldo ReadyPro"}
        </Conferma>
      </form>
    </section>
  );
}
