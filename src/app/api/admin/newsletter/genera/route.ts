// POST /api/admin/newsletter/genera
// Body: { ean, imageDataUrl, productText, nota?, llmModel?, imageModel?, sovrascritta? }
//
// Stessi due passaggi dello strumento foto:
//  1. Art Director (OpenRouter via fal) guarda la foto di partenza + il testo del prodotto e restituisce un JSON.
//  2. Il generatore (Nano Banana ecc.) riceve foto + JSON e fa la foto ambientata quadrata a 2K.
// FAL_KEY resta sul server. Prima di chiamare fal controlla il tetto di spesa del giorno.
// Restituisce { url, prompt, artDirector, generationId, spesa }.

/* eslint-disable @typescript-eslint/no-explicit-any */
import { EAN_RE, registra, richiediAccessoFoto, rispondi, spesaOggi } from "@/lib/newsletter/server/accesso";
import {
  REGOLA_ETICHETTE_ART_DIRECTOR,
  REGOLA_ETICHETTE_GENERATORE,
  REGOLA_FOOD_ART_DIRECTOR,
  REGOLA_FOOD_GENERATORE,
  REGOLA_INQUADRATURA_ART_DIRECTOR,
  REGOLA_INQUADRATURA_GENERATORE,
  REGOLA_PERSONE_ART_DIRECTOR,
  REGOLA_PERSONE_GENERATORE,
  chiediArtDirector,
  formatError,
  jsonDaLlm,
  jsonLeggibile,
} from "@/lib/newsletter/server/art-director";
import { leggiConfigurazione } from "@/lib/newsletter/server/configurazione";
import { inputGeneratore } from "@/lib/newsletter/server/modelli";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const ASPECT = "1:1";

function testoPerArtDirector(productText: string, nota: string) {
  const base = `${productText}\n\n${REGOLA_INQUADRATURA_ART_DIRECTOR}\n\n${REGOLA_PERSONE_ART_DIRECTOR}\n\n${REGOLA_FOOD_ART_DIRECTOR}\n\n${REGOLA_ETICHETTE_ART_DIRECTOR}`;
  if (!nota) return base;
  return `${base}

MANDATORY CLIENT ART DIRECTION (highest priority): "${nota}"
This direction overrides SCENE IDEATION, the lifestyle setting and every other scene rule. If it asks for a studio backdrop, a plain or white background, or any specific setting, use exactly that and do not invent another environment (no streets, rooms or landscapes unless asked). Keep only the rules it does not contradict (centering, small product size with empty space around it, faceless model). Write it explicitly into scene_ideation and into the Prompt.`;
}

function extractImageUrl(data: any): string | null {
  if (!data) return null;
  if (typeof data === "string" && /^https?:\/\//.test(data)) return data;
  if (typeof data !== "object") return null;
  const first = (list: any) => {
    if (!Array.isArray(list) || !list[0]) return null;
    const f = list[0];
    if (typeof f === "string") return f;
    return f && typeof f.url === "string" ? f.url : null;
  };
  const direct =
    first(data.images) ||
    first(data.image_urls) ||
    (typeof data.image === "string" ? data.image : null) ||
    (data.image && typeof data.image === "object" ? data.image.url : null) ||
    (typeof data.url === "string" ? data.url : null);
  if (direct) return direct;
  if (data.output) return extractImageUrl(data.output);
  if (data.data) return extractImageUrl(data.data);
  for (const v of Object.values(data)) {
    if (v && typeof v === "object") {
      const nested = extractImageUrl(v);
      if (nested) return nested;
    }
  }
  return null;
}

function dataUrlToBlob(dataUrl: string) {
  const m = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(dataUrl);
  if (!m) throw Object.assign(new Error("Foto di partenza non valida"), { status: 400 });
  return new Blob([Uint8Array.from(Buffer.from(m[2], "base64"))], { type: m[1] });
}

export async function POST(req: Request) {
  const falKey = String(process.env.FAL_KEY || "").trim();
  if (!falKey) return rispondi(500, "Manca FAL_KEY nelle Environment Variables di Vercel");

  const accesso = await richiediAccessoFoto();
  if (accesso instanceof Response) return accesso;
  const { supabase } = accesso;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ean = String(body.ean || "").trim();
  if (!EAN_RE.test(ean)) return rispondi(400, "EAN non valido (servono 8–14 cifre)");
  const productText = String(body.productText || "").trim().slice(0, 1000);
  const nota = String(body.nota || "").replace(/\s+/g, " ").trim().slice(0, 500);
  const imageDataUrl = String(body.imageDataUrl || "");
  if (!imageDataUrl) return rispondi(400, "Manca la foto di partenza");
  if (imageDataUrl.length > 4_200_000) return rispondi(413, "Foto di partenza troppo grande");
  if (!productText) return rispondi(400, "Manca il testo del prodotto");

  // Tetto di spesa: tutti insieme, giornata di Roma. Senza la funzione SQL non si genera.
  const spesa = await spesaOggi(supabase);
  if (!spesa) return rispondi(500, "Manca il controllo di spesa: esegui il file SQL crea-newsletter.sql su Supabase");
  if (spesa.tetto > 0 && spesa.spesa + spesa.costo > spesa.tetto + 1e-9)
    return rispondi(429, `Raggiunto il tetto di spesa di oggi (${spesa.tetto.toLocaleString("it-IT")} €): si riparte da mezzanotte, oppure alza il tetto in Crea newsletter → Impostazioni.`, { spesa });

  const config = await leggiConfigurazione(supabase);
  const llmModel = config.modelliArtDirector.some((m) => m.id === body.llmModel) ? String(body.llmModel) : config.defaultArtDirector;
  const model = config.modelliImmagine.includes(String(body.imageModel)) ? String(body.imageModel) : config.defaultImmagine;
  const sovrascritta = body.sovrascritta === true;
  const inizio = Date.now();

  try {
    const { fal } = await import("@fal-ai/client");
    fal.config({ credentials: falKey });
    const imageUrl = await fal.storage.upload(dataUrlToBlob(imageDataUrl));

    const llm = await chiediArtDirector(fal as any, {
      model: llmModel,
      systemPrompt: config.systemPrompt,
      prompt: testoPerArtDirector(productText, nota),
      imageUrls: [imageUrl],
    });
    const grezzo = String(llm?.data?.output || "");
    const json = jsonDaLlm(grezzo);
    if (!json) throw new Error("L'Art Director non ha restituito un JSON valido con il campo Prompt");
    const chiave = Object.keys(json).find((k) => k.toLowerCase() === "prompt")!;
    const aggiunte = `${nota ? ` Mandatory art direction from the client, follow it exactly: "${nota}".` : ""} Square 1:1 format, cropped later to a 4:5 vertical card and to a wide horizontal banner. ${REGOLA_INQUADRATURA_GENERATORE} ${REGOLA_PERSONE_GENERATORE} ${REGOLA_FOOD_GENERATORE} ${REGOLA_ETICHETTE_GENERATORE}`;
    // Come nello strumento foto (scelta di Daniele): al generatore va tutto il JSON dell'Art Director.
    const promptFinale = `${JSON.stringify(json)}${aggiunte}`;

    const result = await fal.subscribe(model, {
      input: inputGeneratore(model, { prompt: promptFinale, imageUrls: [imageUrl], aspectRatio: ASPECT }),
      logs: false,
    });
    const url = extractImageUrl((result as any)?.data) || extractImageUrl(result);
    if (!url) throw Object.assign(new Error("fal non ha restituito un'immagine"), { status: 502 });

    const generationId = await registra(supabase, {
      p_ean: ean,
      p_esito: "ok",
      p_durata_ms: Date.now() - inizio,
      p_modello: model,
      p_modello_testo: llmModel,
      p_sovrascritta: sovrascritta,
    });
    return Response.json({
      url,
      prompt: String(json[chiave] ?? ""),
      artDirector: jsonLeggibile(grezzo),
      generationId,
      spesa: { ...spesa, spesa: spesa.spesa + spesa.costo, foto: spesa.foto + 1 },
    });
  } catch (err: any) {
    console.error("[newsletter/genera]", err);
    const message = formatError(err);
    await registra(supabase, {
      p_ean: ean,
      p_esito: "errore",
      p_durata_ms: Date.now() - inizio,
      p_modello: model,
      p_modello_testo: llmModel,
      p_errore: message,
      p_sovrascritta: sovrascritta,
    });
    const status = err?.status >= 400 && err?.status < 600 ? err.status : 500;
    return rispondi(status, message);
  }
}
