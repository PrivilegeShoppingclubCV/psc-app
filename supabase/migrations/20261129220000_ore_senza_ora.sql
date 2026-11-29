-- Scontrini per ora del giorno: le vendite arrivate senza ora (file vendite di
-- ReadyPro di prima della colonna "Ora") sono salvate alla mezzanotte UTC, cioè
-- all'1 o alle 2 di notte di Roma, e riempivano la colonna delle 1. Ora si
-- tengono fuori dal grafico degli orari (restano in tutti gli altri numeri) e si
-- contano a parte in 'senza_ora'. Rieseguibile.

-- Vero se l'istante è la mezzanotte UTC esatta: è come import_istante salva le
-- vendite senza ora (nessun negozio vende all'1 o alle 2 di notte).
create or replace function interno.senza_ora(p_istante timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_istante at time zone 'UTC')::time = time '00:00';
$$;

revoke execute on all functions in schema interno from public;

create or replace function public.admin_andamento_vendite(p_dal date, p_al date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_giorni  int;
  v_pdal    date;
  v_pal     date;
  v_esito   jsonb;
begin
  if not public.is_admin() then
    raise exception 'Solo gli admin vedono l''andamento delle vendite.' using errcode = '42501';
  end if;
  if p_dal is null or p_al is null or p_al < p_dal then
    raise exception 'Periodo non valido.';
  end if;
  v_giorni := p_al - p_dal + 1;
  v_pal  := p_dal - 1;
  v_pdal := p_dal - v_giorni;

  with v as (
    select x.*, (x.data_vendita at time zone 'Europe/Rome') as locale
    from public.vendite x
    where x.data_vendita >= (v_pdal::timestamp at time zone 'Europe/Rome')
      and x.data_vendita <  ((p_al + 1)::timestamp at time zone 'Europe/Rome')
  ),
  periodo as (select * from v where locale::date >= p_dal),
  prima   as (select * from v where locale::date <= v_pal),
  giorni as (
    select g::date as giorno from generate_series(p_dal, p_al, interval '1 day') g
  )
  select jsonb_build_object(
    'dal', p_dal, 'al', p_al, 'giorni_periodo', v_giorni,
    'totali', (select jsonb_build_object(
        'incasso',          coalesce(sum(totale), 0),
        'vendite_lorde',    coalesce(sum(totale) filter (where totale > 0), 0),
        'scontrini',        count(*) filter (where totale > 0),
        'resi',             count(*) filter (where totale < 0),
        'incasso_soci',     coalesce(sum(totale) filter (where socio_id is not null), 0),
        'scontrini_soci',   count(*) filter (where totale > 0 and socio_id is not null),
        'soci_acquirenti',  count(distinct socio_id),
        'senza_tessera',    count(*) filter (where totale > 0 and tessera is null)
      ) from periodo),
    'precedente', (select jsonb_build_object(
        'dal', v_pdal, 'al', v_pal,
        'incasso',          coalesce(sum(totale), 0),
        'vendite_lorde',    coalesce(sum(totale) filter (where totale > 0), 0),
        'scontrini',        count(*) filter (where totale > 0),
        'incasso_soci',     coalesce(sum(totale) filter (where socio_id is not null), 0),
        'scontrini_soci',   count(*) filter (where totale > 0 and socio_id is not null),
        'soci_acquirenti',  count(distinct socio_id)
      ) from prima),
    'per_giorno', (select coalesce(jsonb_agg(jsonb_build_object(
        'giorno',        g.giorno,
        'incasso_soci',  coalesce((select sum(totale) from periodo p where p.locale::date = g.giorno and p.socio_id is not null), 0),
        'incasso_altri', coalesce((select sum(totale) from periodo p where p.locale::date = g.giorno and p.socio_id is null), 0),
        'scontrini',     (select count(*) from periodo p where p.locale::date = g.giorno and p.totale > 0)
      ) order by g.giorno), '[]'::jsonb) from giorni g),
    'per_negozio', (select coalesce(jsonb_agg(n order by (n->>'incasso')::numeric desc), '[]'::jsonb) from (
        select jsonb_build_object(
          'negozio',      coalesce(ng.nome, p.cassa, 'Cassa non indicata'),
          'incasso',      sum(p.totale),
          'scontrini',    count(*) filter (where p.totale > 0),
          'lordo',        coalesce(sum(p.totale) filter (where p.totale > 0), 0),
          'incasso_soci', coalesce(sum(p.totale) filter (where p.socio_id is not null), 0)
        ) as n
        from periodo p left join public.negozi ng on ng.id = p.negozio_id
        group by coalesce(ng.nome, p.cassa, 'Cassa non indicata')
      ) t),
    'per_ora', (select coalesce(jsonb_agg(jsonb_build_object('ora', ora, 'scontrini', scontrini) order by ora), '[]'::jsonb) from (
        select extract(hour from locale)::int as ora, count(*) as scontrini
        from periodo where totale > 0 and not interno.senza_ora(data_vendita)
        group by 1
      ) t),
    'senza_ora', (select count(*) from periodo where totale > 0 and interno.senza_ora(data_vendita)),
    'nuovi_soci', (select count(*) from public.soci where iscritto_il between p_dal and p_al),
    'nuovi_soci_precedente', (select count(*) from public.soci where iscritto_il between v_pdal and v_pal),
    'prima_vendita', (select min(data_vendita) from public.vendite),
    'ultima_vendita', (select max(data_vendita) from public.vendite)
  ) into v_esito;

  return v_esito;
end;
$$;

revoke execute on function public.admin_andamento_vendite(date, date) from public, anon;
grant execute on function public.admin_andamento_vendite(date, date) to authenticated;

