// Taglio verticale 4:5 per l'app (1080×1350). La foto originale resta intera a 2K:
// zoom e spostamento valgono solo per questo taglio. Stesso calcolo nell'anteprima e sul server.

export type Taglio = {
  /** 1 = taglio più largo possibile, fino a 3. */
  zoom: number;
  /** Spostamento da -1 (tutto a sinistra / in alto) a 1 (tutto a destra / in basso). */
  x: number;
  y: number;
};

export const TAGLIO_BASE: Taglio = { zoom: 1, x: 0, y: 0 };
export const ZOOM_MAX = 3;

const limita = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? n : 0));

export function taglioValido(t: unknown): Taglio {
  const o = (t && typeof t === "object" ? t : {}) as Partial<Taglio>;
  return { zoom: limita(Number(o.zoom ?? 1), 1, ZOOM_MAX), x: limita(Number(o.x ?? 0), -1, 1), y: limita(Number(o.y ?? 0), -1, 1) };
}

export const eTaglioBase = (t?: Taglio) => !t || (t.zoom === 1 && t.x === 0 && t.y === 0);

/** Rettangolo 4:5 da ritagliare da una foto larga w e alta h, in pixel interi. */
export function rettangoloTaglio(w: number, h: number, t: Taglio) {
  const { zoom, x, y } = taglioValido(t);
  let cw = Math.min(w, h * 0.8);
  let ch = cw / 0.8;
  cw /= zoom;
  ch /= zoom;
  const left = (w - cw) / 2 + (x * (w - cw)) / 2;
  const top = (h - ch) / 2 + (y * (h - ch)) / 2;
  const L = Math.max(0, Math.round(left));
  const T = Math.max(0, Math.round(top));
  return { left: L, top: T, width: Math.min(w - L, Math.round(cw)), height: Math.min(h - T, Math.round(ch)) };
}
