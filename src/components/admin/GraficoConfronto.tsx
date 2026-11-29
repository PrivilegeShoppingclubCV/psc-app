"use client";

// Linee dell'incasso nel tempo per i brand/categorie scelti (al massimo 4), con
// crocino e riquadro al passaggio del mouse o del dito.

import { useState } from "react";

export type Serie = { gruppo: string; punti: { passo: string; incasso: number }[] };

const euro0 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const euro2 = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });

function tetto(max: number) {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max) ?? max;
}

export function GraficoConfronto({ serie, passo }: { serie: Serie[]; passo: "day" | "week" | "month" }) {
  const [attivo, setAttivo] = useState<number | null>(null);
  const passi = serie[0]?.punti.map((p) => p.passo) ?? [];
  if (!serie.length || !passi.length) return null;

  const fmt = new Intl.DateTimeFormat("it-IT", passo === "month"
    ? { month: "short", year: "2-digit", timeZone: "UTC" }
    : { day: "numeric", month: "short", timeZone: "UTC" });
  const etichetta = (s: string) => (passo === "week" ? "sett. " : "") + fmt.format(new Date(`${s}T00:00:00Z`));

  const max = tetto(Math.max(0, ...serie.flatMap((s) => s.punti.map((p) => Number(p.incasso)))));
  const W = 1000, H = 220;
  const x = (i: number) => (passi.length === 1 ? W / 2 : (i / (passi.length - 1)) * W);
  const y = (v: number) => H - (Math.max(v, 0) / max) * H;
  const ogni = Math.ceil(passi.length / 5);

  function daPuntatore(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (passi.length - 1));
    setAttivo(Math.min(passi.length - 1, Math.max(0, i)));
  }

  return (
    <div className="confronto">
      <ul className="vendite-legenda" aria-label="Legenda">
        {serie.map((s, k) => <li key={s.gruppo}><span className={`vendite-chip confronto-c${k}`} />{s.gruppo}</li>)}
      </ul>
      <div className="vendite-grafico">
        <div className="vendite-assi confronto-assi" aria-hidden="true">
          <span>{euro0.format(max)}</span><span>{euro0.format(max / 2)}</span><span>0</span>
        </div>
        <div className="confronto-area" onPointerMove={daPuntatore} onPointerDown={daPuntatore} onPointerLeave={() => setAttivo(null)}
          role="img" aria-label={`Incasso nel tempo di ${serie.map((s) => s.gruppo).join(", ")}. I numeri sono nella classifica.`}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="confronto-svg" aria-hidden="true">
            <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="confronto-griglia" />
            <line x1="0" x2={W} y1="0" y2="0" className="confronto-griglia" />
            {attivo !== null && <line x1={x(attivo)} x2={x(attivo)} y1="0" y2={H} className="confronto-croce" />}
            {serie.map((s, k) => (
              <polyline key={s.gruppo} className={`confronto-linea confronto-c${k}`}
                points={s.punti.map((p, i) => `${x(i)},${y(Number(p.incasso))}`).join(" ")} />
            ))}
          </svg>
          {attivo !== null && serie.map((s, k) => (
            <span key={s.gruppo} className={`confronto-punto confronto-c${k}`}
              style={{ left: `${(x(attivo) / W) * 100}%`, top: `${(y(Number(s.punti[attivo].incasso)) / H) * 100}%` }} />
          ))}
          {attivo !== null && (
            <div className={`vendite-tip confronto-tip${attivo > passi.length / 2 ? " is-sinistra" : ""}`} style={{ left: `${(x(attivo) / W) * 100}%` }}>
              <strong>{etichetta(passi[attivo])}</strong>
              {[...serie].map((s, k) => ({ s, k })).sort((a, b) => Number(b.s.punti[attivo].incasso) - Number(a.s.punti[attivo].incasso)).map(({ s, k }) => (
                <span key={s.gruppo}><i className={`vendite-chip confronto-c${k}`} />{s.gruppo} <b>{euro2.format(Number(s.punti[attivo].incasso))}</b></span>
              ))}
            </div>
          )}
          <div className="confronto-x" aria-hidden="true">
            {passi.map((p, i) => i % ogni === 0 ? <span key={p} style={{ left: `${(x(i) / W) * 100}%` }}>{etichetta(p)}</span> : null)}
          </div>
        </div>
      </div>
    </div>
  );
}
