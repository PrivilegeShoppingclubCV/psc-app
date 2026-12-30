import { NextResponse } from "next/server";
import { chiaveDa, errore, erroreDb, nonConfigurato, supabaseGestionale } from "@/lib/gestionale/api";

// A ogni giro il server dei negozi dice com'è andata per ogni file, anche quando
// non ha mandato nulla (file uguale, tenuto aperto, ancora in scrittura…):
//   POST /api/gestionale/stato
//   Authorization: Bearer <chiave>
//   {"file":"clienti","esito":"aperto","messaggio":"…","file_modificato_il":"2026-12-24T09:30:00+01:00"}
// Il pannello lo usa per l'errore "i clienti non arrivano".

const FILE = new Set(["clienti", "vendite", "righe", "prodotti"]);

export async function POST(request: Request) {
  const supabase = supabaseGestionale();
  if (!supabase) return nonConfigurato();
  const chiave = chiaveDa(request);
  if (!chiave) return errore(401, "Chiave del gestionale mancante o non valida.");

  let corpo: Record<string, unknown>;
  try {
    corpo = await request.json();
  } catch {
    return errore(400, "Corpo JSON non valido.");
  }
  const file = String(corpo.file ?? "");
  const esito = String(corpo.esito ?? "").slice(0, 30);
  if (!FILE.has(file) || !esito) return errore(400, "Servono file (clienti, vendite, righe o prodotti) ed esito.");
  const modificato = typeof corpo.file_modificato_il === "string" && !Number.isNaN(Date.parse(corpo.file_modificato_il))
    ? new Date(corpo.file_modificato_il).toISOString()
    : null;

  const { error } = await supabase.rpc("gestionale_segnala_file", {
    p_chiave: chiave,
    p_file: file,
    p_esito: esito,
    p_messaggio: typeof corpo.messaggio === "string" ? corpo.messaggio.slice(0, 500) : null,
    p_file_modificato_il: modificato,
  });
  if (error) return erroreDb(error);
  return NextResponse.json({ esito: "ricevuto" });
}
