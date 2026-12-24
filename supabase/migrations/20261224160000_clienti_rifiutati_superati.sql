-- Avviso "clienti rifiutati": si spegne da solo quando gli stessi clienti
-- arrivano bene in un invio successivo.
--
-- Prima il pannello segnalava ogni invio clienti delle ultime 24 ore con righe
-- in errore, anche se le stesse righe erano poi arrivate bene (per esempio
-- dopo un invio completo). Questa vista conta, per ogni invio, solo le righe
-- in errore il cui cliente non è più arrivato bene dopo.
--
-- Il cliente si riconosce dalla colonna mappata come numero_tessera
-- (di solito "Cod.Barre"). Solo lettura; rieseguibile.

create or replace view public.gestionale_clienti_rifiutati
with (security_invoker = true) as
with chiave as (
  select coalesce(
    (select valore ->> 'numero_tessera' from public.impostazioni where chiave = 'gestionale_mappatura_soci'),
    'Cod.Barre') as colonna
),
recenti as (
  select r.stato, b.id as batch_id, b.creato_il, b.nome_file, b.righe_totali,
         nullif(trim(r.dati ->> (select colonna from chiave)), '') as tessera
  from public.import_batch b
  join public.import_righe r on r.batch_id = b.id
  where b.tipo = 'soci' and b.creato_il > now() - interval '24 hours'
),
arrivati_bene as (
  select tessera, max(creato_il) as ultimo_ok
  from recenti
  where stato <> 'errore' and tessera is not null
  group by tessera
)
select e.batch_id, e.creato_il, e.nome_file, e.righe_totali,
       count(*)::integer as righe_errore
from recenti e
left join arrivati_bene a on a.tessera = e.tessera and a.ultimo_ok > e.creato_il
where e.stato = 'errore' and a.tessera is null
group by e.batch_id, e.creato_il, e.nome_file, e.righe_totali;

grant select on public.gestionale_clienti_rifiutati to authenticated;
