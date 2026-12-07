// Panoramica → Andamento vendite: numeri e grafici dalle ricevute di cassa di
// ReadyPro (tabella vendite). Tutto calcolato in Supabase da
// admin_andamento_vendite: qui si disegna e basta, senza librerie di grafici.

import Link from "next/link";

export const PERIODI = [
  { chiave: "7", giorni: 7, etichetta: "7 giorni" },
  { chiave: "30", giorni: 30, etichetta: "30 giorni" },
  { chiave: "90", giorni: 90, etichetta: "90 giorni" },
  { chiave: "365", giorni: 365, etichetta: "12 mesi" },
] as const;
export type Periodo = (typeof PERIODI)[number];

type Totali = {
  incasso: number; vendite_lorde: number; scontrini: number; incasso_soci: number;
  scontrini_soci: number; soci_acquirenti: number; resi?: number; senza_tessera?: number;
};
export type Andamento = {
  dal: string; al: string; giorni_periodo: number;
  totali: Totali;
  precedente: Totali & { dal: string; al: string };
  per_giorno: { giorno: string; incasso_soci: number; incasso_altri: number; scontrini: number }[];
  per_negozio: { negozio: string; incasso: number; scontrini: number; lordo: number; incasso_soci: number }[];
  per_ora: { ora: number; scontrini: number }[];
  nuovi_soci: number; nuovi_soci_precedente: number;
  senza_ora?: number;
  prima_vendita: string | null; ultima_vendita: string | null;
};

const euro0 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const euro2 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });
const intero = new Intl.NumberFormat("it-IT");
const perc = new Intl.NumberFormat("it-IT", { style: "percent", maximumFractionDigits: 0 });
const giornoBreve = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short", timeZone: "UTC" });
const giornoLungo = new Intl.DateTimeFormat("it-IT", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
const meseBreve = new Intl.DateTimeFormat("it-IT", { month: "short", year: "2-digit", timeZone: "UTC" });
const dataOraRoma = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });
const dataRoma = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Rome" });

const n = (v: unknown) => Number(v ?? 0);
const medio = (t: Totali) => (n(t.scontrini) ? n(t.vendite_lorde) / n(t.scontrini) : 0);
const quota = (t: Totali) => (n(t.incasso) > 0 ? n(t.incasso_soci) / n(t.incasso) : 0);

/** "+12%" / "−5%" rispetto al periodo prima; null se prima non c'era niente. */
export function variazione(ora: number, prima: number) {
  if (!prima) return null;
  const d = (ora - prima) / Math.abs(prima);
  if (Math.abs(d) < 0.005) return { testo: "uguale", verso: 0 };
  return { testo: `${d > 0 ? "+" : "−"}${perc.format(Math.abs(d))}`, verso: d > 0 ? 1 : -1 };
}

type Barra = { etichetta: string; titolo: string; soci: number; altri: number; scontrini: number };

/** Per 12 mesi i giorni diventano mesi, altrimenti le barre sarebbero 365. */
function barre(a: Andamento, periodo: Periodo): Barra[] {
  if (periodo.giorni <= 90) {
    return a.per_giorno.map((g) => {
      const d = new Date(`${g.giorno}T00:00:00Z`);
      return { etichetta: giornoBreve.format(d), titolo: giornoLungo.format(d), soci: n(g.incasso_soci), altri: n(g.incasso_altri), scontrini: n(g.scontrini) };
    });
  }
  const mesi = new Map<string, Barra>();
  for (const g of a.per_giorno) {
    const k = g.giorno.slice(0, 7);
    const d = new Date(`${k}-01T00:00:00Z`);
    const b = mesi.get(k) ?? { etichetta: meseBreve.format(d), titolo: meseBreve.format(d), soci: 0, altri: 0, scontrini: 0 };
    b.soci += n(g.incasso_soci); b.altri += n(g.incasso_altri); b.scontrini += n(g.scontrini);
    mesi.set(k, b);
  }
  return [...mesi.values()];
}

/** Un valore "tondo" sopra il massimo, per la riga in cima al grafico. */
export function tetto(max: number) {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max) ?? max;
}

export function Indicatore({ label, valore, ora, prima, nota }: { label: string; valore: string; ora: number; prima: number; nota?: string }) {
  const v = variazione(ora, prima);
  return (
    <div className="admin-stat">
      <span className="t-eyebrow">{label}</span>
      <span className="admin-stat__valore">{valore}</span>
      <span className="t-caption vendite-delta" data-verso={v?.verso ?? 0}>
        {v ? <><strong>{v.testo}</strong> {nota ?? "rispetto al periodo prima"}</> : "Nessun dato del periodo prima"}
      </span>
    </div>
  );
}

export function AndamentoVendite({ dati, periodo, errore }: { dati: Andamento | null; periodo: Periodo; errore?: string }) {
  const scelta = (
    <nav className="vendite-periodi" aria-label="Periodo">
      {PERIODI.map((p) => (
        <Link key={p.chiave} href={p.chiave === "30" ? "/admin?vista=vendite" : `/admin?vista=vendite&periodo=${p.chiave}`}
          className={p.chiave === periodo.chiave ? "is-active" : undefined}
          aria-current={p.chiave === periodo.chiave ? "true" : undefined} scroll={false}>
          {p.etichetta}
        </Link>
      ))}
    </nav>
  );

  const testa = (
    <div className="vendite-testa">
      <div>
        <h2 className="t-title">Andamento vendite</h2>
        {dati && (
          <p className="t-caption">
            Dal {dataRoma.format(new Date(`${dati.dal}T12:00:00Z`))} a oggi, confrontato con i {dati.giorni_periodo} giorni prima.
            {dati.ultima_vendita ? ` Ultima vendita arrivata: ${dataOraRoma.format(new Date(dati.ultima_vendita))}.` : ""}
          </p>
        )}
      </div>
      {scelta}
    </div>
  );

  if (!dati) {
    return (
      <section className="admin-card">
        {testa}
        <p className="admin-vuoto">
          {errore ?? "Andamento non disponibile."} Serve l&apos;aggiornamento del database «andamento vendite»: va eseguito una volta nel SQL Editor di Supabase.
        </p>
      </section>
    );
  }

  const t = dati.totali;
  const p = dati.precedente;

  if (!dati.prima_vendita) {
    return (
      <section className="admin-card">
        {testa}
        <p className="admin-vuoto">Ancora nessuna vendita salvata. I grafici si riempiono con il prossimo invio delle vendite da ReadyPro.</p>
      </section>
    );
  }

  const elenco = barre(dati, periodo);
  const max = tetto(Math.max(0, ...elenco.map((b) => b.soci + b.altri)));
  const ogni = Math.ceil(elenco.length / 6); // etichette sotto: al massimo ~6, stanno anche sul telefono
  const maxNegozio = Math.max(1, ...dati.per_negozio.map((x) => n(x.incasso)));
  const ore = Array.from({ length: 24 }, (_, h) => ({ ora: h, scontrini: n(dati.per_ora.find((o) => o.ora === h)?.scontrini) }));
  const primaOra = ore.findIndex((o) => o.scontrini > 0);
  const ultimaOra = 23 - [...ore].reverse().findIndex((o) => o.scontrini > 0);
  const oreAperte = primaOra >= 0 ? ore.slice(primaOra, ultimaOra + 1) : [];
  const maxOra = Math.max(1, ...oreAperte.map((o) => o.scontrini));
  const oraTop = oreAperte.reduce((a, b) => (b.scontrini > a.scontrini ? b : a), { ora: -1, scontrini: 0 });
  const storicoCorto = dati.prima_vendita && new Date(dati.prima_vendita) > new Date(`${dati.dal}T00:00:00Z`);
  const soloConTessera = n(t.scontrini) > 0 && n(t.senza_tessera) === 0;

  return (
    <section className="admin-card vendite">
      {testa}

      <div className="admin-stats">
        <Indicatore label="Incasso" valore={euro0.format(n(t.incasso))} ora={n(t.incasso)} prima={n(p.incasso)} />
        <Indicatore label="Scontrini" valore={intero.format(n(t.scontrini))} ora={n(t.scontrini)} prima={n(p.scontrini)} />
        <Indicatore label="Scontrino medio" valore={euro2.format(medio(t))} ora={medio(t)} prima={medio(p)} />
        <Indicatore label="Incasso dai soci" valore={perc.format(quota(t))} ora={quota(t)} prima={quota(p)} nota="sulla quota del periodo prima" />
        <Indicatore label="Soci che hanno comprato" valore={intero.format(n(t.soci_acquirenti))} ora={n(t.soci_acquirenti)} prima={n(p.soci_acquirenti)} />
        <Indicatore label="Nuovi iscritti" valore={intero.format(n(dati.nuovi_soci))} ora={n(dati.nuovi_soci)} prima={n(dati.nuovi_soci_precedente)} />
      </div>

      {(storicoCorto || soloConTessera || n(t.resi)) ? (
        <ul className="vendite-note t-caption">
          {storicoCorto && <li>Lo storico parte dal {dataRoma.format(new Date(dati.prima_vendita))}: prima di quella data le vendite non sono state salvate, quindi i confronti col periodo prima sono incompleti.</li>}
          {soloConTessera && <li>Tutti gli scontrini arrivati hanno una tessera: se il filtro di ReadyPro esporta solo le vendite dei tesserati, «Incasso dai soci» risulta vicino al 100%.</li>}
          {n(t.resi) > 0 && <li>Nel periodo ci sono {intero.format(n(t.resi))} resi: l&apos;incasso è già al netto dei resi.</li>}
        </ul>
      ) : null}

      <div className="vendite-blocco">
        <div className="vendite-blocco__testa">
          <h3 className="t-eyebrow">Incasso {periodo.giorni > 90 ? "per mese" : "per giorno"}</h3>
          <ul className="vendite-legenda" aria-label="Legenda">
            <li><span className="vendite-chip vendite-chip--soci" />Soci</li>
            <li><span className="vendite-chip vendite-chip--altri" />Altri clienti</li>
          </ul>
        </div>
        <div className="vendite-grafico" role="img" aria-label={`Incasso ${periodo.giorni > 90 ? "per mese" : "per giorno"}, soci e altri clienti. I numeri sono anche nella tabella qui sotto.`}>
          <div className="vendite-assi" aria-hidden="true">
            <span>{euro0.format(max)}</span>
            <span>{euro0.format(max / 2)}</span>
            <span>0</span>
          </div>
          <div className="vendite-colonne" style={{ ["--colonne" as string]: elenco.length }}>
            {elenco.map((b, i) => {
              const tot = b.soci + b.altri;
              return (
                <div key={i} className="vendite-colonna" tabIndex={0}
                  aria-label={`${b.titolo}: ${euro2.format(tot)}, ${b.scontrini} scontrini`}>
                  <div className="vendite-pila" style={{ height: `${(Math.max(tot, 0) / max) * 100}%` }}>
                    {b.altri > 0 && <span className="vendite-pezzo vendite-pezzo--altri" style={{ flexGrow: b.altri }} />}
                    {b.soci > 0 && <span className="vendite-pezzo vendite-pezzo--soci" style={{ flexGrow: b.soci }} />}
                  </div>
                  <span className="vendite-tip" role="tooltip">
                    <strong>{b.titolo}</strong>
                    <span><i className="vendite-chip vendite-chip--soci" />Soci <b>{euro2.format(b.soci)}</b></span>
                    <span><i className="vendite-chip vendite-chip--altri" />Altri <b>{euro2.format(b.altri)}</b></span>
                    <span>Totale <b>{euro2.format(tot)}</b> · {b.scontrini} scontrini</span>
                  </span>
                  <span className="vendite-x" aria-hidden="true">{i % ogni === 0 ? b.etichetta : ""}</span>
                </div>
              );
            })}
          </div>
        </div>
        <details className="vendite-tabella">
          <summary className="t-caption">Vedi i numeri in tabella</summary>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>{periodo.giorni > 90 ? "Mese" : "Giorno"}</th><th className="num">Soci</th><th className="num">Altri</th><th className="num">Totale</th><th className="num">Scontrini</th></tr></thead>
              <tbody>
                {[...elenco].reverse().map((b, i) => (
                  <tr key={i}><td>{b.titolo}</td><td className="num">{euro2.format(b.soci)}</td><td className="num">{euro2.format(b.altri)}</td><td className="num">{euro2.format(b.soci + b.altri)}</td><td className="num">{intero.format(b.scontrini)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>

      <div className="admin-cols">
        <div className="vendite-blocco">
          <h3 className="t-eyebrow">Per negozio</h3>
          {dati.per_negozio.length ? (
            <div className="admin-table-wrap">
              <table className="admin-table vendite-negozi">
                <thead><tr><th>Negozio</th><th className="num">Incasso</th><th className="num">Scontrini</th><th className="num">Medio</th><th className="num">Soci</th></tr></thead>
                <tbody>
                  {dati.per_negozio.map((x) => (
                    <tr key={x.negozio}>
                      <td>
                        <span className="vendite-negozio">{x.negozio}</span>
                        <span className="vendite-barretta" style={{ width: `${(Math.max(n(x.incasso), 0) / maxNegozio) * 100}%` }} aria-hidden="true" />
                      </td>
                      <td className="num">{euro0.format(n(x.incasso))}</td>
                      <td className="num">{intero.format(n(x.scontrini))}</td>
                      <td className="num">{euro2.format(n(x.scontrini) ? n(x.lordo) / n(x.scontrini) : 0)}</td>
                      <td className="num">{perc.format(n(x.incasso) > 0 ? n(x.incasso_soci) / n(x.incasso) : 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="admin-vuoto">Nessuna vendita nel periodo.</p>}
          <p className="t-caption">Le casse si abbinano ai negozi con il «Codice gestionale» in <Link href="/admin/negozi">Negozi</Link> (es. «Cassa 1»).</p>
        </div>

        <div className="vendite-blocco">
          <h3 className="t-eyebrow">Scontrini per ora del giorno</h3>
          {oreAperte.length ? (
            <>
              <div className="vendite-ore" style={{ ["--colonne" as string]: oreAperte.length }}>
                {oreAperte.map((o) => (
                  <div key={o.ora} className="vendite-colonna" tabIndex={0} aria-label={`Dalle ${o.ora} alle ${o.ora + 1}: ${o.scontrini} scontrini`}>
                    <div className="vendite-pila" style={{ height: `${(o.scontrini / maxOra) * 100}%` }}>
                      {o.scontrini > 0 && <span className="vendite-pezzo vendite-pezzo--soci" style={{ flexGrow: 1 }} />}
                    </div>
                    <span className="vendite-tip" role="tooltip"><strong>Dalle {o.ora} alle {o.ora + 1}</strong><span>{intero.format(o.scontrini)} scontrini</span></span>
                    <span className="vendite-x" aria-hidden="true">{o.ora}</span>
                  </div>
                ))}
              </div>
              {oraTop.ora >= 0 && <p className="t-caption">L&apos;ora con più scontrini è dalle {oraTop.ora} alle {oraTop.ora + 1} ({intero.format(oraTop.scontrini)}).</p>}
            </>
          ) : <p className="admin-vuoto">{n(dati.senza_ora) ? "Nessuna vendita con l'ora nel periodo." : "Nessuna vendita nel periodo."}</p>}
          {n(dati.senza_ora) > 0 && (
            <p className="t-caption">{intero.format(n(dati.senza_ora))} scontrini sono arrivati senza l&apos;ora (file vendite di prima della colonna «Ora»): contano negli altri numeri ma non qui.</p>
          )}
        </div>
      </div>
    </section>
  );
}
