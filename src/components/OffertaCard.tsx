import type { Offerta } from "@/lib/tipi";
import { forma, getFormati, getTestiClub } from "@/lib/i18n";
import { haSconto } from "@/lib/format";
import { SchedaOfferta } from "./SchedaOfferta";

/** Card di un'offerta (dello staff o un prodotto del magazzino) che apre la scheda del prodotto. */
export async function OffertaCard({ o }: { o: Offerta }) {
  const f = await getFormati();
  const t = (await getTestiClub()).offerte;
  // Uno sconto di pochi centesimi (20,00 → 19,99) non si mostra: niente cartellino barrato né percentuale.
  // Lo sconto si conta sul cartellino; senza cartellino, sul prezzo tesserati senza promo.
  const conPromo = o.prezzoPrima !== undefined && haSconto(o.prezzoPrima, o.prezzoSoci);
  const base = haSconto(o.prezzoListino, o.prezzoSoci) ? o.prezzoListino : conPromo ? o.prezzoPrima! : null;
  const conSconto = base !== null;
  const sconto = conSconto ? Math.round((1 - o.prezzoSoci! / base!) * 100) : 0;
  return (
    <SchedaOfferta
      o={o}
      v={{
        soci: o.prezzoSoci !== null ? f.euro(o.prezzoSoci) : null,
        listino: haSconto(o.prezzoListino, o.prezzoSoci) ? f.euro(o.prezzoListino!) : null,
        prima: conPromo ? f.euro(o.prezzoPrima!) : null,
        sconto,
        fino: o.scadenza ? forma(t.finoAl, { data: f.data(o.scadenza) }) : null,
      }}
      t={{
        soloTesserati: t.soloTesserati,
        apri: forma(t.apriScheda, { nome: o.nome }),
        chiudi: t.chiudiScheda,
        prezzoTesserati: t.prezzoTesserati,
        prezzoCartellino: t.prezzoCartellino,
        prezzoSenzaPromo: t.prezzoSenzaPromo,
        sconto: t.sconto,
        risparmi: conSconto && sconto > 0 ? forma(t.risparmi, { euro: f.euro(base! - o.prezzoSoci!) }) : null,
        extraTitolo: t.extraTitolo,
        puntiExtra: o.puntiExtra ? forma(t.puntiExtra, { punti: f.punti(o.puntiExtra) }) : null,
        inCassa: t.inCassa,
      }}
    />
  );
}
