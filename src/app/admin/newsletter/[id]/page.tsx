import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { richiediAdmin } from "@/lib/admin/sessione";
import { dateNewsletter } from "../azioni";
import { CreaNewsletter, type BozzaNL } from "../CreaNewsletter";

export const metadata: Metadata = { title: "Newsletter" };

export default async function PaginaNewsletter({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase } = await richiediAdmin();
  const [{ data }, date] = await Promise.all([
    supabase.from("newsletter_bozze").select("id, data_uscita, stato, lavoro, slide").eq("id", id).maybeSingle(),
    dateNewsletter(),
  ]);
  if (!data) notFound();
  const giorno = new Date(`${data.data_uscita}T12:00:00`).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <>
      <div className="admin-head">
        <div>
          <p className="t-eyebrow">Newsletter</p>
          <h1 className="t-display-l">Uscita di {giorno}</h1>
        </div>
      </div>
      <CreaNewsletter bozza={data as BozzaNL} date={date} />
    </>
  );
}
