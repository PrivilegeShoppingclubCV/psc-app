// Controllo che una pagina web parli proprio del prodotto con quell'EAN (porta di psc-foto-prodotti/api/_corrispondenze.js).
// Nessuna IA: dati schema.org della pagina più il testo.
/* eslint-disable @typescript-eslint/no-explicit-any */

const PAROLE_VUOTE = new Set(
  "con per una uno del della dei delle degli dal dalla nel nella sul sulla tra fra set pezzi pezzo paia colore misura taglia confezione the and for with".split(" "),
);

export function norm(s: unknown): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Parole utili della descrizione: almeno 4 lettere, niente parole vuote né numeri puri. */
export function paroleChiave(descrizione: unknown): string[] {
  const viste = new Set<string>();
  for (const p of norm(descrizione).split(" ")) {
    if (p.length < 4 || PAROLE_VUOTE.has(p) || /^\d+$/.test(p)) continue;
    viste.add(p);
  }
  return [...viste];
}

/** Stesso codice anche con zeri davanti (GTIN-14 = "0" + EAN-13, UPC-12 = EAN-13 senza lo "0"). */
export function stessoCodice(a: unknown, b: unknown): boolean {
  const x = String(a || "").replace(/\D/g, "").replace(/^0+/, "");
  const y = String(b || "").replace(/\D/g, "").replace(/^0+/, "");
  return x.length >= 7 && x === y;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Tutti gli oggetti dei blocchi JSON-LD, anche dentro @graph, array e offerte. */
function oggettiJsonLd(html: string): any[] {
  const out: any[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let data;
    try {
      data = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const visita = (o: any, prof: number): void => {
      if (!o || typeof o !== "object" || prof > 6) return;
      if (Array.isArray(o)) return o.forEach((x) => visita(x, prof + 1));
      out.push(o);
      for (const k of ["@graph", "mainEntity", "itemListElement", "item", "hasVariant", "isVariantOf"]) visita(o[k], prof + 1);
    };
    visita(data, 0);
  }
  return out;
}

function tipo(o: any): string[] {
  const t = o["@type"];
  return (Array.isArray(t) ? t : [t]).map((x) => String(x || "").toLowerCase());
}

function primaImmagine(img: any): string | null {
  if (!img) return null;
  if (typeof img === "string") return img;
  if (Array.isArray(img)) {
    for (const x of img) {
      const u = primaImmagine(x);
      if (u) return u;
    }
    return null;
  }
  if (typeof img === "object") return img.contentUrl || img.url || null;
  return null;
}

function codiciProdotto(o: any): string[] {
  const codici: string[] = [];
  for (const k of ["gtin", "gtin8", "gtin12", "gtin13", "gtin14", "ean", "isbn", "productID", "mpn", "sku"]) {
    const v = o[k];
    (Array.isArray(v) ? v : [v]).forEach((x) => x != null && codici.push(String(x)));
  }
  for (const off of [].concat(o.offers || [])) {
    if (off && typeof off === "object") for (const k of ["gtin", "gtin13", "gtin14", "gtin12", "gtin8"]) off[k] && codici.push(String(off[k]));
  }
  return codici;
}

function meta(html: string, nome: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${nome}["'][^>]*>`, "i");
  const tag = re.exec(html)?.[0];
  const c = tag && /content=["']([^"']+)["']/i.exec(tag);
  return c ? decodeEntities(c[1]) : null;
}

function testoPagina(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  );
}

/**
 * Esamina una pagina. Restituisce { accettata, immagine, motivi, punteggio }.
 * @param {string} html
 * @param {string} urlPagina  per trasformare gli indirizzi relativi delle immagini
 * @param {{ ean: string, marca?: string, descrizione?: string }} prodotto
 */
export function esaminaPagina(html: string, urlPagina: string, prodotto: { ean: string; marca?: string; descrizione?: string }) {
  const ean = String(prodotto.ean || "").trim();
  const oggetti = oggettiJsonLd(html);
  const prodotti = oggetti.filter((o) => tipo(o).some((t) => t === "product" || t === "productmodel" || t === "individualproduct"));
  const conGtin = prodotti.find((o) => codiciProdotto(o).some((c) => stessoCodice(c, ean)));

  // Microdati (itemprop="gtin13" content="...") per i siti senza JSON-LD.
  const microGtin = [...html.matchAll(/itemprop=["']gtin(?:8|12|13|14)?["'][^>]*?(?:content=["']([^"']+)["'])?[^>]*>([^<]*)/gi)]
    .some((m) => stessoCodice(m[1] || m[2], ean));

  const titolo = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "");
  const testo = norm(`${titolo} ${meta(html, "og:title") || ""} ${testoPagina(html)} ${conGtin?.name || ""}`);
  const eanNelTesto = new RegExp(`(^|\\D)0*${ean.replace(/^0+/, "")}(\\D|$)`).test(testoPagina(html));

  const marca = norm(prodotto.marca);
  const marcaTrovata = !!marca && (` ${testo} `.includes(` ${marca} `) || norm(conGtin?.brand?.name || conGtin?.brand || "") === marca);
  const parole = paroleChiave(prodotto.descrizione);
  // Inizio di parola senza l'ultima lettera: "orecchini" trova anche "orecchino".
  const paroleTrovate = parole.filter((p) => ` ${testo}`.includes(` ${p.slice(0, -1)}`));
  const descrizioneOk = parole.length ? paroleTrovate.length >= Math.min(2, parole.length) : false;

  const gtinOk = !!conGtin || microGtin;
  const motivi = [];
  if (gtinOk) motivi.push("EAN nella scheda prodotto");
  else if (eanNelTesto) motivi.push("EAN nel testo");
  if (marcaTrovata) motivi.push("marca");
  if (descrizioneOk) motivi.push(`descrizione (${paroleTrovate.slice(0, 4).join(", ")})`);

  const accettata = (gtinOk && (marcaTrovata || descrizioneOk)) || (eanNelTesto && marcaTrovata && descrizioneOk);
  const punteggio = (gtinOk ? 4 : eanNelTesto ? 2 : 0) + (marcaTrovata ? 1 : 0) + paroleTrovate.length * 0.25;

  const grezza = primaImmagine(conGtin?.image) || primaImmagine(prodotti[0]?.image) || meta(html, "og:image") || meta(html, "twitter:image");
  let immagine = null;
  if (grezza) {
    try {
      const u = new URL(grezza, urlPagina);
      if (u.protocol === "https:" || u.protocol === "http:") immagine = u.href;
    } catch {
      /* indirizzo non valido */
    }
  }
  return { accettata: accettata && !!immagine, immagine, motivi, punteggio };
}
