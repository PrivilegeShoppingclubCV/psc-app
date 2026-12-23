import { Area, Campo, Interruttore, Scelta } from "@/components/admin/Campi";
import { Conferma } from "@/components/admin/Conferma";
import { ImmagineInput } from "@/components/admin/ImmagineInput";
import { giorno, urlBucket } from "@/lib/admin/form";
import { eliminaOfferta, salvaOfferta } from "./azioni";
import { CampoData } from "@/components/CampoData";

export interface OffertaDb {
  id: string;
  titolo: string;
  marca: string | null;
  descrizione: string | null;
  prezzo_soci: number | null;
  prezzo_listino: number | null;
  etichetta: string | null;
  immagine_path: string | null;
  valida_dal: string;
  valida_al: string | null;
  solo_tesserati: boolean;
  livello_minimo: string | null;
  pubblicata: boolean;
  in_evidenza: boolean;
  ordine: number;
  punti_extra: number | null;
  nota_extra: string | null;
}

const prezzo = (n: number | null) => (n === null ? "" : n.toFixed(2).replace(".", ","));

export function ModuloOfferta({ offerta, bozza, negozi, negoziScelti, livelli }: {
  offerta?: OffertaDb;
  /** Valori di partenza per una nuova offerta (es. presi da un prodotto del catalogo). */
  bozza?: Partial<OffertaDb>;
  negozi: { id: string; nome: string; attivo: boolean }[];
  negoziScelti: string[];
  livelli: { codice: string; nome: string }[];
}) {
  const o: Partial<OffertaDb> | undefined = offerta ?? bozza;
  return (
    <>
      <form action={salvaOfferta} className="admin-form">
        {offerta && <input type="hidden" name="id" value={offerta.id} />}

        <section className="admin-card">
          <h2 className="t-title">Prodotto</h2>
          <div className="admin-grid">
            <Campo id="titolo" label="Titolo" required defaultValue={o?.titolo} placeholder="Maglione girocollo in lana merino" />
            <Campo id="marca" label="Marca" defaultValue={o?.marca ?? ""} />
            <Area id="descrizione" label="Descrizione" defaultValue={o?.descrizione ?? ""} help="Facoltativa, per i dettagli dell'offerta." />
          </div>
          <ImmagineInput bucket="offerte" valore={o?.immagine_path ?? null} urlBase={urlBucket("offerte")} />
        </section>

        <section className="admin-card">
          <h2 className="t-title">Prezzo</h2>
          <div className="admin-grid">
            <Campo id="prezzo_soci" label="Prezzo soci (€)" inputMode="decimal" defaultValue={prezzo(o?.prezzo_soci ?? null)} placeholder="59,90" />
            <Campo id="prezzo_listino" label="Prezzo di listino (€)" inputMode="decimal" defaultValue={prezzo(o?.prezzo_listino ?? null)} help="Si mostra barrato." />
            <Campo id="etichetta" label="Etichetta" defaultValue={o?.etichetta ?? ""} placeholder="-30%, 2x1, Omaggio" help="Per le offerte senza prezzo, oppure in aggiunta." />
          </div>
        </section>

        <section className="admin-card">
          <h2 className="t-title">Extra nella scheda</h2>
          <p className="t-caption">Facoltativi. Il socio li vede quando tocca l&apos;offerta nell&apos;app.</p>
          <div className="admin-grid">
            <Campo id="punti_extra" label="Punti extra" inputMode="numeric" defaultValue={o?.punti_extra ? String(o.punti_extra) : ""} placeholder="50" help="Solo un annuncio: i punti non si accreditano da soli, vanno dati dalla scheda del socio." />
            <Campo id="nota_extra" label="Altra offerta" defaultValue={o?.nota_extra ?? ""} placeholder="2° pezzo a metà prezzo" />
          </div>
        </section>

        <section className="admin-card">
          <h2 className="t-title">Quando e per chi</h2>
          <div className="admin-grid">
            <CampoData id="valida_dal" label="Valida dal" defaultValue={giorno(o?.valida_dal ?? null)} help="Vuoto = da subito." />
            <CampoData id="valida_al" label="Valida fino al" defaultValue={giorno(o?.valida_al ?? null, true)} help="Compreso. Vuoto = senza scadenza." />
            <Scelta
              id="livello_minimo"
              label="Livello minimo"
              defaultValue={o?.livello_minimo ?? ""}
              opzioni={[{ value: "", label: "Tutti i livelli" }, ...livelli.map((l) => ({ value: l.codice, label: l.nome }))]}
            />
            <Campo id="ordine" label="Ordine" inputMode="numeric" defaultValue={String(o?.ordine ?? 0)} help="Più basso = prima nella lista." />
          </div>
          <Interruttore id="solo_tesserati" label="Solo per i soci con l'app" help="Se tolto, la vede anche chi non ha fatto l'accesso." defaultChecked={o?.solo_tesserati ?? true} />
          <Interruttore id="in_evidenza" label="In evidenza" help="Compare per prima." defaultChecked={o?.in_evidenza ?? false} />
          <fieldset>
            <legend>Negozi in cui vale</legend>
            <p className="t-caption">Nessuno spuntato = vale in tutti i negozi.</p>
            <div className="admin-checks">
              {negozi.map((n) => (
                <label key={n.id} className="spunta">
                  <input type="checkbox" name="negozi" value={n.id} defaultChecked={negoziScelti.includes(n.id)} />
                  <span>{n.nome}{n.attivo ? "" : " (non attivo)"}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        <section className="admin-card">
          <Interruttore id="pubblicata" label="Pubblicata" help="Se tolto, l'offerta resta in bozza e i soci non la vedono." defaultChecked={o?.pubblicata ?? false} />
          <div className="admin-azioni">
            <button type="submit" className="psc-btn psc-btn--primary">{offerta ? "Salva" : "Crea offerta"}</button>
          </div>
        </section>
      </form>

      {offerta && (
        <form action={eliminaOfferta} className="admin-azioni">
          <input type="hidden" name="id" value={offerta.id} />
          <Conferma messaggio={`Eliminare l'offerta "${offerta.titolo}"? Non si può annullare.`}>Elimina offerta</Conferma>
          <span className="t-caption">Per toglierla dall&apos;app senza perderla, basta togliere «Pubblicata».</span>
        </form>
      )}
    </>
  );
}
