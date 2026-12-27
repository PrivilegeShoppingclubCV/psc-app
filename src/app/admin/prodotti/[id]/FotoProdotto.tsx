"use client";

// Scheda prodotto (admin) → «Foto del prodotto»: cerca la foto di partenza, genera la foto
// ambientata e, dopo l'approvazione, la carica sul sito e la collega a questo prodotto.
// Stesse API, modelli, system prompt e tetto di spesa del passo Foto di Newsletters.
// Quello che non è ancora approvato vive solo in questa pagina: ricaricando si perde.

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TAGLIO_BASE, type Taglio } from "@/lib/newsletter/taglio";
import {
  ETICHETTE_IMMAGINE,
  TaglioVerticale,
  comprimi,
  esisteSulSito,
  fileComeDataUrl,
  immagineDaAppunti,
  json,
  testoProdotto,
  urlGoogleImmagini,
  type ProdottoFoto,
  type Stato,
} from "@/components/admin/newsletter/strumenti-foto";
import { usaFotoDelSito } from "../azioni";
import "../../newsletter/crea-newsletter.css";

type Fase = "fermo" | "cerco" | "genero" | "carico" | "collego";

export function FotoProdotto({ id, prodotto, immagineAttuale }: { id: string; prodotto: ProdottoFoto; immagineAttuale: string | null }) {
  const router = useRouter();
  const ean = prodotto.ean.trim();
  const eanValido = /^\d{8,14}$/.test(ean);

  const [stato, setStato] = useState<Stato | null>(null);
  const [erroreStato, setErroreStato] = useState("");
  const [sulSito, setSulSito] = useState<boolean | null>(null);
  const [versione, setVersione] = useState(() => Date.now());
  const [rifai, setRifai] = useState(false);

  const [partenza, setPartenza] = useState("");
  const [fonte, setFonte] = useState("");
  const [nota, setNota] = useState("");
  const [llm, setLlm] = useState("");
  const [modello, setModello] = useState("");
  const [falUrl, setFalUrl] = useState("");
  const [generationId, setGenerationId] = useState<number | null>(null);
  const [taglio, setTaglio] = useState<Taglio>(TAGLIO_BASE);
  const [fase, setFase] = useState<Fase>("fermo");
  const [messaggio, setMessaggio] = useState("");
  const [errore, setErrore] = useState("");
  const avvisoUscita = useRef(false);

  const fotoBase = stato?.fotoBase || (process.env.NEXT_PUBLIC_FOTO_SITO_URL ?? "https://www.privilegeshoppingclub.it/foto-prodotti").replace(/\/+$/, "");
  const urlVerticale = `${fotoBase}/verticali/${ean}.jpg`;
  const appUsaSito = !!immagineAttuale && immagineAttuale.split("?")[0] === urlVerticale;

  useEffect(() => {
    fetch("/api/admin/newsletter/stato", { cache: "no-store" })
      .then((r) => json<Stato>(r))
      .then((s) => {
        setStato(s);
        setLlm((v) => v || s.defaultArtDirector);
        setModello((v) => v || s.defaultImmagine);
      })
      .catch((e) => setErroreStato((e as Error).message));
  }, []);

  useEffect(() => {
    if (!eanValido) return;
    let vivo = true;
    esisteSulSito(`${fotoBase}/${ean}.png`).then((c) => vivo && setSulSito(c));
    return () => {
      vivo = false;
    };
  }, [ean, eanValido, fotoBase, versione]);

  // Una foto generata e non approvata si perde chiudendo la pagina: chiedo conferma.
  useEffect(() => {
    avvisoUscita.current = !!falUrl;
  }, [falUrl]);
  useEffect(() => {
    const prima = (e: BeforeUnloadEvent) => {
      if (avvisoUscita.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", prima);
    return () => window.removeEventListener("beforeunload", prima);
  }, []);

  const occupato = fase !== "fermo";
  const s = stato?.spesa;

  const partenzaDaFile = async (file: Blob | null, origine: string) => {
    if (!file) return;
    setErrore("");
    try {
      setPartenza(await comprimi(await fileComeDataUrl(file)));
      setFonte(origine);
    } catch (e) {
      setErrore((e as Error).message);
    }
  };

  /** Cerca la foto di partenza dall'EAN (Brave), come «Cerca foto di partenza» in Newsletters. */
  const cercaPartenza = async (): Promise<string | null> => {
    setFase("cerco");
    setErrore("");
    setMessaggio("");
    try {
      const d = await json<{ trovata: boolean; immagine?: string; fonte?: string; message?: string }>(
        await fetch("/api/admin/newsletter/cerca-foto", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ean, marca: prodotto.marca, descrizione: prodotto.descrizione }),
        }),
      );
      if (d.trovata && d.immagine) {
        const img = await comprimi(d.immagine);
        setPartenza(img);
        setFonte(d.fonte ?? "");
        return img;
      }
      setErrore(`${d.message || "Foto di partenza non trovata"}: cercala con Google e incollala qui (Ctrl+V), oppure caricala.`);
    } catch (e) {
      setErrore((e as Error).message);
    } finally {
      setFase("fermo");
    }
    return null;
  };

  const genera = async () => {
    let img = partenza;
    if (!img) {
      if (!stato?.ricerca) return setErrore("Manca la foto di partenza: cercala con Google e incollala qui (Ctrl+V), oppure caricala.");
      img = (await cercaPartenza()) ?? "";
      if (!img) return;
    }
    setFase("genero");
    setErrore("");
    setMessaggio("");
    try {
      const d = await json<{ url: string; generationId: number | null; spesa: Stato["spesa"] }>(
        await fetch("/api/admin/newsletter/genera", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ean,
            imageDataUrl: img,
            productText: testoProdotto(prodotto),
            nota,
            llmModel: llm,
            imageModel: modello,
            sovrascritta: !!sulSito,
          }),
        }),
      );
      setFalUrl(d.url);
      setGenerationId(d.generationId);
      setTaglio(TAGLIO_BASE);
      if (stato && d.spesa) setStato({ ...stato, spesa: d.spesa });
    } catch (e) {
      setErrore((e as Error).message);
    } finally {
      setFase("fermo");
    }
  };

  const collega = async (url: string) => {
    const r = await usaFotoDelSito(id, url);
    if (!r.ok) throw new Error(r.errore ?? "Foto non collegata al prodotto");
  };

  /** Approva: sul sito il PNG 2K e la verticale per l'app, poi la collega a questo prodotto. 504 riprovato una volta. */
  const approva = async () => {
    if (!falUrl) return;
    setFase("carico");
    setErrore("");
    setMessaggio("");
    const una = () =>
      fetch("/api/admin/newsletter/carica", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ean, sourceUrl: falUrl, generationId, taglio }),
      }).then((r) => json<{ url: string; verticale: string; inApp: boolean | null }>(r));
    try {
      let d;
      try {
        d = await una();
      } catch (e) {
        if ((e as { status?: number }).status !== 504) throw e;
        d = await una();
      }
      setFase("collego");
      await collega(d.verticale);
      setFalUrl("");
      setGenerationId(null);
      setRifai(false);
      setSulSito(true);
      setVersione(Date.now());
      setMessaggio("Foto caricata sul sito e collegata a questo prodotto: i soci la vedono già nell'app.");
      router.refresh();
    } catch (e) {
      setErrore(`Caricamento non riuscito: ${(e as Error).message}`);
    } finally {
      setFase("fermo");
    }
  };

  const usaQuellaDelSito = async () => {
    setFase("collego");
    setErrore("");
    try {
      await collega(urlVerticale);
      setMessaggio("Ora l'app usa la foto del sito.");
      router.refresh();
    } catch (e) {
      setErrore((e as Error).message);
    } finally {
      setFase("fermo");
    }
  };

  if (!eanValido) {
    return (
      <section className="admin-card">
        <h2 className="t-title">Foto del prodotto</h2>
        <p className="t-caption">Per creare la foto serve un EAN di 8–14 cifre: questo prodotto ha «{prodotto.ean}».</p>
      </section>
    );
  }

  const mancano: string[] = [];
  if (stato && !stato.fal) mancano.push("FAL_KEY");
  if (stato?.ftpMancanti.length) mancano.push(...stato.ftpMancanti);
  const mostraStrumento = sulSito === false || rifai || !!falUrl;
  const v = `?v=${versione}`;

  return (
    <section
      className="admin-card fp"
      tabIndex={-1}
      onPaste={(e) => {
        if (!mostraStrumento || occupato) return;
        const file = immagineDaAppunti(e);
        if (file) {
          e.preventDefault();
          partenzaDaFile(file, "incollata da te");
        }
      }}
    >
      <div className="admin-azioni cn-foto-testa">
        <div>
          <h2 className="t-title">Foto del prodotto</h2>
          <p className="t-caption">
            Cerca la foto di partenza, genera la foto ambientata e approvala: va sul sito ({ean}.png 2K per la newsletter e la verticale per l&apos;app) e si collega a questo prodotto.
          </p>
        </div>
        {sulSito && !mostraStrumento && (
          <button type="button" className="psc-btn psc-btn--secondary" onClick={() => setRifai(true)}>Rifai la foto</button>
        )}
      </div>

      {erroreStato && <p className="notice notice--errore">{erroreStato}</p>}
      {mancano.length > 0 && <p className="notice">Mancano su Vercel: {mancano.join(", ")}. Senza, non si può generare o caricare.</p>}

      {sulSito === null && <p className="t-caption">Controllo se la foto è già sul sito…</p>}

      {sulSito && !falUrl && (
        <div className="fp-riga">
          <figure className="cn-foto__img cn-foto__img--grande">
            <a href={`${fotoBase}/${ean}.png${v}`} target="_blank" rel="noreferrer"><img src={`${fotoBase}/${ean}.png${v}`} alt="Foto sul sito" /></a>
            <figcaption>Sul sito (newsletter)</figcaption>
          </figure>
          <figure className="cn-foto__img cn-foto__img--verticale">
            <img src={`${urlVerticale}${v}`} alt="Verticale per l'app sul sito" />
            <figcaption>Taglio per l&apos;app</figcaption>
          </figure>
          <div className="fp-azioni">
            {appUsaSito ? (
              <span className="psc-badge psc-badge--success">L&apos;app usa questa foto</span>
            ) : (
              <>
                <span className="t-caption">{immagineAttuale ? "L'app mostra un'altra foto, caricata a mano qui sotto." : "Il prodotto non ha ancora la foto nell'app."}</span>
                <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" disabled={occupato} onClick={usaQuellaDelSito}>
                  {fase === "collego" ? "Collego…" : "Usa questa foto nell'app"}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {mostraStrumento && (
        <>
          <div className="fp-riga">
            <figure className="cn-foto__img">
              {partenza ? <img src={partenza} alt="Foto di partenza" /> : <span>{fase === "cerco" ? "Cerco…" : "Nessuna foto di partenza"}</span>}
              <figcaption>Partenza{fonte ? ` · ${fonte.startsWith("http") ? new URL(fonte).hostname : fonte}` : ""}</figcaption>
            </figure>

            <figure className="cn-foto__img cn-foto__img--grande">
              {falUrl ? (
                <a href={falUrl} target="_blank" rel="noreferrer"><img src={falUrl} alt="Foto generata" /></a>
              ) : (
                <span>{fase === "genero" ? "Genero… (fino a 2-3 minuti)" : "—"}</span>
              )}
              <figcaption>{falUrl ? "Generata: da approvare" : "Risultato"}</figcaption>
            </figure>

            <figure className="cn-foto__img cn-foto__img--verticale">
              {falUrl ? (
                <TaglioVerticale src={falUrl} taglio={taglio} disabilitato={occupato} onCambia={setTaglio} />
              ) : (
                <span>—</span>
              )}
              <figcaption>Taglio per l&apos;app</figcaption>
            </figure>
          </div>

          <div className="fp-azioni">
            <input
              className="psc-field__input"
              placeholder="Nota per la foto (es. indossato, sfondo bianco, in cucina)"
              value={nota}
              disabled={occupato}
              onChange={(e) => setNota(e.target.value)}
            />
            {stato?.ricerca && (
              <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={occupato} onClick={cercaPartenza}>
                {fase === "cerco" ? "Cerco…" : "Cerca foto di partenza"}
              </button>
            )}
            <a
              className="psc-btn psc-btn--ghost admin-btn--small"
              href={urlGoogleImmagini(prodotto)}
              target="_blank"
              rel="noopener noreferrer"
              title="Apre Google Immagini in una nuova scheda: copia la foto giusta e incollala qui (Ctrl+V)"
            >
              Cerca con Google ↗
            </a>
            <label className="psc-btn psc-btn--ghost admin-btn--small">
              Carica foto di partenza
              <input type="file" accept="image/*" hidden disabled={occupato} onChange={(e) => { partenzaDaFile(e.target.files?.[0] ?? null, "caricata da te"); e.target.value = ""; }} />
            </label>
            <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" disabled={occupato || !stato?.fal} onClick={genera}>
              {fase === "genero" ? "Genero…" : falUrl ? "Rigenera" : "Genera"}
            </button>
            {falUrl && (
              <>
                <button type="button" className="psc-btn psc-btn--primary admin-btn--small" disabled={occupato || mancano.length > 0} onClick={approva}>
                  {fase === "carico" ? "Carico sul sito…" : fase === "collego" ? "Collego…" : "Approva e carica"}
                </button>
                <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={occupato} onClick={() => { setFalUrl(""); setGenerationId(null); }}>Scarta</button>
              </>
            )}
            {rifai && !falUrl && (
              <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" disabled={occupato} onClick={() => setRifai(false)}>Lascia quella sul sito</button>
            )}
          </div>
          <p className="t-caption">
            Puoi incollare la foto di partenza: clicca in questo riquadro e premi Ctrl+V.
            {sulSito ? " Approvando, la nuova foto sostituisce quella sul sito." : ""}
            {immagineAttuale && !appUsaSito ? " Approvando, sostituisce anche la foto caricata a mano qui sotto." : ""}
            {" "}La foto generata non approvata si perde se ricarichi la pagina.
          </p>

          <details className="cn-impostazioni">
            <summary>Modelli</summary>
            <div className="cn-filtri">
              <div className="psc-field">
                <label className="psc-field__label" htmlFor="fp-llm">Art Director</label>
                <select id="fp-llm" className="psc-field__input" value={llm} onChange={(e) => setLlm(e.target.value)}>
                  {(stato?.modelliArtDirector ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </div>
              <div className="psc-field">
                <label className="psc-field__label" htmlFor="fp-img">Generazione</label>
                <select id="fp-img" className="psc-field__input" value={modello} onChange={(e) => setModello(e.target.value)}>
                  {(stato?.modelliImmagine ?? []).map((m) => <option key={m} value={m}>{ETICHETTE_IMMAGINE[m] ?? m}</option>)}
                </select>
              </div>
            </div>
            <p className="t-caption">System prompt, modelli e tetto di spesa sono quelli condivisi di Newsletters (il tetto si cambia lì, nel passo Foto).</p>
          </details>
        </>
      )}

      {s && mostraStrumento && (
        <p className="t-caption">
          Spesa di oggi: € {s.spesa.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({s.foto} foto, circa € {s.costo.toLocaleString("it-IT")} l&apos;una) su un tetto di € {s.tetto.toLocaleString("it-IT")}.
        </p>
      )}
      {messaggio && <p className="notice" role="status">{messaggio}</p>}
      {errore && <p className="admin-errore-campo" role="alert">{errore}</p>}
    </section>
  );
}
