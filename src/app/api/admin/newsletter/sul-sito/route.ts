// POST /api/admin/newsletter/sul-sito { eans: string[] } → { sulSito: { [ean]: true | false | null } }
// Quali prodotti hanno già <EAN>.png sul sito. Lo chiede il server con una HEAD per EAN, pochi alla volta:
// il browser con un <img> scaricava ogni PNG 2K intero (7-8 MB) uno dopo l'altro, e per minuti i prodotti
// più in basso risultavano «Da fare» anche con la foto già sul sito.
// null = non sono riuscito a saperlo (rete, Aruba lento): il browser riprova da sé.
import { EAN_RE, richiediAccessoFoto, rispondi } from "@/lib/newsletter/server/accesso";
import { publicBaseUrl } from "@/lib/newsletter/server/ftp";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const MAX_EAN = 300;
const IN_PARALLELO = 8;

async function controlla(url: string): Promise<boolean | null> {
  for (let tentativo = 0; tentativo < 2; tentativo++) {
    const r = await fetch(url, { method: "HEAD", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(10000) }).catch(() => null);
    if (r?.ok) return true;
    if (r && (r.status === 404 || r.status === 410)) return false;
  }
  return null;
}

export async function POST(req: Request) {
  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;
  const body = (await req.json().catch(() => null)) as { eans?: unknown } | null;
  const eans = Array.isArray(body?.eans) ? [...new Set(body.eans.map((e) => String(e).trim()).filter((e) => EAN_RE.test(e)))] : [];
  if (!eans.length) return rispondi(400, "Nessun EAN valido");
  if (eans.length > MAX_EAN) return rispondi(400, `Al massimo ${MAX_EAN} EAN alla volta`);

  const base = publicBaseUrl();
  const sulSito: Record<string, boolean | null> = {};
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(IN_PARALLELO, eans.length) }, async () => {
      while (i < eans.length) {
        const ean = eans[i++];
        sulSito[ean] = await controlla(`${base}/${encodeURIComponent(ean)}.png?v=${Date.now()}`);
      }
    }),
  );
  return Response.json({ sulSito }, { headers: { "Cache-Control": "no-store" } });
}
