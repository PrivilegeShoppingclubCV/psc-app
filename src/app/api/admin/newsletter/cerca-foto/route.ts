// POST /api/admin/newsletter/cerca-foto   body { ean, marca?, descrizione? }
//   → { trovata: true, immagine: "data:image/...;base64,...", fonte, motivi }
//   → { trovata: false, message }
//
// Cerca la foto di partenza dall'EAN, come «Trova foto per EAN» dello strumento foto:
// 1. cerca l'EAN con Brave Search API (o SerpApi); 2. apre le prime pagine e tiene solo
// quelle che corrispondono davvero (EAN nella scheda + marca o descrizione, vedi corrispondenze.ts);
// 3. restituisce la foto principale. Non genera e non carica niente.
// Variabili su Vercel (una delle due): BRAVE_API_KEY, SERPAPI_KEY.
import { lookup } from "node:dns/promises";
import net from "node:net";
import { EAN_RE, richiediAccessoFoto, rispondi } from "@/lib/newsletter/server/accesso";
import { esaminaPagina } from "@/lib/newsletter/server/corrispondenze";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

const PAGINE_MAX = 6;
const HTML_MAX = 2 * 1024 * 1024;
const IMG_MAX = 3 * 1024 * 1024; // la risposta non può superare 4,5 MB
const TIMEOUT_MS = 7000;
const UA = "Mozilla/5.0 (compatible; psc-app-newsletter/1.0)";
const SALTA = /(^|\.)(google\.[a-z.]+|youtube\.com|facebook\.com|instagram\.com|pinterest\.[a-z.]+|tiktok\.com|x\.com|twitter\.com|wikipedia\.org)$/i;

const env = (n: string) => String(process.env[n] || "").trim();

function servizio() {
  if (env("BRAVE_API_KEY")) return "brave";
  if (env("SERPAPI_KEY")) return "serpapi";
  return null;
}

/** Blocca gli indirizzi interni: la funzione non deve leggere la rete di Vercel. */
function ipPrivato(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const s = ip.toLowerCase();
  if (s.startsWith("::ffff:")) return ipPrivato(s.slice(7));
  return s === "::" || s === "::1" || s.startsWith("fc") || s.startsWith("fd") || s.startsWith("fe80");
}

async function indirizzoSicuro(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || (u.port && !["80", "443"].includes(u.port))) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return ipPrivato(host) ? null : u;
  try {
    const ips = await lookup(host, { all: true });
    if (!ips.length || ips.some((x) => ipPrivato(x.address))) return null;
  } catch {
    return null;
  }
  return u;
}

/** fetch con tempo massimo, limite di dimensione e redirect controllati uno per uno. */
async function scarica(raw: string, { max, accetta }: { max: number; accetta: string }) {
  let url = raw;
  for (let salti = 0; salti < 4; salti++) {
    const u = await indirizzoSicuro(url);
    if (!u) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(u, { redirect: "manual", signal: ctrl.signal, headers: { "User-Agent": UA, Accept: accetta } });
      const dove = r.headers.get("location");
      if (r.status >= 300 && r.status < 400 && dove) {
        url = new URL(dove, u).href;
        continue;
      }
      if (!r.ok || !r.body) return null;
      const tipo = r.headers.get("content-type") || "";
      const pezzi: Uint8Array[] = [];
      let tot = 0;
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        tot += value.length;
        if (tot > max) {
          ctrl.abort();
          return null;
        }
        pezzi.push(value);
      }
      return { buf: Buffer.concat(pezzi), tipo, url: u.href };
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }
  return null;
}

async function cercaBrave(ean: string): Promise<string[]> {
  const r = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(`"${ean}"`)}&count=10`, {
    headers: { Accept: "application/json", "X-Subscription-Token": env("BRAVE_API_KEY") },
  });
  if (!r.ok) throw Object.assign(new Error(`Ricerca Brave non riuscita (${r.status})`), { status: 502 });
  const d = (await r.json()) as { web?: { results?: { url?: string }[] } };
  return (d.web?.results || []).map((x) => x.url || "").filter(Boolean);
}

async function cercaSerpApi(ean: string): Promise<string[]> {
  const r = await fetch(`https://serpapi.com/search.json?engine=google&num=10&q=${encodeURIComponent(ean)}&api_key=${encodeURIComponent(env("SERPAPI_KEY"))}`);
  if (!r.ok) throw Object.assign(new Error(`Ricerca SerpApi non riuscita (${r.status})`), { status: 502 });
  const d = (await r.json()) as { organic_results?: { link?: string }[] };
  return (d.organic_results || []).map((x) => x.link || "").filter(Boolean);
}

export async function POST(req: Request) {
  if (!servizio()) return rispondi(500, "Manca BRAVE_API_KEY (o SERPAPI_KEY) nelle Environment Variables di Vercel");
  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const prodotto = {
    ean: String(body.ean || "").trim(),
    marca: String(body.marca || "").slice(0, 120),
    descrizione: String(body.descrizione || "").slice(0, 300),
  };
  if (!EAN_RE.test(prodotto.ean)) return rispondi(400, "EAN non valido (servono 8–14 cifre)");

  try {
    const risultati = servizio() === "brave" ? await cercaBrave(prodotto.ean) : await cercaSerpApi(prodotto.ean);
    const pagine = risultati
      .filter((u) => {
        try {
          return !SALTA.test(new URL(u).hostname);
        } catch {
          return false;
        }
      })
      .slice(0, PAGINE_MAX);

    const esami = await Promise.all(
      pagine.map(async (url) => {
        const p = await scarica(url, { max: HTML_MAX, accetta: "text/html,application/xhtml+xml" });
        if (!p || !/html|xml/i.test(p.tipo)) return null;
        return { url: p.url, ...esaminaPagina(p.buf.toString("utf8"), p.url, prodotto) };
      }),
    );
    const buone = esami.filter((e) => e && e.accettata).sort((a, b) => b!.punteggio - a!.punteggio);
    for (const e of buone) {
      const img = await scarica(e!.immagine!, { max: IMG_MAX, accetta: "image/avif,image/webp,image/png,image/jpeg,image/*" });
      if (!img || !/^image\/(jpeg|png|webp|avif|gif)/i.test(img.tipo) || img.buf.length < 5000) continue;
      return Response.json({
        trovata: true,
        immagine: `data:${img.tipo.split(";")[0]};base64,${img.buf.toString("base64")}`,
        fonte: e!.url,
        motivi: e!.motivi,
      });
    }
    const controllate = esami.filter(Boolean).length;
    return Response.json({
      trovata: false,
      message: risultati.length
        ? `Nessuna pagina sicura: controllate ${controllate} pagine, nessuna con EAN e marca/descrizione insieme`
        : "La ricerca non ha trovato pagine con questo EAN",
    });
  } catch (err) {
    console.error("[newsletter/cerca-foto]", err);
    const e = err as Error & { status?: number };
    return rispondi(e.status || 500, e.message || "Ricerca non riuscita");
  }
}
