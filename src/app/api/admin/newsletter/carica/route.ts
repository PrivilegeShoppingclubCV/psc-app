// POST /api/admin/newsletter/carica   body { ean, sourceUrl, generationId?, taglio? }
//
// Mette sul sito (FTP Aruba) la foto approvata, come «Conferma e carica» dello strumento foto:
//   FTP_DIR/<EAN>.png            quadrato PNG 2K scaricato qui da fal (troppo grande per passare dal browser)
//   FTP_DIR/verticali/<EAN>.jpg  verticale 4:5 1080×1350 per l'app, ricavata qui con sharp
//                                (taglio = zoom/spostamento scelti nel passo Foto; il PNG resta intero)
// poi la segna "sul sito" nel registro e la collega al prodotto in psc-app.
import { EAN_RE, richiediAccessoFoto, rispondi } from "@/lib/newsletter/server/accesso";
import { urlDiFal } from "@/lib/newsletter/server/indirizzi";
import { rettangoloTaglio, taglioValido } from "@/lib/newsletter/taglio";
import { HTACCESS, ftpMessage, publicBaseUrl, putFiles, variabiliFtpMancanti, type ErroreStato } from "@/lib/newsletter/server/ftp";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const MAX_PNG_BYTES = 40 * 1024 * 1024;
async function pngDaFal(raw: unknown) {
  const u = urlDiFal(raw);
  if (!u) throw Object.assign(new Error("Indirizzo della foto non valido"), { status: 400 });
  const r = await fetch(u, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!r) throw Object.assign(new Error("fal non risponde: riprova tra poco"), { status: 504 });
  if (!r.ok) throw Object.assign(new Error("Non riesco a scaricare la foto da fal (forse è scaduta: rigenerala)"), { status: 502 });
  const buf = Buffer.from(await r.arrayBuffer());
  if (!(buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47)) throw Object.assign(new Error("La foto di fal non è un PNG"), { status: 502 });
  if (buf.length > MAX_PNG_BYTES) throw Object.assign(new Error("PNG troppo grande"), { status: 413 });
  return buf;
}

export async function POST(req: Request) {
  const mancano = variabiliFtpMancanti();
  if (mancano.length) return rispondi(500, `Collegamento al sito non configurato: mancano su Vercel ${mancano.join(", ")}`);
  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;
  const { supabase } = accesso;

  const inizio = Date.now();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ean = String(body.ean || "").trim();
  if (!EAN_RE.test(ean)) return rispondi(400, "EAN non valido (servono 8–14 cifre)");

  try {
    const png = await pngDaFal(body.sourceUrl);
    const { default: sharp } = await import("sharp");
    const meta = await sharp(png).metadata();
    const rett = rettangoloTaglio(meta.width ?? 2048, meta.height ?? 2048, taglioValido(body.taglio));
    const verticale = await sharp(png)
      .extract(rett)
      .resize(1080, 1350, { fit: "cover", position: "centre", kernel: "lanczos3" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
    await putFiles(
      [
        { dir: "", name: ".htaccess", buf: Buffer.from(HTACCESS) },
        { dir: "", name: `${ean}.png`, buf: png },
        { dir: "verticali", name: `${ean}.jpg`, buf: verticale },
      ],
      inizio,
    );
  } catch (e) {
    const err = e as ErroreStato;
    console.error("[newsletter/carica]", err);
    return rispondi(err.status === 504 ? 504 : err.status && err.status < 500 ? err.status : 502, err.status ? err.message : ftpMessage(err));
  }

  const gid = Number(body.generationId);
  if (Number.isInteger(gid) && gid > 0) {
    const { error } = await supabase.rpc("foto_segna_sul_sito", { p_id: gid });
    if (error) console.error("[registro foto] sul sito", error);
  }
  const base = publicBaseUrl();
  const urlVerticale = `${base}/verticali/${ean}.jpg`;
  const { data, error } = await supabase.rpc("foto_collega_prodotto", { p_ean: ean, p_url: urlVerticale });
  if (error) console.error("[newsletter/carica] collega", error);
  return Response.json({ url: `${base}/${ean}.png`, verticale: urlVerticale, inApp: error ? null : Number(data) > 0 });
}
