import { cellaExcel } from "@/lib/admin/csv-excel";
import { richiediAdmin } from "@/lib/admin/sessione";

type Riga = {
  fisica: string | null; digitale: string | null; cognome: string | null; nome: string | null;
  saldo_app: number; saldo_readypro: number | null; differenza: number; buoni_attivi: number;
};

/**
 * Soci con saldo app diverso dal saldo ReadyPro, per le rettifiche in ReadyPro
 * ("Aggiungi punti manualmente"). CSV per Excel italiano: punto e virgola, BOM.
 */
export async function GET() {
  const { supabase } = await richiediAdmin();
  const righe: Riga[] = [];
  // A pagine da 1000: il limite di righe di Supabase.
  for (let da = 0; ; da += 1000) {
    const { data, error } = await supabase.rpc("admin_confronto_punti_readypro").range(da, da + 999);
    if (error) return new Response(error.message, { status: 500 });
    righe.push(...((data ?? []) as Riga[]));
    if (!data || data.length < 1000) break;
  }
  const tabella = [
    ["Tessera", "Tessera digitale", "Cognome", "Nome", "Saldo app", "Saldo ReadyPro", "Da aggiungere in ReadyPro", "Punti in buoni app non usati"],
    ...righe.map((r) => [r.fisica, r.digitale, r.cognome, r.nome, r.saldo_app, r.saldo_readypro ?? "", r.differenza, r.buoni_attivi]),
  ];
  const oggi = new Date().toISOString().slice(0, 10);
  return new Response("﻿" + tabella.map((r) => r.map(cellaExcel).join(";")).join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="confronto-punti-readypro-${oggi}.csv"`,
    },
  });
}
