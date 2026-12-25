// Solo server. Impostazioni condivise dello strumento foto (public.impostazioni, chiave
// 'foto_configurazione'): system prompt e modelli. Le stesse dello strumento foto, così
// cambiarle da lì vale anche qui. Senza riga salvata si usano i valori del codice.
import { DEFAULT_SYSTEM_PROMPT } from "../system-prompt";
import { DEFAULT_LLM, DEFAULT_MODEL, modelloValido } from "./modelli";
import type { AccessoFoto } from "./accesso";

export type ModelloAD = { id: string; label: string };
export type ConfigFoto = {
  systemPrompt: string;
  modelliArtDirector: ModelloAD[];
  defaultArtDirector: string;
  modelliImmagine: string[];
  defaultImmagine: string;
};

const AD_CODICE: ModelloAD[] = [
  { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash (veloce)" },
  { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro (più accurato)" },
  { id: "google/gemini-3-flash", label: "Gemini 3 Flash" },
  { id: "google/gemini-4-argon", label: "Gemini 4 Argon" },
];
const IMG_CODICE = [
  "fal-ai/nano-banana-2/edit",
  "google/nano-banana-3/edit",
  "fal-ai/nano-banana-pro/edit",
  "fal-ai/nano-banana/edit",
  "bytedance/seedream/v5/pro/edit",
  "fal-ai/flux-2-pro/edit",
];

export async function leggiConfigurazione(supabase: AccessoFoto["supabase"]): Promise<ConfigFoto> {
  const { data } = await supabase.rpc("foto_configurazione");
  const r = ((data as { configurazione?: Record<string, unknown> | null } | null)?.configurazione ?? null) as {
    system_prompt?: string | null;
    modelli_art_director?: { id?: string; label?: string }[];
    default_art_director?: string;
    modelli_immagine?: string[];
    default_immagine?: string;
  } | null;
  const ad = (r?.modelli_art_director ?? [])
    .filter((m) => m && typeof m.id === "string" && m.id.trim())
    .map((m) => ({ id: m.id!.trim(), label: (m.label ?? "").trim() || m.id!.trim() }));
  const img = (r?.modelli_immagine ?? []).filter((id) => modelloValido(id));
  const modelliArtDirector = ad.length ? ad : AD_CODICE;
  const modelliImmagine = img.length ? img : IMG_CODICE;
  return {
    systemPrompt: r?.system_prompt?.trim() ? r.system_prompt : DEFAULT_SYSTEM_PROMPT,
    modelliArtDirector,
    defaultArtDirector: modelliArtDirector.some((m) => m.id === r?.default_art_director) ? r!.default_art_director! : modelliArtDirector[0]?.id ?? DEFAULT_LLM,
    modelliImmagine,
    defaultImmagine: modelliImmagine.includes(r?.default_immagine ?? "") ? r!.default_immagine! : modelliImmagine[0] ?? DEFAULT_MODEL,
  };
}
