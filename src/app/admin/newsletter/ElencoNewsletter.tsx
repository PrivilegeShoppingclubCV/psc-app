"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { cancella, leggi } from "@/lib/newsletter/archivio";
import type { Lavoro } from "@/lib/newsletter/tipi";
import { completamento } from "@/lib/newsletter/tipi";
import { creaBozza, eliminaBozza, salvaBozza } from "./azioni";
import "./crea-newsletter.css";

export type RigaBozza = {
  id: string;
  data_uscita: string;
  stato: "bozza" | "pronta";
  completamento: number;
  prodotti: number;
  aggiornato_il: string;
  creata_da: string | null;
};

const oggi = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const giorno = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "long", year: "numeric" });

export function ElencoNewsletter({ bozze, errore }: { bozze: RigaBozza[]; errore: string }) {
  const router = useRouter();
  const [data, setData] = useState("");
  const [msg, setMsg] = useState(errore);
  const [occupato, setOccupato] = useState(false);
  const [vecchio, setVecchio] = useState<Lavoro | null>(null);

  // Un lavoro iniziato con la prima versione (salvato solo in questo browser): si può trasformare in newsletter.
  useEffect(() => {
    leggi<Lavoro>("lavoro").then((l) => {
      if (l && l.versione === 1 && l.prodotti?.length) setVecchio(l);
    });
  }, []);

  const crea = async () => {
    setOccupato(true);
    const r = await creaBozza(data);
    setOccupato(false);
    if (r.errore || !r.id) return setMsg(r.errore ?? "Non creata");
    router.push(`/admin/newsletter/${r.id}`);
  };

  const recupera = async () => {
    if (!vecchio) return;
    setOccupato(true);
    const r = await creaBozza(/^\d{4}-\d{2}-\d{2}$/.test(vecchio.dataNewsletter) ? vecchio.dataNewsletter : oggi());
    if (r.errore || !r.id) {
      setOccupato(false);
      return setMsg(r.errore ?? "Non creata");
    }
    await salvaBozza(r.id, { lavoro: { ...vecchio, passo: 0 }, prodotti: vecchio.prodotti.length, completamento: completamento(vecchio, false) });
    await cancella("lavoro");
    await cancella("editor-slide");
    router.push(`/admin/newsletter/${r.id}`);
  };

  const elimina = async (b: RigaBozza) => {
    if (!window.confirm(`Eliminare la newsletter del ${giorno(b.data_uscita)}? Le foto già sul sito restano.`)) return;
    const r = await eliminaBozza(b.id);
    if (!r.ok) return setMsg(r.errore ?? "Non eliminata");
    await cancella(`partenze:${b.id}`);
    await cancella(`editor-slide:${b.id}`);
    router.refresh();
  };

  const prossime = bozze.filter((b) => b.data_uscita >= oggi()).sort((a, b) => a.data_uscita.localeCompare(b.data_uscita));
  const passate = bozze.filter((b) => b.data_uscita < oggi());

  const riga = (b: RigaBozza) => (
    <li key={b.id} className={b.data_uscita < oggi() ? "is-passata" : undefined}>
      <Link href={`/admin/newsletter/${b.id}`} className="nl-lista__data">
        <strong>{giorno(b.data_uscita)}</strong>
        <span className="t-caption">{b.prodotti} prodott{b.prodotti === 1 ? "o" : "i"}</span>
      </Link>
      <div className="nl-lista__avanz">
        <div className="nl-lista__barra"><span style={{ width: `${b.completamento}%` }} /></div>
        <span className="t-caption">
          {b.completamento}% · {b.stato === "pronta" ? "pronta" : "bozza"} · modificata il {new Date(b.aggiornato_il).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
      <span className={`psc-badge ${b.stato === "pronta" ? "psc-badge--success" : "psc-badge--info"}`}>{b.stato === "pronta" ? "Pronta" : "Bozza"}</span>
      <div className="nl-lista__azioni">
        <Link href={`/admin/newsletter/${b.id}`} className="psc-btn psc-btn--secondary admin-btn--small">{b.completamento ? "Continua" : "Apri"}</Link>
        <button type="button" className="psc-btn psc-btn--ghost admin-btn--small" onClick={() => elimina(b)}>Elimina</button>
      </div>
    </li>
  );

  return (
    <>
      {msg && <p className="notice notice--errore">{msg}</p>}
      {vecchio && (
        <section className="admin-card">
          <p>
            In questo browser c&apos;è una newsletter iniziata prima ({vecchio.prodotti.length} prodotti). Salvala tra le newsletter per non perderla.
          </p>
          <button type="button" className="psc-btn psc-btn--secondary admin-btn--small" disabled={occupato} onClick={recupera}>Salvala come newsletter</button>
        </section>
      )}
      <section className="admin-card">
        <h2 className="t-title">Crea nuova newsletter</h2>
        <div className="nl-nuova">
          <div className="psc-field">
            <label className="psc-field__label" htmlFor="nl-data">Data di uscita</label>
            <input id="nl-data" type="date" className="psc-field__input" min={oggi()} value={data} onChange={(e) => setData(e.target.value)} />
          </div>
          <button type="button" className="psc-btn psc-btn--primary" disabled={!data || occupato} onClick={crea}>Crea e scegli i prodotti →</button>
        </div>
      </section>
      <section className="admin-card">
        <h2 className="t-title">Programmate ({prossime.length})</h2>
        {prossime.length ? <ol className="nl-lista">{prossime.map(riga)}</ol> : <p className="admin-vuoto">Nessuna newsletter programmata.</p>}
      </section>
      {passate.length > 0 && (
        <section className="admin-card">
          <h2 className="t-title">Già uscite ({passate.length})</h2>
          <ol className="nl-lista">{passate.map(riga)}</ol>
        </section>
      )}
    </>
  );
}
