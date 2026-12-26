-- Avvisi del gestionale solo nelle ore in cui ReadyPro esporta.
--
-- Di notte i negozi sono chiusi e ReadyPro non riscrive clienti.csv: il
-- pannello segnalava "export clienti fermo" e le tessere nate di notte
-- diventavano "in ritardo" (con email agli admin) prima che l'export
-- ripartisse al mattino. Ora il tempo di attesa conta solo i minuti dentro
-- l'orario dell'export, ora di Roma.
--
-- 1. Impostazione gestionale_orario_export {"inizio":"08:00","fine":"22:00"}.
-- 2. Funzione public.minuti_in_orario_export(da, a).
-- 3. Vista tessere_in_ritardo: soglia sui minuti in orario.
-- Rieseguibile.

insert into public.impostazioni (chiave, valore, descrizione) values
  ('gestionale_orario_export', '{"inizio":"08:00","fine":"22:00"}',
   'Ore (di Roma) in cui ReadyPro esporta clienti e vendite: fuori da questo orario gli avvisi non contano il tempo')
on conflict (chiave) do nothing;

create or replace function public.minuti_in_orario_export(p_da timestamptz, p_a timestamptz)
returns integer
language sql
stable
set search_path = public
as $$
  with o as (
    select coalesce((valore ->> 'inizio')::time, '08:00') as inizio,
           coalesce((valore ->> 'fine')::time, '22:00')   as fine
    from (select (select valore from public.impostazioni where chiave = 'gestionale_orario_export') as valore) x
  )
  select coalesce(sum(greatest(0, extract(epoch from
           least(p_a, (g.giorno + o.fine) at time zone 'Europe/Rome')
           - greatest(p_da, (g.giorno + o.inizio) at time zone 'Europe/Rome')) / 60)), 0)::integer
  from o,
       generate_series((p_da at time zone 'Europe/Rome')::date::timestamp,
                       (p_a at time zone 'Europe/Rome')::date::timestamp,
                       interval '1 day') as g(giorno)
  where p_da is not null and p_a is not null and p_a > p_da;
$$;

grant execute on function public.minuti_in_orario_export(timestamptz, timestamptz) to authenticated;

create or replace view public.tessere_in_ritardo
with (security_invoker = true)
as
select
  t.id, t.codice, t.tipo, t.socio_id, s.nome, s.cognome, s.email,
  coalesce(t.consegnata_il, t.creato_il) as creata_il,
  floor(extract(epoch from now() - coalesce(t.consegnata_il, t.creato_il)) / 60)::int as minuti_di_attesa,
  l.creato_il     as inviata_il,
  l.confermato_il as ritirata_il,
  case
    when l.id is null then 'non_ritirata'
    when l.confermato_il is null then 'non_salvata'
    else 'non_tornata'
  end as motivo
from public.tessere t
join public.soci s on s.id = t.socio_id
left join public.gestionale_lotti l on l.id = t.lotto_cassa_id
where t.stato_cassa = 'in_attivazione' and t.stato = 'attiva' and s.stato = 'attivo' and s.da_unire_con is null
  and public.minuti_in_orario_export(coalesce(t.consegnata_il, t.creato_il), now()) >= coalesce(
        (select (valore #>> '{}')::int from public.impostazioni where chiave = 'tessere_minuti_avviso'), 70)
order by coalesce(t.consegnata_il, t.creato_il);

grant select on public.tessere_in_ritardo to authenticated;
