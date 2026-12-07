// Panoramica → Utilizzo app: quanti soci usano l'app, quanti si iscrivono o
// collegano la tessera, cosa guardano, da che dispositivo e in che lingua.
// Tutto calcolato in Supabase da admin_utilizzo_app: qui si disegna e basta.

import Link from "next/link";
import { LINGUE } from "@/lib/i18n/lingue";
import { Indicatore, PERIODI, tetto, type Periodo } from "./AndamentoVendite";

type Numeri = {
  attivi: number; aperture: number; giorni_socio: number; tessera: number; soci_tessera: number;
  installata: number; iscrizioni: number; collegate: number; buoni_riscattati: number; buoni_usati: number;
};
export type Utilizzo = {
  dal: string; al: string; giorni_periodo: number;
  oggi: { soci_attivi: number; con_app: number; attivi_30: number };
  totali: Numeri;
  precedente: Numeri;
  per_giorno: { giorno: string; attivi: number; iscrizioni: number; collegate: number }[];
  sezioni: { sezione: string; volte: number; soci: number }[];
  lingue: { lingua: string; soci: number }[];
  dispositivi: { dispositivo: string; soci: number }[];
  inizio_raccolta: string | null;
};

const intero = new Intl.NumberFormat("it-IT");
const decimale = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });
const perc = new Intl.NumberFormat("it-IT", { style: "percent", maximumFractionDigits: 0 });
const giornoBreve = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short", timeZone: "UTC" });
const giornoLungo = new Intl.DateTimeFormat("it-IT", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
const meseBreve = new Intl.DateTimeFormat("it-IT", { month: "short", year: "2-digit", timeZone: "UTC" });
const dataRoma = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Rome" });

const n = (v: unknown) => Number(v ?? 0);

const NOMI_SEZIONI: Record<string, string> = {
  home: "Home",
  tessera: "Tessera a schermo intero",
  offerte: "Offerte",
  offerte_tutte: "Tutte le offerte",
  punti: "Punti",
  scontrini: "Scontrini",
  premi: "Scheda premio",
  buoni: "Buoni",
  negozi: "Negozi",
  profilo: "Profilo",
};
const NOMI_DISPOSITIVI: Record<string, string> = { iphone: "iPhone / iPad", android: "Android", computer: "Computer", altro: "Altro" };
const nomeLingua = (c: string) => LINGUE.find((l) => l.codice === c)?.nome ?? "Non indicata";

type Colonna = { etichetta: string; titolo: string; a: number; b: number };

/** Per 12 mesi i giorni diventano mesi: soci attivi = media al giorno, nuovi = somma. */
function colonne(u: Utilizzo, periodo: Periodo) {
  const giorni = u.per_giorno.map((g) => {
    const d = new Date(`${g.giorno}T00:00:00Z`);
    return { k: g.giorno.slice(0, 7), d, attivi: n(g.attivi), iscrizioni: n(g.iscrizioni), collegate: n(g.collegate) };
  });
  if (periodo.giorni <= 90) {
    return {
      attivi: giorni.map<Colonna>((g) => ({ etichetta: giornoBreve.format(g.d), titolo: giornoLungo.format(g.d), a: g.attivi, b: 0 })),
      nuovi: giorni.map<Colonna>((g) => ({ etichetta: giornoBreve.format(g.d), titolo: giornoLungo.format(g.d), a: g.iscrizioni, b: g.collegate })),
    };
  }
  const mesi = new Map<string, { d: Date; attivi: number; giorni: number; iscrizioni: number; collegate: number }>();
  for (const g of giorni) {
    const m = mesi.get(g.k) ?? { d: new Date(`${g.k}-01T00:00:00Z`), attivi: 0, giorni: 0, iscrizioni: 0, collegate: 0 };
    m.attivi += g.attivi; m.giorni += 1; m.iscrizioni += g.iscrizioni; m.collegate += g.collegate;
    mesi.set(g.k, m);
  }
  const elenco = [...mesi.values()];
  return {
    attivi: elenco.map<Colonna>((m) => ({ etichetta: meseBreve.format(m.d), titolo: meseBreve.format(m.d), a: m.giorni ? m.attivi / m.giorni : 0, b: 0 })),
    nuovi: elenco.map<Colonna>((m) => ({ etichetta: meseBreve.format(m.d), titolo: meseBreve.format(m.d), a: m.iscrizioni, b: m.collegate })),
  };
}

/** Grafico a colonne (una serie, o due impilate) con lo stesso stile delle vendite. */
function Colonne({ dati, descrizione, nomeA, nomeB, formato }: {
  dati: Colonna[]; descrizione: string; nomeA: string; nomeB?: string; formato: (v: number) => string;
}) {
  const max = tetto(Math.max(0, ...dati.map((c) => c.a + c.b)));
  const ogni = Math.ceil(dati.length / 6);
  return (
    <div className="vendite-grafico" role="img" aria-label={`${descrizione}. I numeri sono anche nella tabella qui sotto.`}>
      <div className="vendite-assi" aria-hidden="true">
        <span>{formato(max)}</span>
        <span>{formato(max / 2)}</span>
        <span>0</span>
      </div>
      <div className="vendite-colonne" style={{ ["--colonne" as string]: dati.length }}>
        {dati.map((c, i) => {
          const tot = c.a + c.b;
          return (
            <div key={i} className="vendite-colonna" tabIndex={0}
              aria-label={`${c.titolo}: ${nomeA} ${formato(c.a)}${nomeB ? `, ${nomeB} ${formato(c.b)}` : ""}`}>
              <div className="vendite-pila" style={{ height: `${(tot / max) * 100}%` }}>
                {c.b > 0 && <span className="vendite-pezzo vendite-pezzo--altri" style={{ flexGrow: c.b }} />}
                {c.a > 0 && <span className="vendite-pezzo vendite-pezzo--soci" style={{ flexGrow: c.a }} />}
              </div>
              <span className="vendite-tip" role="tooltip">
                <strong>{c.titolo}</strong>
                <span>{nomeB && <i className="vendite-chip vendite-chip--soci" />}{nomeA} <b>{formato(c.a)}</b></span>
                {nomeB && <span><i className="vendite-chip vendite-chip--altri" />{nomeB} <b>{formato(c.b)}</b></span>}
              </span>
              <span className="vendite-x" aria-hidden="true">{i % ogni === 0 ? c.etichetta : ""}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Tabella con barretta orizzontale proporzionale al valore principale. */
function Classifica({ righe, colonne: intestazioni, vuoto }: {
  righe: { nome: string; valori: string[]; peso: number }[]; colonne: string[]; vuoto: string;
}) {
  if (!righe.length) return <p className="admin-vuoto">{vuoto}</p>;
  const max = Math.max(1, ...righe.map((r) => r.peso));
  return (
    <div className="admin-table-wrap">
      <table className="admin-table vendite-negozi">
        <thead><tr>{intestazioni.map((c, i) => <th key={c} className={i ? "num" : undefined}>{c}</th>)}</tr></thead>
        <tbody>
          {righe.map((r) => (
            <tr key={r.nome}>
              <td>
                <span className="vendite-negozio">{r.nome}</span>
                <span className="vendite-barretta" style={{ width: `${(r.peso / max) * 100}%` }} aria-hidden="true" />
              </td>
              {r.valori.map((v, i) => <td key={i} className="num">{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function UtilizzoApp({ dati, periodo, errore }: { dati: Utilizzo | null; periodo: Periodo; errore?: string }) {
  const scelta = (
    <nav className="vendite-periodi" aria-label="Periodo">
      {PERIODI.map((p) => (
        <Link key={p.chiave} href={p.chiave === "30" ? "/admin" : `/admin?periodo=${p.chiave}`}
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
        <h2 className="t-title">Utilizzo dell&apos;app</h2>
        {dati && (
          <p className="t-caption">
            Dal {dataRoma.format(new Date(`${dati.dal}T12:00:00Z`))} a oggi, confrontato con i {dati.giorni_periodo} giorni prima. Lo staff non viene contato.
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
          {errore ?? "Utilizzo non disponibile."} Serve l&apos;aggiornamento del database «utilizzo app»: va eseguito una volta nel SQL Editor di Supabase.
        </p>
      </section>
    );
  }

  const t = dati.totali;
  const p = dati.precedente;
  const o = dati.oggi;
  const media = (x: Numeri) => n(x.giorni_socio) / dati.giorni_periodo;
  const quotaInstallata = (x: Numeri) => (n(x.attivi) ? n(x.installata) / n(x.attivi) : 0);
  const nuovi = (x: Numeri) => n(x.iscrizioni) + n(x.collegate);
  const g = colonne(dati, periodo);
  const mensile = periodo.giorni > 90;
  const raccoltaDa = dati.inizio_raccolta ? new Date(`${dati.inizio_raccolta}T12:00:00Z`) : null;
  const raccoltaCorta = !raccoltaDa || dati.inizio_raccolta! > dati.dal;
  const attiviTot = Math.max(1, n(t.attivi));

  return (
    <section className="admin-card vendite">
      {testa}

      <div className="admin-stats">
        <div className="admin-stat">
          <span className="t-eyebrow">Soci con l&apos;app</span>
          <span className="admin-stat__valore">{intero.format(n(o.con_app))}</span>
          <span className="t-caption">
            <strong>{perc.format(n(o.soci_attivi) ? n(o.con_app) / n(o.soci_attivi) : 0)}</strong> dei {intero.format(n(o.soci_attivi))} soci attivi, oggi
          </span>
        </div>
        <Indicatore label="Hanno usato l'app" valore={intero.format(n(t.attivi))} ora={n(t.attivi)} prima={n(p.attivi)} />
        <Indicatore label="In media al giorno" valore={decimale.format(media(t))} ora={media(t)} prima={media(p)} />
        <Indicatore label="Nuovi sull'app" valore={intero.format(nuovi(t))} ora={nuovi(t)} prima={nuovi(p)} />
        <Indicatore label="Tessera mostrata" valore={intero.format(n(t.tessera))} ora={n(t.tessera)} prima={n(p.tessera)} />
        <Indicatore label="Dall'app installata" valore={perc.format(quotaInstallata(t))} ora={quotaInstallata(t)} prima={quotaInstallata(p)} nota="sulla quota del periodo prima" />
      </div>

      <ul className="vendite-note t-caption">
        {raccoltaCorta && (
          <li>
            {raccoltaDa
              ? <>L&apos;uso dell&apos;app (aperture, sezioni, tessera, lingue, dispositivi) si registra dal {dataRoma.format(raccoltaDa)}: prima di quella data i numeri sono a zero e i confronti col periodo prima non valgono ancora.</>
              : <>L&apos;uso dell&apos;app (aperture, sezioni, tessera, lingue, dispositivi) si registra da adesso: i numeri si riempiono man mano che i soci aprono l&apos;app.</>}
            {" "}Iscrizioni, tessere collegate e buoni invece hanno già tutto lo storico.
          </li>
        )}
        <li>
          {intero.format(n(o.attivi_30))} soci hanno aperto l&apos;app negli ultimi 30 giorni. Nel periodo: {intero.format(n(t.aperture))} aperture, tessera mostrata da {intero.format(n(t.soci_tessera))} soci diversi, {intero.format(n(t.buoni_riscattati))} buoni riscattati nell&apos;app e {intero.format(n(t.buoni_usati))} usati in cassa.
        </li>
      </ul>

      <div className="vendite-blocco">
        <h3 className="t-eyebrow">{mensile ? "Soci che usano l'app, media al giorno per mese" : "Soci che usano l'app ogni giorno"}</h3>
        <Colonne dati={g.attivi} nomeA={mensile ? "In media" : "Soci"} formato={(v) => (mensile ? decimale.format(v) : intero.format(Math.round(v)))}
          descrizione={mensile ? "Soci che hanno aperto l'app, media al giorno per ogni mese" : "Soci che hanno aperto l'app ogni giorno"} />
        <details className="vendite-tabella">
          <summary className="t-caption">Vedi i numeri in tabella</summary>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th>{mensile ? "Mese" : "Giorno"}</th><th className="num">{mensile ? "Media al giorno" : "Soci"}</th><th className="num">Iscritti dall&apos;app</th><th className="num">Tessere collegate</th></tr></thead>
              <tbody>
                {g.attivi.map((c, i) => ({ c, nuovo: g.nuovi[i] })).reverse().map(({ c, nuovo }, i) => (
                  <tr key={i}><td>{c.titolo}</td><td className="num">{mensile ? decimale.format(c.a) : intero.format(c.a)}</td><td className="num">{intero.format(nuovo.a)}</td><td className="num">{intero.format(nuovo.b)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>

      <div className="vendite-blocco">
        <div className="vendite-blocco__testa">
          <h3 className="t-eyebrow">Nuovi sull&apos;app {mensile ? "per mese" : "per giorno"}</h3>
          <ul className="vendite-legenda" aria-label="Legenda">
            <li><span className="vendite-chip vendite-chip--soci" />Iscritti dall&apos;app</li>
            <li><span className="vendite-chip vendite-chip--altri" />Tessera già esistente collegata</li>
          </ul>
        </div>
        <Colonne dati={g.nuovi} nomeA="Iscritti dall'app" nomeB="Tessere collegate" formato={(v) => intero.format(Math.round(v))}
          descrizione={`Nuovi sull'app ${mensile ? "per mese" : "per giorno"}: iscritti dall'app e soci con tessera che hanno collegato l'app`} />
        <p className="t-caption">
          Nel periodo {intero.format(n(t.iscrizioni))} nuovi iscritti dall&apos;app e {intero.format(n(t.collegate))} soci con tessera che hanno attivato l&apos;app. Conta il giorno del primo accesso.
        </p>
      </div>

      <div className="admin-cols">
        <div className="vendite-blocco">
          <h3 className="t-eyebrow">Sezioni più guardate</h3>
          <Classifica colonne={["Sezione", "Volte", "Soci"]} vuoto="Ancora nessuna visita registrata nel periodo."
            righe={dati.sezioni.map((s) => ({ nome: NOMI_SEZIONI[s.sezione] ?? s.sezione, peso: n(s.volte), valori: [intero.format(n(s.volte)), intero.format(n(s.soci))] }))} />
          <p className="t-caption">«Volte» conta ogni pagina aperta; «Soci» quante persone diverse l&apos;hanno aperta almeno una volta.</p>
        </div>

        <div className="vendite-blocco">
          <h3 className="t-eyebrow">Dispositivi</h3>
          <Classifica colonne={["Dispositivo", "Soci", "Quota"]} vuoto="Ancora nessun dato nel periodo."
            righe={dati.dispositivi.map((d) => ({ nome: NOMI_DISPOSITIVI[d.dispositivo] ?? d.dispositivo, peso: n(d.soci), valori: [intero.format(n(d.soci)), perc.format(n(d.soci) / attiviTot)] }))} />
          <h3 className="t-eyebrow">Lingue</h3>
          <Classifica colonne={["Lingua", "Soci", "Quota"]} vuoto="Ancora nessun dato nel periodo."
            righe={dati.lingue.map((l) => ({ nome: nomeLingua(l.lingua), peso: n(l.soci), valori: [intero.format(n(l.soci)), perc.format(n(l.soci) / attiviTot)] }))} />
          <p className="t-caption">Per ogni socio contano il dispositivo e la lingua dell&apos;ultimo giorno in cui ha usato l&apos;app.</p>
        </div>
      </div>
    </section>
  );
}
