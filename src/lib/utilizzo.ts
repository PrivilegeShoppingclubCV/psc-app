"use client";

// Statistiche d'uso dell'app per la Panoramica admin (tab «Utilizzo app»).
// Si registra solo: aperture dell'app, sezioni guardate, tessera mostrata, se
// l'app è installata, tipo di dispositivo (iPhone/Android/computer) e lingua.
// Tutto finisce in Supabase (public.app_utilizzo), nessun servizio esterno.
// Se la rete non c'è o qualcosa va storto, non succede niente: l'app non aspetta.

import { createClient } from "@/lib/supabase/client";

export type Sezione =
  | "home" | "tessera" | "offerte" | "offerte_tutte" | "punti" | "scontrini"
  | "premi" | "buoni" | "negozi" | "profilo";

const CHIAVE_APERTURA = "psc_utilizzo_aperta";

function installata() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

function dispositivo(): "iphone" | "android" | "computer" | "altro" {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iphone";
  if (/Android/i.test(ua)) return "android";
  if (/Mobi/i.test(ua)) return "altro";
  return "computer";
}

function lingua() {
  return document.querySelector(".app")?.getAttribute("lang") ?? document.documentElement.lang ?? null;
}

function invia(evento: Sezione | "apertura") {
  const supabase = createClient();
  if (!supabase) return;
  supabase
    .rpc("registra_utilizzo", { p_evento: evento, p_installata: installata(), p_dispositivo: dispositivo(), p_lingua: lingua() })
    .then(() => {}, () => {});
}

/** Segna una sezione guardata (o la tessera aperta a schermo intero). */
export function registraUtilizzo(sezione: Sezione) {
  try {
    invia(sezione);
  } catch {
    // le statistiche non devono mai bloccare l'app
  }
}

/** Segna un'apertura dell'app: una sola volta finché la scheda/l'app resta aperta. */
export function registraApertura() {
  try {
    if (sessionStorage.getItem(CHIAVE_APERTURA)) return;
    sessionStorage.setItem(CHIAVE_APERTURA, "1");
    invia("apertura");
  } catch {
    // sessionStorage può mancare (navigazione privata vecchia): pazienza
  }
}

/** Da indirizzo della pagina a sezione; null = pagina che non si conta. */
export function sezioneDa(pathname: string): Sezione | null {
  if (pathname === "/home") return "home";
  if (pathname.startsWith("/offerte/tutte")) return "offerte_tutte";
  if (pathname.startsWith("/offerte")) return "offerte";
  if (pathname.startsWith("/punti/scontrini")) return "scontrini";
  if (pathname.startsWith("/punti/premi")) return "premi";
  if (pathname.startsWith("/punti/buoni")) return "buoni";
  if (pathname.startsWith("/punti")) return "punti";
  if (pathname.startsWith("/negozi")) return "negozi";
  if (pathname.startsWith("/profilo")) return "profilo";
  return null;
}
