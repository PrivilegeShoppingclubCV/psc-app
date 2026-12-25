// GET /api/admin/newsletter/stato → cosa è configurato su Vercel (solo sì/no, mai le chiavi),
// spesa di oggi e modelli disponibili per Art Director e generazione.
import { richiediAccessoFoto, spesaOggi } from "@/lib/newsletter/server/accesso";
import { leggiConfigurazione } from "@/lib/newsletter/server/configurazione";
import { publicBaseUrl, variabiliFtpMancanti } from "@/lib/newsletter/server/ftp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;
  const [spesa, config] = await Promise.all([spesaOggi(accesso.supabase), leggiConfigurazione(accesso.supabase)]);
  const env = (n: string) => Boolean(String(process.env[n] || "").trim());
  return Response.json(
    {
      fal: env("FAL_KEY"),
      ftpMancanti: variabiliFtpMancanti(),
      ricerca: env("BRAVE_API_KEY") ? "brave" : env("SERPAPI_KEY") ? "serpapi" : null,
      fotoBase: publicBaseUrl(),
      spesa,
      modelliArtDirector: config.modelliArtDirector,
      defaultArtDirector: config.defaultArtDirector,
      modelliImmagine: config.modelliImmagine,
      defaultImmagine: config.defaultImmagine,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
