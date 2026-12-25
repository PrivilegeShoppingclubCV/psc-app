// Solo server. Indirizzi ammessi per scaricare immagini dal server (niente richieste verso la rete interna).
import { publicBaseUrl } from "./ftp";

const FAL_HOSTS = ["fal.media", "fal.ai", "storage.googleapis.com"];

/** URL https di un'immagine di fal, oppure null. */
export function urlDiFal(raw: unknown) {
  try {
    const u = new URL(String(raw || ""));
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && FAL_HOSTS.some((d) => h === d || h.endsWith(`.${d}`)) ? u : null;
  } catch {
    return null;
  }
}

/** URL https della cartella foto del sito (foto e loghi), oppure null. */
export function urlDelSito(raw: unknown) {
  try {
    const u = new URL(String(raw || ""));
    const base = new URL(publicBaseUrl());
    const host = (h: string) => h.toLowerCase().replace(/^www\./, "");
    return u.protocol === "https:" && host(u.hostname) === host(base.hostname) ? u : null;
  } catch {
    return null;
  }
}
