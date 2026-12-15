import Link from "next/link";
import { PageHead } from "@/components/PageHead";
import { SaldoPunti } from "@/components/SaldoPunti";
import { getBuoniAttivi, getEuroPerPunto, getMovimenti, getPremi, getPuntiDaReadypro, getSaldo } from "@/lib/dati";
import { forma, getFormati, getTestiClub } from "@/lib/i18n";
import { getSocio } from "@/lib/socio";
import { codiceBuono } from "@/lib/tipi";

export async function generateMetadata() {
  return { title: (await getTestiClub()).punti.titoloPagina };
}

export default async function Punti() {
  const socio = await getSocio();
  // Prima i buoni: quelli scaduti restituiscono i punti, e il saldo deve già contarli.
  const buoni = await getBuoniAttivi(socio.id);
  const [saldo, premi, movimenti, euroPerPunto, inCassa] = await Promise.all([getSaldo(socio.id), getPremi(), getMovimenti(socio.id), getEuroPerPunto(), getPuntiDaReadypro()]);
  const f = await getFormati();
  const t = (await getTestiClub()).punti;
  const regola = euroPerPunto === 1 ? t.regolaEuro : forma(t.regola, { euro: f.punti(euroPerPunto) });

  return (
    <>
      <PageHead eyebrow={regola} titolo={t.titolo} />
      <section className="section">
        <SaldoPunti saldo={saldo} premi={premi} inCassa={inCassa} />
      </section>

      {buoni.length > 0 && (
        <section className="section" aria-labelledby="buoni">
          <h2 id="buoni" className="t-title">{t.tuoiBuoni}</h2>
          <ul className="list buoni-attivi">
            {buoni.map((b) => (
              <li key={b.id}>
                <Link href={`/punti/buoni/${b.id}`} className="list__main">
                  <span>{b.premio}</span>
                  <span className="t-caption">{forma(t.buonoScade, { data: f.data(b.scadeIl) })}</span>
                </Link>
                <Link href={`/punti/buoni/${b.id}`} className="psc-btn psc-btn--secondary" dir="ltr">{codiceBuono(b.codice)}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {premi.length > 0 && (
        <section className="section" aria-labelledby="premi">
          <h2 id="premi" className="t-title">{t.premi}</h2>
          {inCassa && <p className="t-caption">{t.premiInCassa}</p>}
          <ul className="list">
            {premi.map((p) => (
              <li key={p.id}>
                <span>{p.nome}</span>
                {saldo >= p.soglia && socio.puntiAttivi && inCassa ? (
                  <span className="list__value is-plus">{t.inCassa}</span>
                ) : saldo >= p.soglia && socio.puntiAttivi ? (
                  <Link href={`/punti/premi/${p.id}`} className="psc-btn psc-btn--primary">{t.riscatta}</Link>
                ) : (
                  <span className="list__value">{forma(t.soglia, { punti: f.punti(p.soglia) })}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="section">
        <Link href="/punti/scontrini" className="psc-btn psc-btn--secondary psc-btn--block">{t.scontrini}</Link>
      </section>

      <section className="section" aria-labelledby="movimenti">
        <h2 id="movimenti" className="t-title">{t.movimenti}</h2>
        {/* Con i punti in ReadyPro i movimenti dell'app non tornano più col saldo: l'estratto conto è in cassa. */}
        {inCassa ? (
          <p className="t-caption">{t.movimentiInCassa}</p>
        ) : movimenti.length === 0 ? (
          <p className="t-caption">{t.nessunMovimento}</p>
        ) : (
          <ul className="list">
            {movimenti.map((m) => (
              <li key={m.id}>
                <div className="list__main">
                  <span>{m.descrizione}</span>
                  <span className="t-caption">{f.data(m.data)}{m.negozio ? ` · ${m.negozio}` : ""}</span>
                </div>
                <span className={`list__value${m.punti > 0 ? " is-plus" : ""}`} dir="ltr">
                  {m.punti > 0 ? "+" : "−"}{f.punti(Math.abs(m.punti))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
