// Libreria dei loghi dei brand sul sito: FTP_DIR/loghi/<brand>.<png|jpg|webp|svg> (la stessa dello strumento foto).
//
// GET  /api/admin/newsletter/loghi            → { loghi: [{ slug, nome, file, url, v }] } letto via FTP, riscrive loghi/elenco.json
// GET  /api/admin/newsletter/loghi?veloce=1   → lo stesso elenco letto da loghi/elenco.json sul sito (niente FTP)
// POST { nome, dataUrl }                      → carica o sostituisce il logo del brand
// POST { elimina: "slug" }                    → cancella il logo
import { richiediAccessoFoto, rispondi } from "@/lib/newsletter/server/accesso";
import { elencaCartella, ftpMessage, publicBaseUrl, putFiles, rimuoviFile, variabiliFtpMancanti } from "@/lib/newsletter/server/ftp";
import { slugBrand } from "@/lib/newsletter/brand";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const DIR = "loghi";
const MAX_BYTES = 3 * 1024 * 1024;
const ESTENSIONI = ["png", "jpg", "webp", "svg"];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

type Logo = { slug: string; nome: string; file: string; url: string; v: string };

const nomeDaSlug = (slug: string) => slug.split("-").map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");

/** Riconosce il formato dai primi byte, non dal nome del file. */
function tipoImmagine(buf: Buffer) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return "png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  const testa = buf.toString("utf8", 0, Math.min(buf.length, 2048)).replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(testa)) return "svg";
  return null;
}

/** Un SVG con codice dentro (script, link esterni) non va sul sito. */
function svgSicuro(buf: Buffer) {
  return !/<script|<foreignObject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|<!ENTITY|xlink:href\s*=\s*["']\s*(?!#|data:image\/)/i.test(buf.toString("utf8"));
}

async function elencoFtp(): Promise<Logo[]> {
  const files = await elencaCartella(DIR);
  const base = publicBaseUrl();
  return files
    .filter((f) => f.isFile)
    .map((f) => {
      const m = /^([a-z0-9-]+)\.(png|jpg|webp|svg)$/.exec(f.name);
      if (!m) return null;
      const quando = f.modifiedAt ? f.modifiedAt.getTime() : 0;
      return { slug: m[1], nome: nomeDaSlug(m[1]), file: f.name, url: `${base}/${DIR}/${f.name}`, v: `${quando}-${Math.max(1, Math.round(f.size / 1024))}` };
    })
    .filter((x): x is Logo => !!x)
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

/** loghi/elenco.json sul sito: lo legge anche il generatore newsletter di prima. */
async function scriviIndice(loghi: Logo[]) {
  const indice = { aggiornato: new Date().toISOString(), loghi: loghi.map(({ slug, file, url, v }) => ({ slug, file, url, v })) };
  try {
    await putFiles([{ dir: DIR, name: "elenco.json", buf: Buffer.from(JSON.stringify(indice)) }], Date.now());
  } catch (e) {
    console.error("[loghi] elenco.json", e);
  }
}

async function elencoVeloce(): Promise<Logo[] | null> {
  const r = await fetch(`${publicBaseUrl()}/${DIR}/elenco.json?t=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!r?.ok) return null;
  const d = (await r.json().catch(() => null)) as { loghi?: { slug?: string; file?: string; url?: string; v?: string }[] } | null;
  if (!Array.isArray(d?.loghi)) return null;
  return d.loghi
    .filter((l) => typeof l.slug === "string" && SLUG_RE.test(l.slug) && typeof l.url === "string")
    .map((l) => ({ slug: l.slug!, nome: nomeDaSlug(l.slug!), file: l.file ?? "", url: l.url!, v: String(l.v ?? "") }));
}

export async function GET(req: Request) {
  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;
  if (new URL(req.url).searchParams.get("veloce")) {
    const loghi = await elencoVeloce();
    if (loghi) return Response.json({ loghi }, { headers: { "Cache-Control": "no-store" } });
  }
  const mancano = variabiliFtpMancanti();
  if (mancano.length) return rispondi(500, `Collegamento al sito non configurato: mancano su Vercel ${mancano.join(", ")}`);
  try {
    const loghi = await elencoFtp();
    await scriviIndice(loghi);
    return Response.json({ loghi }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[loghi]", err);
    return rispondi(502, ftpMessage(err));
  }
}

export async function POST(req: Request) {
  const mancano = variabiliFtpMancanti();
  if (mancano.length) return rispondi(500, `Collegamento al sito non configurato: mancano su Vercel ${mancano.join(", ")}`);
  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  try {
    if (body.elimina) {
      const slug = String(body.elimina);
      if (!SLUG_RE.test(slug)) return rispondi(400, "Nome del logo non valido");
      await rimuoviFile(ESTENSIONI.map((e) => `${DIR}/${slug}.${e}`));
      await scriviIndice(await elencoFtp());
      return Response.json({ ok: true });
    }

    const slug = slugBrand(String(body.nome || ""));
    if (!slug) return rispondi(400, "Scrivi il nome del brand");
    const buf = Buffer.from(String(body.dataUrl || "").replace(/^data:[^,]*,/, ""), "base64");
    if (!buf.length) return rispondi(400, "Manca il file del logo");
    if (buf.length > MAX_BYTES) return rispondi(413, "Logo troppo grande (massimo 3 MB)");
    const ext = tipoImmagine(buf);
    if (!ext) return rispondi(400, "Formato non supportato: usa PNG, JPG, WEBP o SVG");
    if (ext === "svg" && !svgSicuro(buf)) return rispondi(400, "Questo SVG contiene codice (script o link esterni): esportalo di nuovo come SVG semplice o come PNG");
    const file = `${slug}.${ext}`;
    await putFiles([{ dir: DIR, name: file, buf }], Date.now());
    await rimuoviFile(ESTENSIONI.filter((e) => e !== ext).map((e) => `${DIR}/${slug}.${e}`)).catch((e) => console.error("[loghi] pulizia", e));
    const loghi = await elencoFtp();
    await scriviIndice(loghi);
    const logo = loghi.find((l) => l.slug === slug);
    return Response.json({ logo: logo ?? { slug, nome: nomeDaSlug(slug), file, url: `${publicBaseUrl()}/${DIR}/${file}`, v: String(Date.now()) } });
  } catch (err) {
    console.error("[loghi]", err);
    return rispondi(502, ftpMessage(err));
  }
}
