-- Inizio e fine del prezzo promo, decisi nel pannello per ogni newsletter.
--
-- Il file di ReadyPro dice solo il giorno della newsletter (DATA NEWSLETTER).
-- Qui l'admin può spostare il giorno di inizio, mettere un giorno di fine o
-- chiudere il promo subito. Le date stanno in una tabella a parte, per
-- newsletter, così un nuovo import non le cancella.
-- chiave = la data della newsletter (AAAA-MM-GG), oppure 'senza' per i
-- prodotti con promo ma senza data.
-- Senza riga in tabella vale la regola di prima: dal giorno della newsletter
-- (o subito, se la data manca) finché il promo resta nel file.

create table public.promo_uscite (
  chiave        text primary key check (chiave = 'senza' or chiave ~ '^\d{4}-\d{2}-\d{2}$'),
  -- Primo giorno in cui vale il promo; null = il giorno della newsletter.
  inizio        date,
  -- Ultimo giorno in cui vale il promo (compreso); null = finché è nel file.
  fine          date,
  aggiornato_il timestamptz not null default now(),
  check (fine is null or inizio is null or fine >= inizio - 1)
);

alter table public.promo_uscite enable row level security;
create policy "promo_uscite: gestione admin" on public.promo_uscite
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.promo_uscite to authenticated;

-- Il prezzo promo valido oggi (fuso di Roma), o null. Legge le date del
-- pannello anche per i soci, che non vedono la tabella (security definer).
create or replace function public.promo_attivo(p_promo numeric, p_soci numeric, p_newsletter date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_promo > 0 and p_soci > 0 and p_promo < p_soci
     and coalesce(u.inizio, p_newsletter, f.oggi) <= f.oggi
     and (u.fine is null or u.fine >= f.oggi)
    then p_promo
  end
  from (select (now() at time zone 'Europe/Rome')::date as oggi) f
  left join public.promo_uscite u on u.chiave = coalesce(p_newsletter::text, 'senza');
$$;

-- Ultimo giorno del promo, per il «Fino al» nell'app (null se non ha fine).
create function public.promo_fino_al(p_newsletter date)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select u.fine from public.promo_uscite u where u.chiave = coalesce(p_newsletter::text, 'senza');
$$;

revoke execute on function public.promo_attivo(numeric, numeric, date), public.promo_fino_al(date) from public, anon;
grant execute on function public.promo_attivo(numeric, numeric, date), public.promo_fino_al(date) to authenticated;

create or replace view public.prodotti_in_offerta
with (security_invoker = true)
as
select
  p.id, p.ean, p.sku, p.marca, p.descrizione, p.colore, p.taglia, p.disponibilita,
  p.prezzo_listino, p.prezzo_soci, p.valore_fermo, p.categoria, p.immagine_path,
  s.prossima_scadenza,
  round(p.valore_fermo * (1 + greatest(0, f.finestra - (s.prossima_scadenza - f.oggi))::numeric / f.finestra), 2) as punteggio,
  pr.promo as prezzo_promo,
  p.data_newsletter,
  case when pr.promo is not null then public.promo_fino_al(p.data_newsletter) end as promo_fino_al
from public.prodotti p
cross join lateral (
  select (now() at time zone 'Europe/Rome')::date as oggi,
         greatest(1, public.vetrina_impostazione('vetrina_finestra_scadenza_giorni', 180)) as finestra
) f
cross join lateral (
  select least(
    case when p.scadenza >= f.oggi then p.scadenza end,
    case when p.scadenza_2 >= f.oggi then p.scadenza_2 end
  ) as prossima_scadenza
) s
cross join lateral (
  select public.promo_attivo(p.prezzo_promo, p.prezzo_soci, p.data_newsletter) as promo
) pr
where p.disponibilita > 0
  and p.prezzo_soci > 0
  and p.immagine_path is not null
  and not p.nascosto
  and (s.prossima_scadenza is not null or (p.scadenza is null and p.scadenza_2 is null));

drop function public.vetrina_del_giorno();

create function public.vetrina_del_giorno()
returns table (
  posizione         integer,
  id                uuid,
  ean               text,
  marca             text,
  descrizione       text,
  colore            text,
  taglia            text,
  prezzo_listino    numeric,
  prezzo_soci       numeric,
  prossima_scadenza date,
  immagine_path     text,
  prezzo_promo      numeric,
  promo_fino_al     date
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_oggi   date := (now() at time zone 'Europe/Rome')::date;
  v_pausa  integer := public.vetrina_impostazione('vetrina_pausa_giorni', 3);
  v_quanti integer;
begin
  if public.socio_corrente_id() is null and not public.is_staff() then
    return;
  end if;

  if not exists (select 1 from public.vetrina v where v.giorno = v_oggi) then
    perform pg_advisory_xact_lock(hashtext('psc.vetrina'));
    if not exists (select 1 from public.vetrina v where v.giorno = v_oggi) then
      v_quanti := greatest(0, public.vetrina_impostazione('vetrina_totale', 10) - (
        select count(*)::integer from public.offerte o
        where o.pubblicata and o.valida_dal <= now() and (o.valida_al is null or o.valida_al > now())
      ));
      insert into public.vetrina (giorno, posizione, prodotto_id, punteggio)
      select v_oggi, row_number() over (order by s.punteggio desc, s.ean), s.id, s.punteggio
      from (
        select p.id, p.ean, p.punteggio
        from public.prodotti_in_offerta p
        where not exists (
          select 1 from public.vetrina v
          where v.prodotto_id = p.id and v.giorno >= v_oggi - v_pausa and v.giorno < v_oggi
        )
        order by p.punteggio desc, p.ean
        limit v_quanti
      ) s;
    end if;
  end if;

  return query
  select v.posizione, p.id, p.ean, p.marca, p.descrizione, p.colore, p.taglia,
         p.prezzo_listino, p.prezzo_soci, p.prossima_scadenza, p.immagine_path, p.prezzo_promo, p.promo_fino_al
  from public.vetrina v
  join public.prodotti_in_offerta p on p.id = v.prodotto_id
  where v.giorno = v_oggi
  order by v.posizione;
end;
$$;

revoke execute on function public.vetrina_del_giorno() from public, anon;
grant execute on function public.vetrina_del_giorno() to authenticated;
