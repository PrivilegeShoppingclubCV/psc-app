"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { conEsito, intero, messaggioDb, spunta, testo, testoONull } from "@/lib/admin/form";
import { richiediAdmin } from "@/lib/admin/sessione";

export async function salvaProdotto(form: FormData) {
  const { supabase } = await richiediAdmin();
  const id = testo(form, "id");
  const puntiExtra = intero(form, "punti_extra");
  if (Number.isNaN(puntiExtra) || (puntiExtra !== null && puntiExtra < 0)) {
    redirect(conEsito(`/admin/prodotti/${id}`, { errore: "I punti extra devono essere un numero intero, es. 50." }));
  }
  const { error } = await supabase
    .from("prodotti")
    .update({
      immagine_path: testoONull(form, "immagine_path"),
      nascosto: spunta(form, "nascosto"),
      punti_extra: puntiExtra || null,
      nota_extra: testoONull(form, "nota_extra"),
    })
    .eq("id", id);
  revalidatePath("/offerte", "layout");
  redirect(conEsito(`/admin/prodotti/${id}`, error ? { errore: messaggioDb(error) } : { ok: "Prodotto salvato." }));
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const romaOggi = (giorni = 0) => {
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Rome" }));
  d.setDate(d.getDate() + giorni);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Inizio e fine del promo di una newsletter (chiave = data della newsletter o "senza").
 * «Chiudi ora» mette la fine a ieri: da oggi l'app torna al prezzo tesserati normale.
 */
export async function salvaPromoUscita(form: FormData) {
  const { supabase } = await richiediAdmin();
  const chiave = testo(form, "chiave");
  const pagina = `/admin/prodotti?newsletter=${encodeURIComponent(chiave)}`;
  if (chiave !== "senza" && !DATA.test(chiave)) redirect(conEsito("/admin/prodotti", { errore: "Newsletter non valida." }));
  const azione = testo(form, "azione");
  let inizio = testoONull(form, "inizio");
  let fine = testoONull(form, "fine");
  if ((inizio && !DATA.test(inizio)) || (fine && !DATA.test(fine))) redirect(conEsito(pagina, { errore: "Date non valide." }));
  if (azione === "chiudi") fine = romaOggi(-1);
  if (azione === "riapri") fine = null;
  // Se l'inizio è il giorno della newsletter non serve salvarlo: segue la data del file.
  if (inizio === chiave) inizio = null;
  if (inizio && fine && fine < inizio && azione !== "chiudi") redirect(conEsito(pagina, { errore: "La fine viene prima dell'inizio." }));
  if (azione === "chiudi" && inizio && inizio > romaOggi()) inizio = null;
  const { error } = await supabase
    .from("promo_uscite")
    .upsert({ chiave, inizio, fine, aggiornato_il: new Date().toISOString() });
  revalidatePath("/offerte", "layout");
  revalidatePath("/admin/prodotti");
  const ok = azione === "chiudi" ? "Promo chiuso: da oggi l'app mostra il prezzo tesserati normale."
    : azione === "riapri" ? "Promo riaperto." : "Date del promo salvate.";
  redirect(conEsito(pagina, error ? { errore: messaggioDb(error) } : { ok }));
}

export async function rigeneraVetrina() {
  const { supabase } = await richiediAdmin();
  const { error } = await supabase.rpc("vetrina_rigenera");
  revalidatePath("/offerte", "layout");
  redirect(conEsito("/admin/prodotti", error ? { errore: messaggioDb(error) } : { ok: "Vetrina di oggi rifatta con i prodotti e le foto attuali." }));
}

