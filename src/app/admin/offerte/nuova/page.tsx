import type { Metadata } from "next";
import Link from "next/link";
import { Esito } from "@/components/admin/Esito";
import { param } from "@/components/AuthPage";
import { urlBucket } from "@/lib/admin/form";
import { richiediAdmin } from "@/lib/admin/sessione";
import { urlImmagine } from "@/lib/foto-sito";
import { ModuloOfferta, type OffertaDb } from "../ModuloOfferta";

export const metadata: Metadata = { title: "Nuova offerta" };

export default async function NuovaOfferta({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const { supabase } = await richiediAdmin();
  // «Crea nuova offerta» dalla scheda di un prodotto: /admin/offerte/nuova?prodotto=<id>
  const prodottoId = param(q.prodotto);
  const [negozi, livelli, prodotto] = await Promise.all([
    supabase.from("negozi").select("id, nome, attivo").order("ordine").order("nome"),
    supabase.from("livelli").select("codice, nome").order("ordine"),
    prodottoId
      ? supabase.from("prodotti")
        .select("id, descrizione, marca, colore, taglia, prezzo_soci, prezzo_listino, immagine_path, punti_extra, nota_extra")
        .eq("id", prodottoId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const p = prodotto.data;

  const bozza: Partial<OffertaDb> | undefined = p ? {
    titolo: p.descrizione,
    marca: p.marca,
    descrizione: [p.colore && `Colore: ${p.colore}`, p.taglia && `Taglia: ${p.taglia}`].filter(Boolean).join(" · ") || null,
    prezzo_soci: p.prezzo_soci,
    prezzo_listino: p.prezzo_listino,
    // La foto resta quella del prodotto: si salva il suo indirizzo, si può cambiare.
    immagine_path: p.immagine_path ? urlImmagine(urlBucket("prodotti"), p.immagine_path) : null,
    punti_extra: p.punti_extra,
    nota_extra: p.nota_extra,
  } : undefined;

  return (
    <>
      <div className="admin-head">
        <div>
          <Link href="/admin/offerte" className="admin-back">← Offerte</Link>
          <h1 className="t-display-l">Nuova offerta</h1>
          {p && <p className="t-caption">Campi riempiti dal prodotto <Link href={`/admin/prodotti/${p.id}`}>{p.descrizione}</Link>: controllali prima di creare l&apos;offerta.</p>}
        </div>
      </div>
      <Esito q={q} />
      <ModuloOfferta bozza={bozza} negozi={negozi.data ?? []} negoziScelti={[]} livelli={livelli.data ?? []} />
    </>
  );
}
