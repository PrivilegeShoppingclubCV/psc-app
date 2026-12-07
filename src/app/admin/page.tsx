import Link from "next/link";
import { dataOra } from "@/lib/admin/form";
import { richiediAdmin } from "@/lib/admin/sessione";
import { AndamentoVendite, PERIODI, type Andamento } from "@/components/admin/AndamentoVendite";
import { BrandCategorie, RAGGRUPPAMENTI, type Gruppi, type Raggruppamento } from "@/components/admin/BrandCategorie";
import { UtilizzoApp, type Utilizzo } from "@/components/admin/UtilizzoApp";

const VISTE = [
  { chiave: "utilizzo", etichetta: "Utilizzo app" },
  { chiave: "vendite", etichetta: "Vendite" },
] as const;

/** Oggi a Roma come AAAA-MM-GG, e lo stesso giorno spostato di n giorni. */
function giornoRoma(spostamento = 0) {
  const oggi = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(`${oggi}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + spostamento);
  return d.toISOString().slice(0, 10);
}

export default async function Panoramica({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase } = await richiediAdmin();
  const adesso = new Date().toISOString();
  const q = await searchParams;
  const vista = q.vista === "vendite" ? "vendite" : "utilizzo";
  const periodo = PERIODI.find((p) => p.chiave === q.periodo) ?? PERIODI[1];
  const per: Raggruppamento = RAGGRUPPAMENTI.find((r) => r.chiave === q.per)?.chiave ?? "marca";
  const categoria = per !== "categoria" && typeof q.cat === "string" && q.cat ? q.cat : null;
  const confronta = [q.c ?? []].flat().filter(Boolean).slice(0, 4);
  const dal = giornoRoma(1 - periodo.giorni);
  const al = giornoRoma();

  const nessuno = Promise.resolve({ data: null, error: null });
  const [utilizzo, vendite, gruppi, soci, conApp, offerteInCorso, bozze, attesa, importi] = await Promise.all([
    vista === "utilizzo" ? supabase.rpc("admin_utilizzo_app", { p_dal: dal, p_al: al }) : nessuno,
    vista === "vendite" ? supabase.rpc("admin_andamento_vendite", { p_dal: dal, p_al: al }) : nessuno,
    vista === "vendite"
      ? supabase.rpc("admin_vendite_gruppi", { p_dal: dal, p_al: al, p_per: per, p_categoria: categoria, p_confronta: confronta.length ? confronta : null })
      : nessuno,
    supabase.from("soci").select("id", { count: "exact", head: true }).eq("stato", "attivo"),
    supabase.from("soci").select("id", { count: "exact", head: true }).eq("stato", "attivo").not("user_id", "is", null),
    supabase.from("offerte").select("id", { count: "exact", head: true })
      .eq("pubblicata", true).lte("valida_dal", adesso).or(`valida_al.is.null,valida_al.gt.${adesso}`),
    supabase.from("offerte").select("id", { count: "exact", head: true }).eq("pubblicata", false),
    supabase.from("tessere_in_attesa_cassa").select("id, codice, tipo, socio_id, nome, cognome, email, ore_di_attesa, inviata_il").limit(10),
    supabase.from("import_batch").select("id, nome_file, stato, righe_totali, righe_ok, righe_errore, creato_il").order("creato_il", { ascending: false }).limit(5),
  ]);

  const stat = [
    { label: "Soci attivi", valore: soci.count, href: "/admin/soci" },
    { label: "Con l'app", valore: conApp.count, href: "/admin/soci?filtro=app" },
    { label: "Offerte in corso", valore: offerteInCorso.count, href: "/admin/offerte" },
    { label: "Offerte in bozza", valore: bozze.count, href: "/admin/offerte?filtro=bozze" },
  ];

  return (
    <>
      <div className="admin-head">
        <div>
          <p className="t-eyebrow">Pannello admin</p>
          <h1 className="t-display-l">Panoramica</h1>
        </div>
        <Link href="/admin/offerte/nuova" className="psc-btn psc-btn--primary">Nuova offerta</Link>
      </div>

      <nav className="panoramica-tab" aria-label="Sezioni della panoramica">
        {VISTE.map((v) => {
          const parametri = new URLSearchParams();
          if (v.chiave === "vendite") parametri.set("vista", "vendite");
          if (periodo.chiave !== "30") parametri.set("periodo", periodo.chiave);
          const qs = parametri.toString();
          return (
            <Link key={v.chiave} href={qs ? `/admin?${qs}` : "/admin"} scroll={false}
              className={v.chiave === vista ? "is-active" : undefined} aria-current={v.chiave === vista ? "page" : undefined}>
              {v.etichetta}
            </Link>
          );
        })}
      </nav>

      {vista === "utilizzo" ? (
        <UtilizzoApp dati={(utilizzo.data as Utilizzo | null) ?? null} periodo={periodo}
          errore={utilizzo.error ? "Non riesco a leggere l'utilizzo dell'app." : undefined} />
      ) : (
        <>
          <AndamentoVendite dati={(vendite.data as Andamento | null) ?? null} periodo={periodo}
            errore={vendite.error ? "Non riesco a leggere l'andamento delle vendite." : undefined} />

          <BrandCategorie dati={(gruppi.data as Gruppi | null) ?? null} periodo={periodo} per={per}
            categoria={categoria} confronta={confronta} errore={Boolean(gruppi.error)} />
        </>
      )}

      <div className="admin-stats">
        {stat.map((s) => (
          <Link key={s.label} href={s.href} className="admin-stat">
            <span className="t-eyebrow">{s.label}</span>
            <span className="admin-stat__valore">{s.valore ?? "—"}</span>
          </Link>
        ))}
      </div>

      <div className="admin-cols">
        <section className="admin-card">
          <h2 className="t-title">Tessere in attesa della cassa</h2>
          <p className="t-caption">
            Tessere date dall&apos;app o dal pannello che ReadyPro non ha ancora ricevuto: finché non compaiono in un import, l&apos;app nasconde il loro codice a barre.
          </p>
          {attesa.data?.length ? (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead><tr><th>Tessera</th><th>Socio</th><th>Inviata</th><th className="num">Ore</th></tr></thead>
                <tbody>
                  {attesa.data.map((s) => (
                    <tr key={s.id}>
                      <td><Link href={`/admin/soci/${s.socio_id}`}>{s.codice}</Link> <span className="t-caption">{s.tipo}</span></td>
                      <td>{[s.nome, s.cognome].filter(Boolean).join(" ") || s.email}</td>
                      <td className="min">{s.inviata_il ? dataOra(s.inviata_il) : "Non ancora"}</td>
                      <td className="num">{Number(s.ore_di_attesa).toLocaleString("it-IT")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="admin-vuoto">Nessuna tessera in attesa.</p>
          )}
        </section>

        <section className="admin-card">
          <h2 className="t-title">Ultimi import</h2>
          {importi.data?.length ? (
            <ul className="list">
              {importi.data.map((b) => (
                <li key={b.id}>
                  <span className="list__main">
                    <span>{b.nome_file}</span>
                    <span className="t-caption">{dataOra(b.creato_il)} · {b.stato}</span>
                  </span>
                  <span className="list__value">
                    {b.righe_ok}/{b.righe_totali}{b.righe_errore ? ` · ${b.righe_errore} errori` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="admin-vuoto">Ancora nessun import dal gestionale.</p>
          )}
          <Link href="/admin/gestionale" className="psc-btn psc-btn--secondary">Gestionale</Link>
        </section>
      </div>
    </>
  );
}
