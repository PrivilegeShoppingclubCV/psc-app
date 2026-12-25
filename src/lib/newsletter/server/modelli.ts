// Solo server. Generatori di immagini su fal (porta di psc-foto-prodotti/api/_modelli-immagine.js).
// Ognuno vuole i parametri in modo diverso: inputGeneratore() li prepara.

export const DEFAULT_MODEL = "fal-ai/nano-banana-2/edit";
export const DEFAULT_LLM = "google/gemini-2.5-flash";

const PIXEL_2K = 2048 * 2048;

/** Larghezza e altezza (multipli di 16) per un rapporto "4:5" a circa 2K. */
export function misura2K(ratio: string) {
  const [a, b] = String(ratio).split(":").map(Number);
  const r = a > 0 && b > 0 ? a / b : 1;
  const tondo = (x: number) => Math.max(16, Math.round(x / 16) * 16);
  return { width: tondo(Math.sqrt(PIXEL_2K * r)), height: tondo(Math.sqrt(PIXEL_2K / r)) };
}

const MODELLI: Record<string, (r: string) => Record<string, unknown>> = {
  "google/nano-banana-3/edit": (r) => ({ aspect_ratio: r, resolution: "2K", num_images: 1 }),
  "fal-ai/nano-banana-2/edit": (r) => ({ aspect_ratio: r, resolution: "2K", num_images: 1 }),
  "fal-ai/nano-banana-pro/edit": (r) => ({ aspect_ratio: r, resolution: "2K", num_images: 1 }),
  "fal-ai/nano-banana/edit": (r) => ({ aspect_ratio: r, num_images: 1 }),
  "bytedance/seedream/v5/pro/edit": (r) => ({ image_size: misura2K(r), num_images: 1 }),
  "fal-ai/flux-2-pro/edit": (r) => ({ image_size: misura2K(r) }),
};

export function modelloValido(id: unknown): id is string {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(MODELLI, id);
}

export function inputGeneratore(model: string, { prompt, imageUrls, aspectRatio }: { prompt: string; imageUrls: string[]; aspectRatio: string }) {
  return { prompt, image_urls: imageUrls, output_format: "png", ...MODELLI[model](aspectRatio) };
}
