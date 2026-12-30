"use client";

// Pezzi della generazione foto condivisi da Newsletters (passo Foto) e dalla scheda del prodotto.
// Parlano con le stesse API: /api/admin/newsletter/{stato,cerca-foto,genera,carica}.

import { useRef, useState } from "react";
import type { ProdottoNL } from "@/lib/newsletter/tipi";
import { TAGLIO_BASE, ZOOM_MAX, eTaglioBase, rettangoloTaglio, taglioValido, type Taglio } from "@/lib/newsletter/taglio";

/** Il minimo di un prodotto che serve per cercare e generare la foto. */
export type ProdottoFoto = Pick<ProdottoNL, "ean" | "marca" | "descrizione" | "colore" | "taglia" | "categoria">;

export type Stato = {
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

export const ETICHETTE_IMMAGINE: Record<string, string> = {
  "fal-ai/nano-banana-2/edit": "Nano Banana 2 · 2K",
  "google/nano-banana-3/edit": "Nano Banana 3 · 2K",
  "fal-ai/nano-banana-pro/edit": "Nano Banana Pro · 2K",
  "fal-ai/nano-banana/edit": "Nano Banana (prima versione)",
  "bytedance/seedream/v5/pro/edit": "Seedream 5.0 Pro · 2K",
  "fal-ai/flux-2-pro/edit": "FLUX.2 Pro · 2K",
};

export async function json<T>(r: Response): Promise<T> {
  const d = (await r.json().catch(() => ({}))) as T & { message?: string };
  if (!r.ok) throw Object.assign(new Error(d.message || `Errore ${r.status}`), { status: r.status });
  return d;
}

/** Foto di partenza rimpicciolita (max 1600 px, JPEG) per stare sotto il limite di 4,5 MB. */
export async function comprimi(src: string, lato = 1600): Promise<string> {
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

export function fileComeDataUrl(f: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("Lettura del file non riuscita"));
    r.readAsDataURL(f);
  });
}

export function immagineDaAppunti(e: React.ClipboardEvent): File | null {
  for (const item of Array.from(e.clipboardData?.items ?? [])) {
    if (item.type.startsWith("image/")) return item.getAsFile();
  }
  return null;
}

/**
 * Quali EAN hanno già <EAN>.png sul sito. Chiede al server (HEAD, pochi byte, in parallelo);
 * per quelli che il server non è riuscito a controllare ripiega su esisteSulSito, uno alla volta.
 */
export async function fotoSulSito(eans: string[], base: string): Promise<Record<string, boolean>> {
  const esito: Record<string, boolean> = {};
  let dalServer: Record<string, boolean | null> = {};
  try {
    const r = await fetch("/api/admin/newsletter/sul-sito", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eans }),
      cache: "no-store",
    });
    if (r.ok) dalServer = ((await r.json()) as { sulSito?: Record<string, boolean | null> }).sulSito ?? {};
  } catch {
    /* ripiego sotto */
  }
  for (const ean of eans) {
    const v = dalServer[ean];
    esito[ean] = typeof v === "boolean" ? v : await esisteSulSito(`${base}/${ean}.png`);
  }
  return esito;
}

/** C'è la foto sul sito? Con un <img>: niente CORS (scarica tutta la foto: per molti EAN meglio fotoSulSito). */
export function esisteSulSito(url: string) {
  return new Promise<boolean>((res) => {
    const i = new Image();
    i.onload = () => res(true);
    i.onerror = () => res(false);
    i.src = `${url}${url.includes("?") ? "&" : "?"}v=${Date.now()}`;
  });
}

export function testoProdotto(p: ProdottoFoto) {
  return [
    `${[p.marca, p.descrizione].filter(Boolean).join(" ")}.`,
    p.colore ? `Colore: ${p.colore}.` : "",
    p.taglia ? `Misura: ${p.taglia}.` : "",
    p.categoria ? `Categoria: ${p.categoria}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Anteprima del taglio verticale 4:5 per l'app, con zoom e spostamento (anche trascinando).
 * La foto 2K resta intera: il taglio lo fa il server al caricamento, con lo stesso calcolo.
 */
export function TaglioVerticale({ src, taglio, disabilitato, onCambia }: { src: string; taglio: Taglio; disabilitato: boolean; onCambia: (t: Taglio) => void }) {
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
export function urlGoogleImmagini(p: ProdottoFoto) {
  const q = [p.marca, p.descrizione].filter(Boolean).join(" ").trim() || p.ean;
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}
