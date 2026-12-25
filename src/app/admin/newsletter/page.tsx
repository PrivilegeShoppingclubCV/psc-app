import type { Metadata } from "next";
import Link from "next/link";
import { richiediAdmin } from "@/lib/admin/sessione";
import { dateNewsletter } from "./azioni";
import { CreaNewsletter } from "./CreaNewsletter";

export const metadata: Metadata = { title: "Crea newsletter" };

export default async function PaginaCreaNewsletter() {
  await richiediAdmin();
  const date = await dateNewsletter();
  return (
    <>
      <div className="admin-head">
        <div>
          <p className="t-eyebrow">Catalogo</p>
          <h1 className="t-display-l">Crea newsletter</h1>
          <p className="t-caption">
            Prodotti, foto, loghi e slide in un unico percorso. Il lavoro si salva da solo in questo browser.
            Lo strumento foto e il generatore newsletter di prima restano attivi.
          </p>
        </div>
        <div className="admin-azioni">
          <Link href="/admin/foto" className="psc-btn psc-btn--ghost">Registro foto</Link>
        </div>
      </div>
      <CreaNewsletter date={date} />
    </>
  );
}
