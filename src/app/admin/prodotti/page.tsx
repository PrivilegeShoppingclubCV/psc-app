import type { Metadata } from "next";
import Link from "next/link";
import { param } from "@/components/AuthPage";
import { Esito } from "@/components/admin/Esito";
import { dataBreve, urlBucket } from "@/lib/admin/form";
import { richiediAdmin } from "@/lib/admin/sessione";
import { formatEuro } from "@/lib/format";
import { rigeneraVetrina } from "./azioni";
import { urlImmagine } from "@/lib/foto-sito";
import { PrendiFotoSito } from "./PrendiFotoSito";
import { TabellaProdotti, type RigaProdotto } from "./TabellaProdotti";

export const metadata: Metadata = { title: "Prodotti" };

const PER_PAGINA = 50;
const FILTRI = [
  { value: "", label: "Disponibili" },
  { value: "offerta", label: "Possono andare in offerta" },
  { value: "con_foto", label: "Con foto" },
  { value: "senza_foto", label: "Senza foto" },
  { value: "nascosti", label: "Nascosti" },
  { value: "esauriti", label: "Esauriti" },
];

export default async function Prodotti({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const cerca = param(q.q);
  const filtro = param(q.filtro);
  const pagina = Math.max(1, Number(param(q.pagina)) || 1);
  // Una newsletter (data AAAA-MM-GG) mostra tutti i suoi prodotti in una pagina, per sceglierli insieme.
  const newsletter = /^\d{4}-\d{2}-\d{2}$/.test(param(q.newsletter)) ? param(q.newsletter) : "";
  const perPagina = newsletter ? 500 : PER_PAGINA;
  const { supabase } = await richiediAdmin();

  let query = supabase
    .from(filtro === "offerta" ? "prodotti_in_offerta" : "prodotti")
    .select("id, ean, sku, marca, descrizione, colore, taglia, disponibilita, prezzo_listino, prezzo_soci, prezzo_promo, data_newsletter, valore_fermo, immagine_path, categoria", { count: "exact" })
    .order(filtro === "offerta" ? "punteggio" : "valore_fermo", { ascending: false })
    .order("ean")
    .range((pagina - 1) * perPagina, pagina * perPagina - 1);
  if (newsletter) query = query.eq("data_newsletter", newsletter);
  for (const parola of cerca.replace(/[,()*%\\]/g, " ").split(/\s+/).filter(Boolean)) {
    query = query.or(["ean", "marca", "descrizione", "categoria"].map((c) => `${c}.ilike.%${parola}%`).join(","));
  }
  if (filtro === "" ) query = query.gt("disponibilita", 0);
  if (filtro === "con_foto") query = query.gt("disponibilita", 0).not("immagine_path", "is", null);
  if (filtro === "senza_foto") query = query.gt("disponibilita", 0).is("immagine_path", null);
  if (filtro === "nascosti") query = query.eq("nascosto", true);
  if (filtro === "esauriti") query = query.lte("disponibilita", 0);

  const [{ data: prodotti, count, error }, vetrina, staff, ultimo, uscite] = await Promise.all([
    query,
    supabase.rpc("vetrina_del_giorno"),
    supabase.from("offerte").select("id", { count: "exact", head: true })
      .eq("pubblicata", true).lte("valida_dal", new Date().toISOString()).or(`valida_al.is.null,valida_al.gt.${new Date().toISOString()}`),
    supabase.from("prodotti").select("importato_il").order("importato_il", { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
    supabase.from("prodotti").select("data_newsletter").not("data_newsletter", "is", null).limit(5000),
  ]);
  // Le newsletter del file importato, con quanti prodotti ha ciascuna (dalla più recente).
  const perData = new Map<string, number>();
  for (const r of (uscite.data ?? []) as { data_newsletter: string }[]) perData.set(r.data_newsletter, (perData.get(r.data_newsletter) ?? 0) + 1);
  const newsletters = [...perData].sort(([a], [b]) => b.localeCompare(a));
  const giorno = (d: string) => d.split("-").reverse().join("/");

  const link = (p: Record<string, string | number>) => {
    const u = new URLSearchParams(Object.entries({ q: cerca, filtro, newsletter, ...p }).filter(([k, v]) => v !== "" && !(k === "pagina" && Number(v) === 1)).map(([k, v]) => [k, String(v)]));
    return `/admin/prodotti${u.size ? `?${u}` : ""}`;
  };
  const pagine = Math.max(1, Math.ceil((count ?? 0) / perPagina));
  const foto = urlBucket("prodotti");

  return (
    <>
      <div className="admin-head">
        <div>
          <p className="t-eyebrow">Magazzino</p>
          <h1 className="t-display-l">Prodotti</h1>
          <p className="t-caption">Ultimo import: {ultimo.data?.importato_il ? dataBreve(ultimo.data.importato_il) : "mai"}</p>
        </div>
        <div className="admin-azioni">
          <PrendiFotoSito />
          <Link href="/admin/prodotti/foto" className="psc-btn psc-btn--secondary">Carica foto</Link>
          <Link href="/admin/prodotti/importa" className="psc-btn psc-btn--primary">Importa da Excel</Link>
        </div>
      </div>
      <Esito q={error ? { errore: error.message } : q} />

      <section className="admin-card">
        <h2 className="t-title">Vetrina di oggi</h2>
        <p className="t-caption">
          Nella pagina Offerte dell&apos;app escono prima le {staff.count ?? 0} offerte dello staff in corso, poi questi prodotti:
          valore fermo più alto, spinto dalla scadenza vicina, solo con foto, senza ripetere quelli usciti nei 3 giorni prima.
          La scelta si fa al primo socio che apre le offerte nella giornata.
        </p>
        {vetrina.data?.length ? (
          <ol className="admin-vetrina">
            {(vetrina.data as { id: string; ean: string; descrizione: string; marca: string | null; prezzo_soci: number; immagine_path: string }[]).map((p) => (
              <li key={p.id}>
                <Link href={`/admin/prodotti/${p.id}`}>
                  <img src={urlImmagine(foto, p.immagine_path)} alt="" />
                  <span>{p.descrizione}</span>
                  <span className="t-caption">{formatEuro(p.prezzo_soci)}</span>
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className="admin-vuoto">
            {vetrina.error ? vetrina.error.message : "Nessun prodotto in vetrina oggi: servono prodotti disponibili, con prezzo e con foto (o le offerte dello staff bastano già a riempirla)."}
          </p>
        )}
        <form action={rigeneraVetrina}>
          <button type="submit" className="psc-btn psc-btn--secondary admin-btn--small">Rifai la scelta di oggi</button>
        </form>
      </section>

      <form className="admin-cerca" action="/admin/prodotti">
        <div className="psc-field">
          <label className="psc-field__label" htmlFor="q">Cerca</label>
          <input id="q" name="q" type="search" className="psc-field__input" defaultValue={cerca} placeholder="EAN, marca, descrizione o categoria" />
        </div>
        {filtro && <input type="hidden" name="filtro" value={filtro} />}
        {newsletter && <input type="hidden" name="newsletter" value={newsletter} />}
        <button type="submit" className="psc-btn psc-btn--primary">Cerca</button>
      </form>

      <nav className="admin-nav" aria-label="Filtra i prodotti">
        {FILTRI.map((f) => (
          <Link key={f.value} href={link({ filtro: f.value, pagina: 1 })} className={filtro === f.value ? "is-active" : undefined}>{f.label}</Link>
        ))}
      </nav>
      {newsletters.length > 0 && (
        <nav className="admin-nav" aria-label="Prodotti di una newsletter">
          <Link href={link({ newsletter: "", pagina: 1 })} className={newsletter ? undefined : "is-active"}>Tutte le date</Link>
          {newsletters.map(([d, n]) => (
            <Link key={d} href={link({ newsletter: d, pagina: 1 })} className={newsletter === d ? "is-active" : undefined}>
              Newsletter {giorno(d)} ({n})
            </Link>
          ))}
        </nav>
      )}
      {newsletter && (
        <p className="t-caption">
          Prodotti della newsletter del {giorno(newsletter)} (DATA NEWSLETTER del file), tutti in questa pagina: con la spunta in alto
          li scegli insieme e «Esporta per newsletter» li copia già con il prezzo promo. Si possono scegliere solo quelli con la foto sul sito.
          Nell&apos;app il prezzo promo vale da questo giorno.
        </p>
      )}
      <p className="t-caption">
        {count ?? 0} prodotti, dal valore fermo più alto{filtro === "senza_foto" ? ": sono le foto più utili da fare per prime" : ""}.
      </p>

      {prodotti?.length ? (
        <TabellaProdotti prodotti={prodotti as RigaProdotto[]} fotoBucket={foto} />
      ) : (
        <p className="admin-vuoto">Nessun prodotto. <Link href="/admin/prodotti/importa">Importa il magazzino</Link>.</p>
      )}

      {pagine > 1 && (
        <div className="admin-pagine">
          {pagina > 1 && <Link href={link({ pagina: pagina - 1 })} className="psc-btn psc-btn--secondary admin-btn--small">Precedenti</Link>}
          <span className="t-caption">Pagina {pagina} di {pagine}</span>
          {pagina < pagine && <Link href={link({ pagina: pagina + 1 })} className="psc-btn psc-btn--secondary admin-btn--small">Successivi</Link>}
        </div>
      )}
    </>
  );
}
