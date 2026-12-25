import type { Metadata } from "next";
import Link from "next/link";
import { richiediAdmin } from "@/lib/admin/sessione";
import { ElencoNewsletter, type RigaBozza } from "./ElencoNewsletter";

export const metadata: Metadata = { title: "Newsletters" };

export default async function PaginaNewsletters() {
  const { supabase } = await richiediAdmin();
  const { data, error } = await supabase
    .from("newsletter_bozze")
    .select("id, data_uscita, stato, completamento, prodotti, aggiornato_il, creata_da")
    .order("data_uscita", { ascending: false })
    .limit(200);
  return (
    <>
      <div className="admin-head">
        <div>
          <p className="t-eyebrow">Catalogo</p>
          <h1 className="t-display-l">Newsletters</h1>
          <p className="t-caption">
            Le newsletter programmate: per ognuna scegli i prodotti, fai foto e loghi e prepari le slide.
            Si salvano da sole e le riprendi quando vuoi, anche da un altro computer.
          </p>
        </div>
        <div className="admin-azioni">
          <Link href="/admin/foto" className="psc-btn psc-btn--ghost">Registro foto</Link>
        </div>
      </div>
      <ElencoNewsletter
        bozze={(data ?? []) as RigaBozza[]}
        errore={error ? (/newsletter_bozze/.test(error.message) ? "Manca la tabella delle newsletter: esegui il file SQL newsletter-bozze.sql su Supabase." : error.message) : ""}
      />
    </>
  );
}
