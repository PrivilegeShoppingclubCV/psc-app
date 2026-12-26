"use client";

// Admin → Crea newsletter: un solo percorso per prodotti, foto, loghi e slide.
// 1. Prodotti: dalla lista con i filtri, oppure incollando gli EAN.
// 2. Foto: chi ce l'ha già sul sito viene saltato; per gli altri si cerca la foto di partenza sul web
//    e si genera la foto ambientata. Ogni foto va approvata prima di finire sul sito.
// 3. Loghi: presi dalla libreria del sito; si caricano solo quelli che mancano.
// 4. Controllo: tutto in una schermata.
// 5. Slide: l'editor della newsletter, con foto, logo e prezzi già al loro posto.
// Il lavoro si salva da solo in questo browser. Le chiavi (fal, FTP, Brave) le usa solo il server.

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { leggi, salva } from "@/lib/newsletter/archivio";
import { slugBrand, trovaLogo, urlLogo, type LogoBrand } from "@/lib/newsletter/brand";
import { euro, prezziSlide } from "@/lib/newsletter/prezzi";
import { completamento, type FotoLavoro, type Lavoro, type ProdottoNL } from "@/lib/newsletter/tipi";
import { TAGLIO_BASE, ZOOM_MAX, eTaglioBase, rettangoloTaglio, taglioValido, type Taglio } from "@/lib/newsletter/taglio";
import { cercaProdottiNewsletter, prodottiPerEan, riempiProdotti, salvaBozza, salvaTettoFoto, type Filtri } from "./azioni";
import type { SlideIniziale } from "@/components/admin/newsletter/EditorSlide";
import "./crea-newsletter.css";

const EditorSlide = dynamic(() => import("@/components/admin/newsletter/EditorSlide"), {
  ssr: false,
  loading: () => <div className="cn-editor-carica">Apro l&apos;editor delle slide…</div>,
});

const PASSI = ["Prodotti", "Foto", "Loghi", "Controllo", "Slide"] as const;

type Stato = {
  fal: boolean;
  ftpMancanti: string[];
  ricerca: string | null;
  fotoBase: string;
  spesa: { spesa: number; foto: number; tetto: number; costo: number } | null;
  modelliArtDirector: { id: string; label: string }[];
  defaultArtDirector: string;
  modelliImmagine: string[];
  defaultImmagine: string;
};

const ETICHETTE_IMMAGINE: Record<string, string> = {
  "fal-ai/nano-banana-2/edit": "Nano Banana 2 · 2K",
  "google/nano-banana-3/edit": "Nano Banana 3 · 2K",
  "fal-ai/nano-banana-pro/edit": "Nano Banana Pro · 2K",
  "fal-ai/nano-banana/edit": "Nano Banana (prima versione)",
  "bytedance/seedream/v5/pro/edit": "Seedream 5.0 Pro · 2K",
  "fal-ai/flux-2-pro/edit": "FLUX.2 Pro · 2K",
};

function lavoroNuovo(): Lavoro {
  const ora = new Date().toISOString();
  return { versione: 1, creatoIl: ora, aggiornatoIl: ora, passo: 0, prodotti: [], foto: {}, logoScelto: {}, dataNewsletter: "" };
}

/** Dopo una ricarica, quello che era a metà torna a uno stato fermo. */
function ripulisci(l: Lavoro): Lavoro {
  const foto: Record<string, FotoLavoro> = {};
  for (const [ean, f] of Object.entries(l.foto ?? {})) {
    let stato = f.stato;
    if (stato === "in_coda" || stato === "cerco" || stato === "genero") stato = f.falUrl ? "da_approvare" : "manca";
    if (stato === "carico") stato = "da_approvare";
    if (stato === "da_controllare") stato = "manca";
    foto[ean] = { ...f, stato };
  }
  return { ...lavoroNuovo(), ...l, foto, passo: Math.min(l.passo ?? 0, 3) };
}

async function json<T>(r: Response): Promise<T> {
  const d = (await r.json().catch(() => ({}))) as T & { message?: string };
  if (!r.ok) throw Object.assign(new Error(d.message || `Errore ${r.status}`), { status: r.status });
  return d;
}

/** Foto di partenza rimpicciolita (max 1600 px, JPEG) per stare sotto il limite di 4,5 MB. */
async function comprimi(src: string, lato = 1600): Promise<string> {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("Non riesco a leggere la foto di partenza"));
    i.src = src;
  });
  const k = Math.min(1, lato / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.88);
}

function fileComeDataUrl(f: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("Lettura del file non riuscita"));
    r.readAsDataURL(f);
  });
}

function immagineDaAppunti(e: React.ClipboardEvent): File | null {
  for (const item of Array.from(e.clipboardData?.items ?? [])) {
    if (item.type.startsWith("image/")) return item.getAsFile();
  }
  return null;
}

/** C'è la foto sul sito? Con un <img>: niente CORS. */
function esisteSulSito(url: string) {
  return new Promise<boolean>((res) => {
    const i = new Image();
    i.onload = () => res(true);
    i.onerror = () => res(false);
    i.src = `${url}${url.includes("?") ? "&" : "?"}v=${Date.now()}`;
  });
}

function testoProdotto(p: ProdottoNL) {
  return [
    `${[p.marca, p.descrizione].filter(Boolean).join(" ")}.`,
    p.colore ? `Colore: ${p.colore}.` : "",
    p.taglia ? `Misura: ${p.taglia}.` : "",
    p.categoria ? `Categoria: ${p.categoria}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const STATI: Record<FotoLavoro["stato"], string> = {
  da_controllare: "Controllo…",
  sul_sito: "Già sul sito",
  manca: "Da fare",
  in_coda: "In coda",
  cerco: "Cerco la foto di partenza…",
  genero: "Genero…",
  da_approvare: "Da approvare",
  carico: "Carico sul sito…",
  caricata: "Approvata e sul sito",
  errore: "Errore",
};

export type BozzaNL = {
  id: string;
  data_uscita: string;
  stato: "bozza" | "pronta";
  lavoro: Partial<Lavoro> | null;
  slide: unknown;
};

/** Il lavoro da mettere nel database: senza le foto di partenza (pesanti), che restano in questo browser. */
function perDatabase(l: Lavoro): Lavoro {
  const foto: Record<string, FotoLavoro> = {};
  for (const [ean, f] of Object.entries(l.foto)) {
    const { partenza: _p, ...resto } = f;
    void _p;
    foto[ean] = resto;
  }
  return { ...l, foto };
}

export function CreaNewsletter({ bozza, date }: { bozza: BozzaNL; date: { data: string; prodotti: number }[] }) {
  const [lavoro, setLavoro] = useState<Lavoro>(() =>
    ripulisci({ ...lavoroNuovo(), ...(bozza.lavoro ?? {}), dataNewsletter: bozza.data_uscita } as Lavoro),
  );
  const [pronta, setPronta] = useState(bozza.stato === "pronta");
  const [pronto, setPronto] = useState(false);
  const [salvataggio, setSalvataggio] = useState("");
  const [stato, setStato] = useState<Stato | null>(null);
  const [erroreStato, setErroreStato] = useState("");
  const [editorAperto, setEditorAperto] = useState(false);
  const lavoroRef = useRef(lavoro);
  lavoroRef.current = lavoro;
  const chiavePartenze = `partenze:${bozza.id}`;

  // Le foto di partenza di questa newsletter stanno in questo browser.
  useEffect(() => {
    leggi<Record<string, { partenza: string; fonte?: string }>>(chiavePartenze).then((p) => {
      if (p)
        setLavoro((l) => {
          const foto = { ...l.foto };
          for (const [ean, x] of Object.entries(p)) if (foto[ean] && !foto[ean].partenza) foto[ean] = { ...foto[ean], partenza: x.partenza, fontePartenza: foto[ean].fontePartenza ?? x.fonte };
          return { ...l, foto };
        });
      setPronto(true);
    });
    fetch("/api/admin/newsletter/stato", { cache: "no-store" })
      .then((r) => json<Stato>(r))
      .then(setStato)
      .catch((e) => setErroreStato(e.message));
  }, [chiavePartenze]);

  // Salvataggio automatico nel database (un secondo e mezzo dopo l'ultima modifica).
  const perc = completamento(lavoro, pronta);
  useEffect(() => {
    if (!pronto) return;
    setSalvataggio("Modifiche da salvare…");
    const t = window.setTimeout(async () => {
      const partenze: Record<string, { partenza: string; fonte?: string }> = {};
      for (const [ean, f] of Object.entries(lavoro.foto)) if (f.partenza) partenze[ean] = { partenza: f.partenza, fonte: f.fontePartenza };
      salva(chiavePartenze, partenze);
      const r = await salvaBozza(bozza.id, {
        lavoro: perDatabase(lavoro),
        dataUscita: lavoro.dataNewsletter,
        completamento: perc,
        prodotti: lavoro.prodotti.length,
        stato: pronta ? "pronta" : "bozza",
      });
      setSalvataggio(r.ok ? `Salvata alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : `Non salvata: ${r.errore}`);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [lavoro, pronto, pronta, perc, bozza.id, chiavePartenze]);

  const aggiorna = useCallback((fn: (l: Lavoro) => Lavoro) => setLavoro((l) => fn(l)), []);
  const setFoto = useCallback(
    (ean: string, patch: Partial<FotoLavoro>) =>
      setLavoro((l) => ({ ...l, foto: { ...l.foto, [ean]: { ...(l.foto[ean] ?? { stato: "manca" }), ...patch } } })),
    [],
  );
  const segnaLoghi = useCallback(
    (n: number) => setLavoro((l) => (l.loghiOk === n ? l : { ...l, loghiOk: n })),
    [],
  );
  const vaiA = (passo: number) => {
    aggiorna((l) => ({ ...l, passo }));
    if (passo === 4) setEditorAperto(true);
    window.scrollTo({ top: 0 });
  };

  if (!pronto) return <p className="admin-vuoto">Apro la newsletter…</p>;

  return (
    <div className="cn">
      <div className="cn-testa">
        <Link href="/admin/newsletter" className="psc-btn psc-btn--ghost admin-btn--small">← Tutte le newsletter</Link>
        <div className="cn-progresso" title={`Completata al ${perc}%`}>
          <div className="cn-progresso__barra"><span style={{ width: `${perc}%` }} /></div>
          <span className="t-caption">{perc}% · {salvataggio || "Salvata"}</span>
        </div>
        <label className="cn-pronta">
          <input type="checkbox" checked={pronta} onChange={(e) => setPronta(e.target.checked)} /> Pronta per l&apos;uscita
        </label>
      </div>

      <ol className="cn-passi" aria-label="Passaggi">
        {PASSI.map((nome, i) => (
          <li key={nome}>
            <button
              type="button"
              className={i === lavoro.passo ? "is-active" : undefined}
              disabled={i > 0 && lavoro.prodotti.length === 0}
              onClick={() => vaiA(i)}
            >
              <span>{i + 1}</span> {nome}
            </button>
          </li>
        ))}
      </ol>

      <Configurazione stato={stato} errore={erroreStato} />

      {lavoro.passo === 0 && <PassoProdotti lavoro={lavoro} aggiorna={aggiorna} date={date} avanti={() => vaiA(1)} />}
      {lavoro.passo === 1 && (
        <PassoFoto lavoro={lavoro} lavoroRef={lavoroRef} setFoto={setFoto} stato={stato} setStato={setStato} avanti={() => vaiA(2)} />
      )}
      {lavoro.passo === 2 && <PassoLoghi lavoro={lavoro} aggiorna={aggiorna} segnaLoghi={segnaLoghi} avanti={() => vaiA(3)} />}
      {lavoro.passo >= 3 && (
        <PassoControllo lavoro={lavoro} aggiorna={aggiorna} segnaLoghi={segnaLoghi} fotoBase={stato?.fotoBase} indietro={vaiA} avanti={() => vaiA(4)} />
      )}
      {editorAperto && (
        <EditorAperto
          lavoro={lavoro}
          bozza={bozza}
          onSlideCreate={() => setLavoro((l) => (l.slideCreate ? l : { ...l, slideCreate: true }))}
          onChiudi={() => {
            setEditorAperto(false);
            aggiorna((l) => ({ ...l, passo: 3 }));
          }}
        />
      )}
    </div>
  );
}

// ─── Cosa manca su Vercel ─────────────────────────────────────────────────────

function Configurazione({ stato, errore }: { stato: Stato | null; errore: string }) {
  if (errore) return <p className="notice notice--errore">{errore}</p>;
  if (!stato) return null;
  const mancano: string[] = [];
  if (!stato.fal) mancano.push("FAL_KEY (generazione foto)");
  if (stato.ftpMancanti.length) mancano.push(`${stato.ftpMancanti.join(", ")} (caricamento sul sito e loghi)`);
  if (!stato.ricerca) mancano.push("BRAVE_API_KEY (ricerca della foto di partenza dall'EAN: senza, la foto la incolli tu)");
  if (!stato.spesa) mancano.push("il file SQL crea-newsletter.sql su Supabase (tetto di spesa)");
  if (!mancano.length) return null;
  return (
    <div className="notice cn-config">
      <strong>Da completare prima di usarlo tutto:</strong>
      <ul>
        {mancano.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
      <span className="t-caption">Le variabili si aggiungono su Vercel → progetto psc-app → Settings → Environment Variables, poi si rifà il deploy.</span>
    </div>
  );
}

// ─── 1. Prodotti ──────────────────────────────────────────────────────────────

const FILTRI_PRODOTTI = [
  { value: "disponibili", label: "Disponibili" },
  { value: "senza_foto", label: "Disponibili senza foto" },
  { value: "con_foto", label: "Disponibili con foto" },
  { value: "tutti", label: "Tutti, anche esauriti" },
];
const CRITERI = [
  { value: "punteggio", label: "Punteggio (prima in newsletter)" },
  { value: "scadenza", label: "Scadenza più vicina" },
  { value: "valore", label: "Valore fermo più alto" },
];
const ORDINI = [
  { value: "valore", label: "Valore fermo più alto" },
  { value: "scadenza", label: "Scadenza più vicina" },
  { value: "pezzi", label: "Più pezzi" },
  { value: "arrivi", label: "Ultimi arrivi" },
];

function PassoProdotti({
  lavoro,
  aggiorna,
  date,
  avanti,
}: {
  lavoro: Lavoro;
  aggiorna: (fn: (l: Lavoro) => Lavoro) => void;
  date: { data: string; prodotti: number }[];
  avanti: () => void;
}) {
  const [filtri, setFiltri] = useState<Filtri>({ cerca: "", filtro: "disponibili", newsletter: "", ordine: "valore", limite: 50 });
  const [risultati, setRisultati] = useState<ProdottoNL[] | null>(null);
  const [totale, setTotale] = useState(0);
  const [msg, setMsg] = useState("");
  const [cercando, setCercando] = useState(false);
  const [ean, setEan] = useState("");
  const [fino, setFino] = useState(10);
  const [criterio, setCriterio] = useState("punteggio");

  const scelti = new Set(lavoro.prodotti.map((p) => p.ean));
  const aggiungi = (lista: ProdottoNL[]) =>
    aggiorna((l) => {
      const gia = new Set(l.prodotti.map((p) => p.ean));
      const nuovi = lista.filter((p) => !gia.has(p.ean));
      return { ...l, prodotti: [...l.prodotti, ...nuovi] };
    });
  const togli = (e: string) => aggiorna((l) => ({ ...l, prodotti: l.prodotti.filter((p) => p.ean !== e) }));
  const sposta = (i: number, d: number) =>
    aggiorna((l) => {
      const arr = [...l.prodotti];
      const j = i + d;
      if (j < 0 || j >= arr.length) return l;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      return { ...l, prodotti: arr };
    });

  const cerca = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setCercando(true);
    setMsg("");
    const r = await cercaProdottiNewsletter(filtri);
    setCercando(false);
    if (r.errore) setMsg(r.errore);
    setRisultati(r.prodotti);
    setTotale(r.totale);
  };

  const daEan = async () => {
    setCercando(true);
    const r = await prodottiPerEan(ean);
    setCercando(false);
    if (r.errore) return setMsg(r.errore);
    aggiungi(r.prodotti);
    setMsg(
      `${r.prodotti.length} prodotti aggiunti${r.mancanti.length ? `. Non trovati nel magazzino: ${r.mancanti.join(", ")}` : ""}.`,
    );
    if (!r.mancanti.length) setEan("");
    else setEan(r.mancanti.join("\n"));
  };

  const riempi = async () => {
    const mancano = fino - lavoro.prodotti.length;
    if (mancano <= 0) return setMsg(`Ci sono già ${lavoro.prodotti.length} prodotti.`);
    setCercando(true);
    const r = await riempiProdotti(criterio, mancano, lavoro.prodotti.map((p) => p.ean));
    setCercando(false);
    if (r.errore) return setMsg(r.errore);
    aggiungi(r.prodotti);
    setMsg(`Aggiunti ${r.prodotti.length} prodotti per ${CRITERI.find((c) => c.value === criterio)?.label.toLowerCase()}.`);
  };

  return (
    <>
      <section className="admin-card">
        <h2 className="t-title">Scegli i prodotti</h2>
        <div className="cn-riempi">
          <span>Riempi fino a</span>
          <input type="number" min={1} max={100} className="psc-field__input admin-input--small" value={fino} onChange={(e) => setFino(Number(e.target.value) || 0)} aria-label="Quanti prodotti in tutto" />
          <span>prodotti con</span>
          <select className="psc-field__input admin-input--small" value={criterio} onChange={(e) => setCriterio(e.target.value)} aria-label="Come scegliere i prodotti">
            {CRITERI.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" disabled={cercando || fino <= lavoro.prodotti.length} onClick={riempi}>
            Riempi ({Math.max(0, fino - lavoro.prodotti.length)})
          </button>
          <span className="t-caption">Aggiunge solo prodotti disponibili e non ancora scelti. Il punteggio è quello della vetrina: valore fermo spinto dalla scadenza vicina.</span>
        </div>
        <form className="cn-filtri" onSubmit={cerca}>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-cerca">Cerca</label>
            <input id="cn-cerca" type="search" className="psc-field__input" value={filtri.cerca} placeholder="EAN, marca, descrizione, categoria" onChange={(e) => setFiltri({ ...filtri, cerca: e.target.value })} />
          </div>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-filtro">Quali</label>
            <select id="cn-filtro" className="psc-field__input" value={filtri.filtro} onChange={(e) => setFiltri({ ...filtri, filtro: e.target.value })}>
              {FILTRI_PRODOTTI.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
          </div>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-nl">Newsletter del file</label>
            <select id="cn-nl" className="psc-field__input" value={filtri.newsletter} onChange={(e) => setFiltri({ ...filtri, newsletter: e.target.value })}>
              <option value="">Tutte</option>
              {date.map((d) => <option key={d.data} value={d.data}>{d.data.split("-").reverse().join("/")} ({d.prodotti})</option>)}
            </select>
          </div>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-ordine">Ordine</label>
            <select id="cn-ordine" className="psc-field__input" value={filtri.ordine} onChange={(e) => setFiltri({ ...filtri, ordine: e.target.value })}>
              {ORDINI.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-limite">Quanti</label>
            <select id="cn-limite" className="psc-field__input" value={filtri.limite} onChange={(e) => setFiltri({ ...filtri, limite: Number(e.target.value) })}>
              {[20, 50, 100, 200, 500].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <button type="submit" className="psc-btn psc-btn--primary" disabled={cercando}>{cercando ? "Cerco…" : "Cerca"}</button>
        </form>

        <details className="cn-ean">
          <summary>Oppure incolla gli EAN</summary>
          <textarea className="psc-field__input admin-textarea" rows={4} value={ean} onChange={(e) => setEan(e.target.value)} placeholder={"8025021222134\n8058664140398"} />
          <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" disabled={!ean.trim() || cercando} onClick={daEan}>Aggiungi questi EAN</button>
        </details>
        {msg && <p className="t-caption">{msg}</p>}

        {risultati && (
          <>
            <div className="admin-azioni">
              <p className="t-caption">{risultati.length} di {totale} prodotti</p>
              <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" disabled={!risultati.some((p) => !scelti.has(p.ean))} onClick={() => aggiungi(risultati)}>
                Aggiungi tutti quelli mostrati
              </button>
            </div>
            <div className="admin-table-wrap">
              <table className="admin-table cn-tabella">
                <thead>
                  <tr><th></th><th>Prodotto</th><th>EAN</th><th>Pezzi</th><th>Valore fermo</th><th>Prezzo</th><th>Foto</th></tr>
                </thead>
                <tbody>
                  {risultati.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <input type="checkbox" checked={scelti.has(p.ean)} aria-label={`Scegli ${p.descrizione}`} onChange={(e) => (e.target.checked ? aggiungi([p]) : togli(p.ean))} />
                      </td>
                      <td><strong>{p.marca}</strong> {p.descrizione}{p.colore ? ` · ${p.colore}` : ""}</td>
                      <td className="cn-mono">{p.ean}</td>
                      <td>{p.disponibilita}</td>
                      <td>{euro(p.valore_fermo)}</td>
                      <td>{euro(prezziSlide(p).prezzo)}{p.prezzo_promo != null ? " (promo)" : ""}</td>
                      <td>{p.immagine_path ? "sì" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="admin-card">
        <div className="admin-azioni">
          <h2 className="t-title">Nella newsletter ({lavoro.prodotti.length})</h2>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-data">Data di uscita</label>
            <input id="cn-data" type="date" className="psc-field__input" value={lavoro.dataNewsletter} onChange={(e) => e.target.value && aggiorna((l) => ({ ...l, dataNewsletter: e.target.value }))} />
          </div>
        </div>
        {lavoro.prodotti.length === 0 ? (
          <p className="admin-vuoto">Spunta i prodotti qui sopra o incolla gli EAN. L&apos;ordine qui è l&apos;ordine delle slide.</p>
        ) : (
          <ol className="cn-scelti">
            {lavoro.prodotti.map((p, i) => (
              <li key={p.ean}>
                <span className="cn-scelti__n">{i + 1}</span>
                <span className="cn-scelti__nome"><strong>{p.marca}</strong> {p.descrizione} <span className="cn-mono t-caption">{p.ean}</span></span>
                <span className="cn-scelti__azioni">
                  <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={i === 0} onClick={() => sposta(i, -1)} aria-label="Sposta su">↑</button>
                  <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={i === lavoro.prodotti.length - 1} onClick={() => sposta(i, 1)} aria-label="Sposta giù">↓</button>
                  <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" onClick={() => togli(p.ean)}>Togli</button>
                </span>
              </li>
            ))}
          </ol>
        )}
        <button type="button" className="psc-btn psc-btn--primary" disabled={!lavoro.prodotti.length} onClick={avanti}>
          Avanti: foto →
        </button>
      </section>
    </>
  );
}

// ─── 2. Foto ──────────────────────────────────────────────────────────────────

/**
 * Anteprima del taglio verticale 4:5 per l'app, con zoom e spostamento (anche trascinando).
 * La foto 2K resta intera: il taglio lo fa il server al caricamento, con lo stesso calcolo.
 */
function TaglioVerticale({ src, taglio, disabilitato, onCambia }: { src: string; taglio: Taglio; disabilitato: boolean; onCambia: (t: Taglio) => void }) {
  const [dim, setDim] = useState<{ w: number; h: number } | null>(null);
  const trascina = useRef<{ px: number; py: number; t: Taglio } | null>(null);
  const L = 140;
  const A = 175;
  const r = dim ? rettangoloTaglio(dim.w, dim.h, taglio) : null;
  const scala = r ? L / r.width : 1;
  const cambia = (parz: Partial<Taglio>) => onCambia(taglioValido({ ...taglio, ...parz }));
  return (
    <div className="cn-taglio">
      <div
        className="cn-taglio__box"
        style={{ width: L, height: A, cursor: disabilitato ? "default" : "grab" }}
        onPointerDown={(e) => {
          if (disabilitato || !dim) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          trascina.current = { px: e.clientX, py: e.clientY, t: taglio };
        }}
        onPointerMove={(e) => {
          const d = trascina.current;
          if (!d || !dim) return;
          const base = rettangoloTaglio(dim.w, dim.h, d.t);
          const liberoX = (dim.w - base.width) / 2;
          const liberoY = (dim.h - base.height) / 2;
          const s = L / base.width;
          // Trascino la foto: verso destra = taglio verso sinistra.
          onCambia(taglioValido({
            ...d.t,
            x: liberoX > 0 ? d.t.x - (e.clientX - d.px) / s / liberoX : 0,
            y: liberoY > 0 ? d.t.y - (e.clientY - d.py) / s / liberoY : 0,
          }));
        }}
        onPointerUp={() => (trascina.current = null)}
        onPointerCancel={() => (trascina.current = null)}
      >
        <img
          src={src}
          alt="Taglio verticale"
          draggable={false}
          onLoad={(e) => setDim({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={r && dim ? { width: dim.w * scala, height: dim.h * scala, left: -r.left * scala, top: -r.top * scala } : { width: "100%", height: "100%", objectFit: "cover" }}
        />
      </div>
      {!disabilitato && (
        <div className="cn-taglio__comandi">
          <label>
            Zoom {taglio.zoom.toFixed(1)}×
            <input type="range" min={1} max={ZOOM_MAX} step={0.05} value={taglio.zoom} onChange={(e) => cambia({ zoom: Number(e.target.value) })} />
          </label>
          <label>
            ↔
            <input type="range" min={-1} max={1} step={0.01} value={taglio.x} onChange={(e) => cambia({ x: Number(e.target.value) })} />
          </label>
          <label>
            ↕
            <input type="range" min={-1} max={1} step={0.01} value={taglio.y} onChange={(e) => cambia({ y: Number(e.target.value) })} />
          </label>
          {!eTaglioBase(taglio) && (
            <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" onClick={() => onCambia(TAGLIO_BASE)}>Rimetti al centro</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Ricerca manuale: Google Immagini con marca e descrizione (l'EAN da solo spesso non trova immagini). */
function urlGoogleImmagini(p: ProdottoNL) {
  const q = [p.marca, p.descrizione].filter(Boolean).join(" ").trim() || p.ean;
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}

function PassoFoto({
  lavoro,
  lavoroRef,
  setFoto,
  stato,
  setStato,
  avanti,
}: {
  lavoro: Lavoro;
  lavoroRef: React.RefObject<Lavoro>;
  setFoto: (ean: string, patch: Partial<FotoLavoro>) => void;
  stato: Stato | null;
  setStato: (s: Stato) => void;
  avanti: () => void;
}) {
  const fotoBase = stato?.fotoBase || (process.env.NEXT_PUBLIC_FOTO_SITO_URL ?? "https://www.privilegeshoppingclub.it/foto-prodotti").replace(/\/+$/, "");
  const [inCorso, setInCorso] = useState(false);
  const ferma = useRef(false);
  const [llm, setLlm] = useState("");
  const [modello, setModello] = useState("");
  const [tetto, setTetto] = useState("");
  const [msgTetto, setMsgTetto] = useState("");
  const [controllo, setControllo] = useState(0);
  const codaCarica = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (stato) {
      setLlm((v) => v || stato.defaultArtDirector);
      setModello((v) => v || stato.defaultImmagine);
      if (stato.spesa) setTetto((v) => v || String(stato.spesa!.tetto).replace(".", ","));
    }
  }, [stato]);

  // Quali hanno già la foto sul sito: si saltano.
  useEffect(() => {
    let vivo = true;
    (async () => {
      for (const p of lavoroRef.current.prodotti) {
        const f = lavoroRef.current.foto[p.ean];
        if (f && f.stato !== "manca" && f.stato !== "sul_sito") continue;
        const c = await esisteSulSito(`${fotoBase}/${p.ean}.png`);
        if (!vivo) return;
        const ora = lavoroRef.current.foto[p.ean];
        if (ora && ora.stato !== "manca" && ora.stato !== "sul_sito") continue;
        setFoto(p.ean, { stato: c && !ora?.rifai ? "sul_sito" : "manca" });
      }
    })();
    return () => {
      vivo = false;
    };
  }, [fotoBase, controllo, lavoroRef, setFoto]);

  const aggiornaSpesa = (s: Stato["spesa"]) => {
    if (stato && s) setStato({ ...stato, spesa: s });
  };

  /** Cerca la foto di partenza sul web dall'EAN. */
  const cercaPartenza = async (p: ProdottoNL): Promise<boolean> => {
    setFoto(p.ean, { stato: "cerco", messaggio: undefined });
    try {
      const d = await json<{ trovata: boolean; immagine?: string; fonte?: string; message?: string }>(
        await fetch("/api/admin/newsletter/cerca-foto", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ean: p.ean, marca: p.marca, descrizione: p.descrizione }),
        }),
      );
      if (d.trovata && d.immagine) {
        setFoto(p.ean, { stato: "manca", partenza: await comprimi(d.immagine), fontePartenza: d.fonte });
        return true;
      }
      setFoto(p.ean, { stato: "errore", messaggio: `${d.message || "Foto di partenza non trovata"}: cercala con Google e incollala (Ctrl+V sulla riga), oppure caricala.` });
    } catch (e) {
      setFoto(p.ean, { stato: "errore", messaggio: (e as Error).message });
    }
    return false;
  };

  const generaUna = async (p: ProdottoNL) => {
    let f = lavoroRef.current.foto[p.ean];
    if (!f?.partenza) {
      if (!stato?.ricerca) {
        setFoto(p.ean, { stato: "errore", messaggio: "Manca la foto di partenza: cercala con Google e incollala (Ctrl+V sulla riga), oppure caricala." });
        return;
      }
      if (!(await cercaPartenza(p))) return;
      f = lavoroRef.current.foto[p.ean];
      // lo stato si aggiorna al render successivo: aspetto che la foto ci sia
      for (let i = 0; i < 20 && !lavoroRef.current.foto[p.ean]?.partenza; i++) await new Promise((r) => setTimeout(r, 50));
      f = lavoroRef.current.foto[p.ean];
    }
    if (!f?.partenza) return;
    setFoto(p.ean, { stato: "genero", messaggio: undefined });
    try {
      const d = await json<{ url: string; prompt: string; generationId: number | null; spesa: Stato["spesa"] }>(
        await fetch("/api/admin/newsletter/genera", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ean: p.ean,
            imageDataUrl: f.partenza,
            productText: testoProdotto(p),
            nota: f.nota ?? "",
            llmModel: llm,
            imageModel: modello,
            sovrascritta: !!f.rifai,
          }),
        }),
      );
      aggiornaSpesa(d.spesa);
      setFoto(p.ean, { stato: "da_approvare", falUrl: d.url, generationId: d.generationId, prompt: d.prompt });
    } catch (e) {
      const err = e as Error & { status?: number };
      setFoto(p.ean, { stato: "errore", messaggio: err.message });
      if (err.status === 429) ferma.current = true; // tetto di spesa raggiunto
    }
  };

  const generaTutte = async (lista: ProdottoNL[]) => {
    if (!lista.length) return;
    ferma.current = false;
    setInCorso(true);
    for (const p of lista) setFoto(p.ean, { stato: "in_coda", messaggio: undefined });
    for (const p of lista) {
      if (ferma.current) break;
      await generaUna(p);
    }
    for (const p of lista) if (lavoroRef.current.foto[p.ean]?.stato === "in_coda") setFoto(p.ean, { stato: "manca" });
    setInCorso(false);
  };

  /** Una foto alla volta verso il sito: Aruba si blocca con più invii insieme. Un 504 si riprova una volta. */
  const approva = (p: ProdottoNL) => {
    const f = lavoroRef.current.foto[p.ean];
    if (!f?.falUrl) return;
    setFoto(p.ean, { stato: "carico", messaggio: undefined });
    const invio = async () => {
      const una = () =>
        fetch("/api/admin/newsletter/carica", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ean: p.ean, sourceUrl: f.falUrl, generationId: f.generationId, taglio: f.taglio ?? TAGLIO_BASE }),
        }).then((r) => json<{ url: string; inApp: boolean | null }>(r));
      try {
        let d;
        try {
          d = await una();
        } catch (e) {
          if ((e as { status?: number }).status !== 504) throw e;
          d = await una();
        }
        setFoto(p.ean, {
          stato: "caricata",
          rifai: false,
          messaggio: d.inApp === false ? "Sul sito, ma nessun prodotto dell'app con questo EAN" : undefined,
        });
      } catch (e) {
        setFoto(p.ean, { stato: "da_approvare", messaggio: `Caricamento non riuscito: ${(e as Error).message}` });
      }
    };
    const next = codaCarica.current.then(invio, invio);
    codaCarica.current = next.catch(() => {});
  };

  const partenzaDaFile = async (ean: string, file: Blob | null) => {
    if (!file) return;
    try {
      setFoto(ean, { partenza: await comprimi(await fileComeDataUrl(file)), fontePartenza: "caricata da te", stato: lavoroRef.current.foto[ean]?.stato === "errore" ? "manca" : lavoroRef.current.foto[ean]?.stato, messaggio: undefined });
    } catch (e) {
      setFoto(ean, { messaggio: (e as Error).message });
    }
  };

  const salvaTetto = async () => {
    setMsgTetto("");
    const r = await salvaTettoFoto(Number(tetto.replace(",", ".")));
    if (!r.ok) return setMsgTetto(r.errore ?? "Non salvato");
    setMsgTetto("Tetto salvato");
    if (stato?.spesa) setStato({ ...stato, spesa: { ...stato.spesa, tetto: Number(tetto.replace(",", ".")) } });
  };

  const prodotti = lavoro.prodotti;
  const f = (e: string) => lavoro.foto[e] ?? { stato: "da_controllare" as const };
  const daFare = prodotti.filter((p) => ["manca", "errore"].includes(f(p.ean).stato));
  const daApprovare = prodotti.filter((p) => f(p.ean).stato === "da_approvare");
  const pronte = prodotti.filter((p) => ["sul_sito", "caricata"].includes(f(p.ean).stato)).length;
  const s = stato?.spesa;

  return (
    <section className="admin-card">
      <div className="admin-azioni cn-foto-testa">
        <div>
          <h2 className="t-title">Foto</h2>
          <p className="t-caption">
            {pronte} di {prodotti.length} pronte sul sito · {daApprovare.length} da approvare · {daFare.length} da fare.
            Chi ha già la foto sul sito viene saltato. Ogni foto generata va approvata: solo allora va sul sito e nell&apos;app.
          </p>
          {s && (
            <p className="t-caption">
              Spesa di oggi: <strong>€ {s.spesa.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> ({s.foto} foto, circa € {s.costo.toLocaleString("it-IT")} l&apos;una) su un tetto di € {s.tetto.toLocaleString("it-IT")}.
            </p>
          )}
        </div>
        <div className="cn-foto-comandi">
          {inCorso ? (
            <button type="button" className="psc-btn psc-btn--secondary" onClick={() => (ferma.current = true)}>Ferma dopo questa</button>
          ) : (
            <button type="button" className="psc-btn psc-btn--primary" disabled={!daFare.length || !stato?.fal} onClick={() => generaTutte(daFare)}>
              Genera le {daFare.length} che mancano
            </button>
          )}
          <button type="button" className="psc-btn psc-btn--secondary" disabled={!daApprovare.length} onClick={() => daApprovare.forEach(approva)}>
            Approva tutte ({daApprovare.length})
          </button>
          <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={inCorso} onClick={() => setControllo((c) => c + 1)}>Ricontrolla il sito</button>
        </div>
      </div>

      <details className="cn-impostazioni">
        <summary>Modelli e tetto di spesa</summary>
        <div className="cn-filtri">
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-llm">Art Director</label>
            <select id="cn-llm" className="psc-field__input" value={llm} onChange={(e) => setLlm(e.target.value)}>
              {(stato?.modelliArtDirector ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-img">Generazione</label>
            <select id="cn-img" className="psc-field__input" value={modello} onChange={(e) => setModello(e.target.value)}>
              {(stato?.modelliImmagine ?? []).map((m) => <option key={m} value={m}>{ETICHETTE_IMMAGINE[m] ?? m}</option>)}
            </select>
          </div>
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="cn-tetto">Tetto al giorno (€)</label>
            <input id="cn-tetto" className="psc-field__input admin-input--small" inputMode="decimal" value={tetto} onChange={(e) => setTetto(e.target.value)} />
          </div>
          <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" onClick={salvaTetto}>Salva tetto</button>
        </div>
        <p className="t-caption">
          System prompt e modelli disponibili sono quelli condivisi dello strumento foto. Il tetto vale per tutti insieme e si azzera a mezzanotte; 0 = nessun tetto. {msgTetto}
        </p>
      </details>

      <ul className="cn-foto">
        {prodotti.map((p) => {
          const x = f(p.ean);
          const occupata = ["in_coda", "cerco", "genero", "carico"].includes(x.stato);
          const sulSito = x.stato === "sul_sito" || x.stato === "caricata";
          return (
            <li
              key={p.ean}
              className={`cn-foto__riga cn-foto__riga--${x.stato}`}
              tabIndex={0}
              onPaste={(e) => {
                const file = immagineDaAppunti(e);
                if (file) {
                  e.preventDefault();
                  partenzaDaFile(p.ean, file);
                }
              }}
            >
              <div className="cn-foto__info">
                <strong>{p.marca}</strong> {p.descrizione}
                <span className="cn-mono t-caption">{p.ean}</span>
                <span className={`psc-badge ${sulSito ? "psc-badge--success" : x.stato === "errore" ? "psc-badge--danger" : x.stato === "da_approvare" ? "psc-badge--warning" : "psc-badge--info"}`}>{STATI[x.stato]}</span>
                {x.messaggio && <span className="cn-foto__msg">{x.messaggio}</span>}
              </div>

              <figure className="cn-foto__img">
                {x.partenza ? <img src={x.partenza} alt="Foto di partenza" /> : <span>Nessuna foto di partenza</span>}
                <figcaption>
                  Partenza{x.fontePartenza ? ` · ${x.fontePartenza.startsWith("http") ? new URL(x.fontePartenza).hostname : x.fontePartenza}` : ""}
                </figcaption>
              </figure>

              <figure className="cn-foto__img cn-foto__img--grande">
                {x.falUrl && !sulSito ? (
                  <a href={x.falUrl} target="_blank" rel="noreferrer"><img src={x.falUrl} alt="Foto generata" /></a>
                ) : sulSito ? (
                  <img src={`${fotoBase}/${p.ean}.png?v=${lavoro.aggiornatoIl}`} alt="Foto sul sito" />
                ) : (
                  <span>{x.stato === "genero" ? "Genero… (fino a 2-3 minuti)" : "—"}</span>
                )}
                <figcaption>{sulSito ? "Sul sito" : x.falUrl ? "Generata" : "Risultato"}</figcaption>
              </figure>

              <figure className="cn-foto__img cn-foto__img--verticale">
                {x.falUrl && !sulSito ? (
                  <TaglioVerticale
                    src={x.falUrl}
                    taglio={x.taglio ?? TAGLIO_BASE}
                    disabilitato={x.stato !== "da_approvare"}
                    onCambia={(t) => setFoto(p.ean, { taglio: t })}
                  />
                ) : sulSito ? (
                  <img src={`${fotoBase}/verticali/${p.ean}.jpg?v=${lavoro.aggiornatoIl}`} alt="Taglio per l'app sul sito" />
                ) : (
                  <span>—</span>
                )}
                <figcaption>Taglio per l&apos;app</figcaption>
              </figure>

              <div className="cn-foto__azioni">
                {!sulSito && (
                  <input
                    className="psc-field__input admin-input--small"
                    placeholder="Nota (es. indossato, sfondo bianco)"
                    value={x.nota ?? ""}
                    disabled={occupata}
                    onChange={(e) => setFoto(p.ean, { nota: e.target.value })}
                  />
                )}
                {x.stato === "da_approvare" && (
                  <button type="button" className="psc-btn psc-btn--primary admin-btn--small" onClick={() => approva(p)}>Approva e carica</button>
                )}
                {!sulSito && (
                  <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" disabled={occupata || inCorso || !stato?.fal} onClick={() => generaTutte([p])}>
                    {x.falUrl ? "Rigenera" : "Genera"}
                  </button>
                )}
                {!sulSito && stato?.ricerca && (
                  <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={occupata} onClick={() => cercaPartenza(p)}>Cerca foto di partenza</button>
                )}
                {!sulSito && (
                  <a
                    className="psc-btn psc-btn--ghost admin-btn--small"
                    href={urlGoogleImmagini(p)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Apre Google Immagini in una nuova scheda: copia la foto giusta e incollala sulla riga (Ctrl+V)"
                  >
                    Cerca con Google ↗
                  </a>
                )}
                {!sulSito && (
                  <label className="psc-btn psc-btn--ghost admin-btn--small">
                    Carica foto di partenza
                    <input type="file" accept="image/*" hidden onChange={(e) => { partenzaDaFile(p.ean, e.target.files?.[0] ?? null); e.target.value = ""; }} />
                  </label>
                )}
                {x.stato === "da_approvare" && (
                  <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" onClick={() => setFoto(p.ean, { stato: "manca", falUrl: undefined, generationId: undefined })}>Scarta</button>
                )}
                {sulSito && (
                  <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={inCorso} onClick={() => setFoto(p.ean, { stato: "manca", rifai: true })}>Rifai questa foto</button>
                )}
                {!sulSito && <span className="t-caption">Puoi anche incollare la foto di partenza: clicca sulla riga e premi Ctrl+V.</span>}
              </div>
            </li>
          );
        })}
      </ul>
      <button type="button" className="psc-btn psc-btn--primary" onClick={avanti}>
        Avanti: loghi →
      </button>
      {pronte < prodotti.length && <p className="t-caption">Puoi andare avanti anche senza tutte le foto: le slide senza foto restano da completare nell&apos;editor.</p>}
    </section>
  );
}

// ─── 3. Loghi ─────────────────────────────────────────────────────────────────

function brandDi(p: ProdottoNL) {
  return (p.marca ?? "").trim() || (p.descrizione ?? "").trim().split(/\s+/)[0] || "";
}

function useLoghi() {
  const [loghi, setLoghi] = useState<LogoBrand[] | null>(null);
  const [errore, setErrore] = useState("");
  const carica = useCallback(async (veloce: boolean) => {
    setErrore("");
    try {
      const d = await json<{ loghi: LogoBrand[] }>(await fetch(`/api/admin/newsletter/loghi${veloce ? "?veloce=1" : ""}`, { cache: "no-store" }));
      setLoghi(d.loghi);
    } catch (e) {
      setErrore((e as Error).message);
      setLoghi((l) => l ?? []);
    }
  }, []);
  useEffect(() => {
    carica(true);
  }, [carica]);
  return { loghi, errore, carica, setLoghi };
}

/** Il logo di un prodotto: quello scelto a mano, altrimenti quello trovato per marca o descrizione. */
function logoDi(p: ProdottoNL, loghi: LogoBrand[], scelto: Record<string, string>): LogoBrand | null {
  const s = scelto[p.ean];
  if (s === "") return null;
  if (s) return loghi.find((l) => l.slug === s) ?? null;
  return trovaLogo(p.marca, p.descrizione, loghi);
}

function PassoLoghi({ lavoro, aggiorna, segnaLoghi, avanti }: { lavoro: Lavoro; aggiorna: (fn: (l: Lavoro) => Lavoro) => void; segnaLoghi: (n: number) => void; avanti: () => void }) {
  const { loghi, errore, carica } = useLoghi();
  const [invio, setInvio] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  const brand = useMemo(() => {
    const m = new Map<string, { nome: string; prodotti: ProdottoNL[] }>();
    for (const p of lavoro.prodotti) {
      const nome = brandDi(p);
      const k = slugBrand(nome) || "-";
      if (!m.has(k)) m.set(k, { nome, prodotti: [] });
      m.get(k)!.prodotti.push(p);
    }
    return [...m.values()];
  }, [lavoro.prodotti]);

  const caricaLogo = async (nome: string, file: File | null) => {
    if (!file) return;
    setInvio(nome);
    setMsg("");
    try {
      await json(await fetch("/api/admin/newsletter/loghi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome, dataUrl: await fileComeDataUrl(file) }),
      }));
      setMsg(`Logo di ${nome} caricato.`);
      await carica(false);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setInvio(null);
    }
  };

  const scegli = (eans: string[], slug: string | undefined) =>
    aggiorna((l) => {
      const logoScelto = { ...l.logoScelto };
      for (const e of eans) {
        if (slug === undefined) delete logoScelto[e];
        else logoScelto[e] = slug;
      }
      return { ...l, logoScelto };
    });

  useEffect(() => {
    if (loghi) segnaLoghi(lavoro.prodotti.filter((p) => logoDi(p, loghi, lavoro.logoScelto) || lavoro.logoScelto[p.ean] === "").length);
  }, [loghi, lavoro.prodotti, lavoro.logoScelto, segnaLoghi]);

  if (!loghi) return <section className="admin-card"><p>Leggo la libreria dei loghi…</p></section>;
  const mancanti = brand.filter((b) => !b.prodotti.some((p) => logoDi(p, loghi, lavoro.logoScelto)));

  return (
    <section className="admin-card">
      <div className="admin-azioni">
        <div>
          <h2 className="t-title">Loghi</h2>
          <p className="t-caption">
            {brand.length - mancanti.length} brand su {brand.length} hanno il logo nella libreria del sito.
            {mancanti.length ? ` Mancano: ${mancanti.map((b) => b.nome).join(", ")}.` : ""}
          </p>
        </div>
        <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" onClick={() => carica(false)}>Rileggi la libreria</button>
      </div>
      {errore && <p className="notice notice--errore">{errore}</p>}
      {msg && <p className="t-caption">{msg}</p>}
      <ul className="cn-loghi">
        {brand.map((b) => {
          const eans = b.prodotti.map((p) => p.ean);
          const logo = logoDi(b.prodotti[0], loghi, lavoro.logoScelto);
          const scelto = lavoro.logoScelto[eans[0]];
          return (
            <li key={b.nome + eans[0]} className={logo ? undefined : "cn-loghi--manca"}>
              <div className="cn-loghi__img">{logo ? <img src={urlLogo(logo)} alt={`Logo ${b.nome}`} /> : <span>{scelto === "" ? "Nessun logo" : "Manca"}</span>}</div>
              <div className="cn-loghi__info">
                <strong>{b.nome || "Senza marca"}</strong>
                <span className="t-caption">{b.prodotti.length} prodott{b.prodotti.length === 1 ? "o" : "i"}</span>
                <select
                  className="psc-field__input admin-input--small"
                  value={scelto === undefined ? "auto" : scelto === "" ? "nessuno" : scelto}
                  onChange={(e) => scegli(eans, e.target.value === "auto" ? undefined : e.target.value === "nessuno" ? "" : e.target.value)}
                >
                  <option value="auto">Automatico{logo && scelto === undefined ? ` (${logo.slug})` : ""}</option>
                  <option value="nessuno">Nessun logo</option>
                  {loghi.map((l) => <option key={l.slug} value={l.slug}>{l.slug}</option>)}
                </select>
                <label className="psc-btn psc-btn--secondary admin-btn--small">
                  {invio === b.nome ? "Carico…" : logo ? "Sostituisci logo" : "Carica logo"}
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden disabled={!!invio || !b.nome} onChange={(e) => { caricaLogo(b.nome, e.target.files?.[0] ?? null); e.target.value = ""; }} />
                </label>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="t-caption">Il logo caricato prende il nome della marca e vale per tutte le prossime newsletter. Meglio PNG con sfondo trasparente o SVG.</p>
      <button type="button" className="psc-btn psc-btn--primary" onClick={avanti}>Avanti: controllo →</button>
    </section>
  );
}

// ─── 4. Controllo ─────────────────────────────────────────────────────────────

function PassoControllo({
  lavoro,
  aggiorna,
  segnaLoghi,
  fotoBase,
  indietro,
  avanti,
}: {
  lavoro: Lavoro;
  aggiorna: (fn: (l: Lavoro) => Lavoro) => void;
  segnaLoghi: (n: number) => void;
  fotoBase?: string;
  indietro: (passo: number) => void;
  avanti: () => void;
}) {
  const { loghi } = useLoghi();
  const base = fotoBase || (process.env.NEXT_PUBLIC_FOTO_SITO_URL ?? "https://www.privilegeshoppingclub.it/foto-prodotti").replace(/\/+$/, "");
  const [fotoOk, setFotoOk] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let vivo = true;
    (async () => {
      for (const p of lavoro.prodotti) {
        const ok = await esisteSulSito(`${base}/${p.ean}.png`);
        if (!vivo) return;
        setFotoOk((c) => ({ ...c, [p.ean]: ok }));
      }
    })();
    return () => {
      vivo = false;
    };
  }, [base, lavoro.prodotti]);

  useEffect(() => {
    if (loghi) segnaLoghi(lavoro.prodotti.filter((p) => logoDi(p, loghi, lavoro.logoScelto) || lavoro.logoScelto[p.ean] === "").length);
  }, [loghi, lavoro.prodotti, lavoro.logoScelto, segnaLoghi]);

  const senzaFoto = lavoro.prodotti.filter((p) => fotoOk[p.ean] === false).length;
  const senzaLogo = loghi ? lavoro.prodotti.filter((p) => !logoDi(p, loghi, lavoro.logoScelto) && lavoro.logoScelto[p.ean] !== "").length : 0;
  const daApprovare = lavoro.prodotti.filter((p) => lavoro.foto[p.ean]?.stato === "da_approvare").length;

  return (
    <section className="admin-card">
      <div className="admin-azioni">
        <div>
          <h2 className="t-title">Controllo</h2>
          <p className="t-caption">
            {lavoro.prodotti.length} slide · {senzaFoto ? `${senzaFoto} senza foto sul sito` : "tutte con foto"} · {senzaLogo ? `${senzaLogo} senza logo` : "loghi a posto"}
            {daApprovare ? ` · ${daApprovare} foto generate ancora da approvare` : ""}
          </p>
        </div>
        <button type="button" className="psc-btn psc-btn--primary" onClick={avanti}>Crea le slide →</button>
      </div>
      <ul className="cn-controllo">
        {lavoro.prodotti.map((p, i) => {
          const logo = loghi ? logoDi(p, loghi, lavoro.logoScelto) : null;
          const pr = prezziSlide(p);
          return (
            <li key={p.ean}>
              <div className="cn-controllo__foto">
                {fotoOk[p.ean] ? <img src={`${base}/${p.ean}.png?v=${lavoro.aggiornatoIl}`} alt="" /> : <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" onClick={() => indietro(1)}>{fotoOk[p.ean] === false ? "Manca la foto" : "…"}</button>}
                {logo && <img className="cn-controllo__logo" src={urlLogo(logo)} alt="" />}
              </div>
              <div className="cn-controllo__testo">
                <span className="t-caption">{i + 1}</span>
                <strong>{p.descrizione}</strong>
                <span>
                  Tesserati <strong>{pr.tesserati}</strong>
                  {pr.sconto !== "0%" ? <> · listino {pr.listino} · -{Math.round(parseFloat(pr.sconto.replace(",", ".")))}%</> : null}
                </span>
                {!logo && lavoro.logoScelto[p.ean] !== "" && (
                  <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" onClick={() => indietro(2)}>Manca il logo</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="admin-azioni">
        <button type="button" className="psc-btn psc-btn--secondary" onClick={() => aggiorna((l) => ({ ...l, passo: 0 }))}>← Cambia i prodotti</button>
        <button type="button" className="psc-btn psc-btn--primary" onClick={avanti}>Crea le slide →</button>
      </div>
      <p className="t-caption">Nell&apos;editor le descrizioni si possono ritoccare (anche «Aa Maiuscole iniziali») e alla fine «Esporta tutto» scarica lo ZIP con le slide in JPEG e i file .pscn.</p>
    </section>
  );
}

// ─── 5. Slide ─────────────────────────────────────────────────────────────────

function EditorAperto({ lavoro, bozza, onSlideCreate, onChiudi }: { lavoro: Lavoro; bozza: BozzaNL; onSlideCreate: () => void; onChiudi: () => void }) {
  const { loghi } = useLoghi();
  const timer = useRef<number | undefined>(undefined);
  if (!loghi) return <div className="cn-editor-carica">Preparo le slide…</div>;
  const iniziali: SlideIniziale[] = lavoro.prodotti.map((p) => {
    const pr = prezziSlide(p);
    const logo = logoDi(p, loghi, lavoro.logoScelto);
    return { ean: p.ean, descrizione: p.descrizione, listino: pr.listino, tesserati: pr.tesserati, sconto: pr.sconto, logoUrl: logo ? urlLogo(logo) : null };
  });
  // Stessi prodotti, loghi e prezzi = si riprendono le slide salvate.
  const firma = JSON.stringify([bozza.id, iniziali.map((s) => [s.ean, s.logoUrl, s.tesserati])]);
  // Nel database vanno le slide senza le immagini caricate a mano (troppo pesanti): restano in questo browser.
  const salvaNelDatabase = (dati: unknown) => {
    onSlideCreate();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const leggero = JSON.parse(JSON.stringify(dati, (_k, v) => (typeof v === "string" && v.startsWith("data:") && v.length > 20000 ? "" : v)));
      salvaBozza(bozza.id, { slide: leggero });
    }, 2500);
  };
  return (
    <div className="nl-editor">
      <EditorSlide
        iniziali={iniziali}
        firma={firma}
        chiave={`editor-slide:${bozza.id}`}
        salvatoNelDatabase={bozza.slide}
        onSalvato={salvaNelDatabase}
        dataIniziale={lavoro.dataNewsletter}
        onChiudi={onChiudi}
      />
    </div>
  );
}
