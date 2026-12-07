// Panoramica → Brand e categorie: classifica dell'incasso per marca, categoria o
// sottocategoria e confronto nel tempo dei gruppi scelti. Dati da
// admin_vendite_gruppi (righe degli scontrini ReadyPro + elenco Prodotti).

import { GraficoConfronto, type Serie } from "./GraficoConfronto";
import type { Periodo } from "./AndamentoVendite";

export const RAGGRUPPAMENTI = [
  { chiave: "marca", etichetta: "Brand" },
  { chiave: "categoria", etichetta: "Categoria" },
  { chiave: "sottocategoria", etichetta: "Sottocategoria" },
] as const;
export type Raggruppamento = (typeof RAGGRUPPAMENTI)[number]["chiave"];

export type Gruppi = {
  per: Raggruppamento; categoria: string | null; passo: "day" | "week" | "month";
  totale: number; totale_prima: number; righe: number; righe_senza_gruppo: number;
  gruppi: { gruppo: string; incasso: number; pezzi: number; scontrini: number; incasso_soci: number; incasso_prima: number }[];
  categorie: string[];
  serie: Serie[];
  storico_dal: string | null;
};

const euro0 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const intero = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0 });
const perc = new Intl.NumberFormat("it-IT", { style: "percent", maximumFractionDigits: 0 });
const dataRoma = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Rome" });
const n = (v: unknown) => Number(v ?? 0);
const MOSTRATI = 20;

function variazione(ora: number, prima: number) {
  if (!prima) return "—";
  const d = (ora - prima) / Math.abs(prima);
  if (Math.abs(d) < 0.005) return "uguale";
  return `${d > 0 ? "+" : "−"}${perc.format(Math.abs(d))}`;
}

export function BrandCategorie({ dati, periodo, per, categoria, confronta, errore }: {
  dati: Gruppi | null; periodo: Periodo; per: Raggruppamento; categoria: string | null; confronta: string[]; errore?: boolean;
}) {
  const nomePer = RAGGRUPPAMENTI.find((r) => r.chiave === per)!.etichetta;

  const filtri = (
    <form method="get" action="/admin" className="gruppi-filtri" id="gruppi-form">
      <input type="hidden" name="vista" value="vendite" />
      {periodo.chiave !== "30" && <input type="hidden" name="periodo" value={periodo.chiave} />}
      <label className="gruppi-campo">
        <span className="t-caption">Raggruppa per</span>
        <select name="per" defaultValue={per} className="psc-input admin-input--small">
          {RAGGRUPPAMENTI.map((r) => <option key={r.chiave} value={r.chiave}>{r.etichetta}</option>)}
        </select>
      </label>
      {per !== "categoria" && (
        <label className="gruppi-campo">
          <span className="t-caption">Solo la categoria</span>
          <select name="cat" defaultValue={categoria ?? ""} className="psc-input admin-input--small">
            <option value="">Tutte</option>
            {(dati?.categorie ?? (categoria ? [categoria] : [])).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      )}
      <button className="psc-btn psc-btn--secondary admin-btn--small">Mostra</button>
    </form>
  );

  const testa = (
    <div className="vendite-testa">
      <div>
        <h2 className="t-title">Brand e categorie</h2>
        <p className="t-caption">Incasso dei prodotti venduti negli stessi {periodo.etichetta} dell&apos;andamento qui sopra, confrontato con il periodo prima.</p>
      </div>
    </div>
  );

  if (!dati) {
    return (
      <section className="admin-card vendite">
        {testa}
        <p className="admin-vuoto">
          {errore ? "Non riesco a leggere le vendite per brand e categoria." : "Dati non disponibili."} Serve l&apos;aggiornamento del database «brand e categorie»: va eseguito una volta nel SQL Editor di Supabase.
        </p>
      </section>
    );
  }

  if (!dati.storico_dal) {
    return (
      <section className="admin-card vendite">
        {testa}
        <p className="admin-vuoto">
          Ancora nessun prodotto venduto salvato. Il confronto si riempie quando arrivano da ReadyPro le righe degli scontrini (file righe.csv) insieme alle vendite.
        </p>
      </section>
    );
  }

  const mostrati = dati.gruppi.slice(0, MOSTRATI);
  const resto = dati.gruppi.slice(MOSTRATI);
  const max = Math.max(1, ...mostrati.map((g) => n(g.incasso)));
  const scelti = new Set(dati.serie.map((s) => s.gruppo));
  const senza = n(dati.righe) ? n(dati.righe_senza_gruppo) / n(dati.righe) : 0;

  return (
    <section className="admin-card vendite">
      {testa}
      {filtri}

      {senza > 0.05 && (
        <p className="t-caption gruppi-avviso">
          Il {perc.format(senza)} delle righe vendute non ha {nomePer.toLowerCase()}: finisce in «Non indicato».
          {per === "sottocategoria"
            ? " Succede per i prodotti senza categoria e per le categorie che non hanno un secondo livello (es. «Negozio/Zaini e Valigie/Brand»)."
            : " Sono prodotti senza categoria: importali in Prodotti oppure aggiungi la colonna al filtro righe di ReadyPro."}
        </p>
      )}

      {dati.serie.length > 0 && (
        <div className="vendite-blocco">
          <h3 className="t-eyebrow">Confronto nel tempo · {dati.passo === "day" ? "per giorno" : dati.passo === "week" ? "per settimana" : "per mese"}</h3>
          <GraficoConfronto serie={dati.serie} passo={dati.passo} />
        </div>
      )}

      {mostrati.length ? (
        <div className="vendite-blocco">
          <h3 className="t-eyebrow">Classifica per {nomePer.toLowerCase()}{categoria && per !== "categoria" ? ` · ${categoria}` : ""}</h3>
          <div className="admin-table-wrap">
            <table className="admin-table gruppi-tabella">
              <thead>
                <tr>
                  <th>Scegli</th>
                  <th>{nomePer}</th><th className="num">Incasso</th><th className="num">Quota</th>
                  <th className="num">Periodo prima</th><th className="num">Pezzi</th><th className="num">Scontrini</th><th className="num">Soci</th>
                </tr>
              </thead>
              <tbody>
                {mostrati.map((g) => (
                  <tr key={g.gruppo}>
                    <td className="gruppi-spunta">
                      <input type="checkbox" name="c" value={g.gruppo} form="gruppi-form" defaultChecked={scelti.has(g.gruppo)}
                        aria-label={`Confronta ${g.gruppo}`} />
                    </td>
                    <td>
                      <span className="vendite-negozio">{g.gruppo}</span>
                      <span className="vendite-barretta" style={{ width: `${(Math.max(n(g.incasso), 0) / max) * 100}%` }} aria-hidden="true" />
                    </td>
                    <td className="num">{euro0.format(n(g.incasso))}</td>
                    <td className="num">{perc.format(n(dati.totale) > 0 ? n(g.incasso) / n(dati.totale) : 0)}</td>
                    <td className="num">{variazione(n(g.incasso), n(g.incasso_prima))}</td>
                    <td className="num">{intero.format(n(g.pezzi))}</td>
                    <td className="num">{intero.format(n(g.scontrini))}</td>
                    <td className="num">{perc.format(n(g.incasso) > 0 ? n(g.incasso_soci) / n(g.incasso) : 0)}</td>
                  </tr>
                ))}
                {resto.length > 0 && (
                  <tr>
                    <td />
                    <td className="min">Altri {resto.length}</td>
                    <td className="num">{euro0.format(resto.reduce((a, g) => a + n(g.incasso), 0))}</td>
                    <td className="num">{perc.format(n(dati.totale) > 0 ? resto.reduce((a, g) => a + n(g.incasso), 0) / n(dati.totale) : 0)}</td>
                    <td colSpan={4} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="admin-azioni">
            <button form="gruppi-form" className="psc-btn psc-btn--primary admin-btn--small">Confronta i selezionati</button>
            <span className="t-caption">Fino a 4. Senza scelta si confrontano i primi 3.</span>
          </div>
        </div>
      ) : <p className="admin-vuoto">Nessun prodotto venduto nel periodo.</p>}

      <p className="t-caption">
        Storico dei prodotti dal {dataRoma.format(new Date(dati.storico_dal))}. La categoria di ReadyPro si legge come percorso: «Negozio/Cibo e bevande/Dolci/…/Lindt» dà categoria «Cibo e bevande», sottocategoria «Dolci» e brand «Lindt» (l&apos;ultimo pezzo). Gli importi sono quelli delle righe dello scontrino.
      </p>
    </section>
  );
}
