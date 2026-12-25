// Solo server. Controllo d'accesso delle API di «Crea newsletter»: solo admin del pannello,
// che devono essere anche operatori foto attivi (il registro delle generazioni li conta lì).
// Il client Supabase restituito lavora con il login della persona: RLS e funzioni SQL
// fanno comunque i loro controlli.
import { NextResponse } from "next/server";
import { getAccesso } from "@/lib/admin/sessione";

export type AccessoFoto = {
  supabase: Extract<Awaited<ReturnType<typeof getAccesso>>, { stato: "admin" }>["supabase"];
  email: string;
};

export function rispondi(status: number, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ message, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

/** L'admin collegato, oppure una risposta di errore da restituire subito. */
export async function richiediAccessoFoto(): Promise<AccessoFoto | NextResponse> {
  const accesso = await getAccesso();
  if (accesso.stato === "non_configurato") return rispondi(500, "Database non collegato");
  if (accesso.stato === "non_entrato") return rispondi(401, "Accesso scaduto: entra di nuovo nel pannello");
  if (accesso.stato !== "admin") return rispondi(403, "Solo gli admin possono usare Crea newsletter");
  const { data, error } = await accesso.supabase.rpc("foto_chi_sono");
  const op = Array.isArray(data) ? data[0] : data;
  if (error || !op)
    return rispondi(
      403,
      error && !/foto_chi_sono/.test(error.message)
        ? error.message
        : "Il tuo account admin non è ancora tra gli operatori foto: esegui il file SQL crea-newsletter.sql su Supabase (oppure aggiungiti da Admin → Foto prodotti).",
    );
  return { supabase: accesso.supabase, email: accesso.email };
}

export const EAN_RE = /^\d{8,14}$/;

/** Scrive una riga nel registro delle generazioni; un errore qui non blocca mai la risposta. */
export async function registra(supabase: AccessoFoto["supabase"], riga: Record<string, unknown>): Promise<number | null> {
  try {
    const { data, error } = await supabase.rpc("foto_registra", riga);
    if (error) throw error;
    return typeof data === "number" ? data : Number(data) || null;
  } catch (err) {
    console.error("[registro foto]", err);
    return null;
  }
}

export type Spesa = { spesa: number; foto: number; tetto: number; costo: number };

/** Spesa di oggi e tetto. Null se la funzione SQL non c'è ancora. */
export async function spesaOggi(supabase: AccessoFoto["supabase"]): Promise<Spesa | null> {
  const { data, error } = await supabase.rpc("foto_spesa_oggi");
  if (error || !data) return null;
  const d = data as Record<string, unknown>;
  return { spesa: Number(d.spesa) || 0, foto: Number(d.foto) || 0, tetto: Number(d.tetto) || 0, costo: Number(d.costo) || 0 };
}
