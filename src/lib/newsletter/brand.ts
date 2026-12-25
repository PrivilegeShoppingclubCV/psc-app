// Loghi dei brand: stessa regola dello strumento foto e del generatore newsletter.

/** "Dolce & Gabbana" → "dolce-gabbana" */
export function slugBrand(nome: string): string {
  return String(nome || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

export type LogoBrand = { slug: string; nome?: string; url: string; v: string };

/**
 * Il logo del prodotto: prima per marca (colonna Marca del gestionale), poi come il generatore
 * newsletter, dalle prime parole della descrizione. Vince il nome più lungo ("Guess Jeans" batte "Guess").
 */
export function trovaLogo(marca: string | null | undefined, descrizione: string, loghi: LogoBrand[]): LogoBrand | null {
  const m = slugBrand(marca ?? "");
  if (m) {
    const esatto = loghi.find((l) => l.slug === m);
    if (esatto) return esatto;
  }
  const d = slugBrand(descrizione);
  let best: LogoBrand | null = null;
  for (const l of loghi) {
    for (const t of [m, d]) {
      if (t && (t === l.slug || t.startsWith(l.slug + "-")) && (!best || l.slug.length > best.slug.length)) best = l;
    }
  }
  return best;
}

/** Indirizzo del logo con la versione, così un logo sostituito non resta in memoria. */
export function urlLogo(l: LogoBrand) {
  return `${l.url}${l.v ? `?v=${encodeURIComponent(l.v)}` : ""}`;
}
