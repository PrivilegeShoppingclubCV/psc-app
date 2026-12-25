// GET /api/admin/newsletter/proxy?url=...
// Scarica dal server un'immagine di fal o del sito, così il browser la può usare nel canvas
// (export JPEG delle slide) anche quando l'originale non manda gli header CORS.
import { richiediAccessoFoto, rispondi } from "@/lib/newsletter/server/accesso";
import { urlDelSito, urlDiFal } from "@/lib/newsletter/server/indirizzi";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

const MAX_BYTES = 40 * 1024 * 1024;

export async function GET(req: Request) {
  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;
  const raw = new URL(req.url).searchParams.get("url") || "";
  const u = urlDiFal(raw) || urlDelSito(raw);
  if (!u) return rispondi(400, "Indirizzo immagine non consentito");
  const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(20000), cache: "no-store" }).catch(() => null);
  if (!r || !r.ok || !r.body) return rispondi(r?.status && r.status >= 400 ? r.status : 502, "Download immagine non riuscito");
  const tipo = r.headers.get("content-type") || "application/octet-stream";
  if (!/^image\//.test(tipo) && tipo !== "application/octet-stream") return rispondi(415, "La risposta non è un'immagine");
  if (Number(r.headers.get("content-length") || 0) > MAX_BYTES) return rispondi(413, "Immagine troppo grande");
  return new Response(r.body, { headers: { "Content-Type": tipo, "Cache-Control": "private, max-age=3600" } });
}
