const euro = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });
// "always": in italiano Intl non separa le migliaia sotto 10.000 (1240), il design system vuole 1.240.
const numero = new Intl.NumberFormat("it-IT", { useGrouping: "always" });
const data = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Rome" });

const ora = new Intl.DateTimeFormat("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });

export const formatEuro = (v: number) => euro.format(v);
export const formatPunti = (v: number) => numero.format(v);
export const formatData = (iso: string) => data.format(new Date(iso));
/** "004718" → "PSC 004718", come stampato sulla tessera. */
export const formatTessera = (n: string) => `PSC ${n}`;
/** Data e ora; solo la data se il gestionale non ha mandato l'ora (mezzanotte UTC). */
export const formatDataOra = (iso: string) => {
  const d = new Date(iso);
  const soloData = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  return soloData ? data.format(d) : `${data.format(d)}, ore ${ora.format(d)}`;
};
/** 5 → "1 punto ogni 5 € spesi"; 1 → "1 punto ogni euro speso". */
export const formatRegolaPunti = (euroPerPunto: number) =>
  euroPerPunto === 1 ? "1 punto ogni euro speso" : `1 punto ogni ${numero.format(euroPerPunto)} € spesi`;

/** Sotto questa differenza tra cartellino e prezzo tesserati lo sconto non si mostra (20,00 → 19,99). */
export const SCONTO_MINIMO_EURO = 0.05;
/** Vero se il prezzo tesserati è più basso del cartellino di più di 5 centesimi. */
export const haSconto = (listino: number | null, soci: number | null): boolean =>
  listino !== null && soci !== null && listino - soci > SCONTO_MINIMO_EURO + 1e-9;
