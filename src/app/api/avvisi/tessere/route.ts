import { NextResponse } from "next/server";
import { inviaEmail, smtpConfigurato } from "@/lib/avvisi/email";
import { emailTessere, type TesseraInRitardo } from "@/lib/avvisi/tessere";
import { errore, nonConfigurato, supabaseGestionale } from "@/lib/gestionale/api";

// Lo chiama il database ogni 10 minuti (pg_cron + pg_net, interno.avvisi_controlla)
// quando c'è una tessera che dopo tessere_minuti_avviso ReadyPro non conosce ancora:
//   POST /api/avvisi/tessere
//   Authorization: Bearer <segreto di interno.avvisi_segreto>
// Manda una sola email agli admin con le tessere non ancora segnalate e le segna
// come avvisate. Se l'invio non riesce non segna niente: ci riprova al giro dopo.

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = supabaseGestionale();
  if (!supabase) return nonConfigurato();
  const m = /^Bearer\s+(avv_[0-9a-f]{64})$/i.exec(request.headers.get("authorization") ?? "");
  if (!m) return errore(401, "Segreto mancante o non valido.");
  const segreto = m[1];

  const { data, error } = await supabase.rpc("avvisi_tessere_da_inviare", { p_segreto: segreto });
  if (error) return errore(error.code === "42501" ? 401 : 500, error.message);
  const { tessere, destinatari, pannello } = data as { tessere: TesseraInRitardo[]; destinatari: string[]; pannello: string | null };
  if (!tessere.length) return NextResponse.json({ inviate: 0 });

  if (!smtpConfigurato) {
    console.error("avvisi: tessere in ritardo ma SMTP non configurato su Vercel");
    return errore(503, "SMTP non configurato.");
  }
  const { oggetto, testo, html } = emailTessere(tessere, pannello);
  try {
    await inviaEmail(destinatari, oggetto, testo, html);
  } catch (e) {
    console.error("avvisi: invio email non riuscito", e);
    return errore(502, e instanceof Error ? e.message : "Invio non riuscito.");
  }

  const segna = await supabase.rpc("avvisi_tessere_inviate", { p_segreto: segreto, p_ids: tessere.map((t) => t.id) });
  if (segna.error) console.error("avvisi: email inviata ma tessere non segnate", segna.error);
  return NextResponse.json({ inviate: tessere.length, destinatari: destinatari.length });
}
