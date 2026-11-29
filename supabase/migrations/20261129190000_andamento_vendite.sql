-- Andamento delle vendite nella Panoramica del pannello admin.
--
-- Gli scontrini dei soci restano solo 30 giorni e le righe dei file ReadyPro si
-- cancellano dopo 30 giorni: per vedere l'andamento serve uno storico che resti.
--   * public.vendite: una riga per N.Doc. (ricevuta di cassa), di tutti i clienti,
--     soci e non. Si tiene per sempre (sono poche righe: testata, niente articoli).
--   * Si riempie da sola a ogni file vendite elaborato, come gli scontrini.
--   * Alla prima esecuzione recupera le vendite dei file ancora presenti
--     (in pratica circa gli ultimi 30 giorni).
--   * public.admin_andamento_vendite(dal, al): i numeri della Panoramica, solo admin.
-- Rieseguibile: si può lanciare più volte senza doppioni.

create table if not exists public.vendite (
  numero_documento text primary key,       -- N.Doc. di ReadyPro, unico tra le casse
  tipo_documento   text,
  data_vendita     timestamptz not null,
  totale           numeric(10, 2) not null, -- negativo per i resi
  negozio_id       uuid references public.negozi (id) on delete set null,
  cassa            text,                    -- come arriva ("Cassa 1")
  tessera          text,                    -- Cod.Barre dell'intestatario, se c'è
  socio_id         uuid references public.soci (id) on delete set null,
  import_batch_id  uuid references public.import_batch (id) on delete set null,
  creato_il        timestamptz not null default now()
);

create index if not exists vendite_data on public.vendite (data_vendita);
create index if not exists vendite_socio on public.vendite (socio_id) where socio_id is not null;

alter table public.vendite enable row level security;

drop policy if exists "vendite: solo admin" on public.vendite;
create policy "vendite: solo admin" on public.vendite
  for select to authenticated using ((select public.is_admin()));

grant select on public.vendite to authenticated;

-- Dalle righe di un file vendite salva tutte le ricevute (anche senza tessera o con
-- una tessera che l'app non conosce). Legge e basta: punti e scontrini non cambiano.
create or replace function interno.salva_vendite(p_batch_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mappa   jsonb := (select mappatura_colonne from public.import_batch where id = p_batch_id);
  r         public.import_righe;
  v_numero  text;
  v_data    timestamptz;
  v_importo numeric;
  v_tessera text;
  v_cassa   text;
begin
  if v_mappa is null or not (v_mappa ? 'importo' and v_mappa ? 'riferimento') then
    return;
  end if;

  for r in select * from public.import_righe where batch_id = p_batch_id loop
    begin
      v_numero := interno.import_testo(r.dati, v_mappa, 'riferimento');
      continue when v_numero is null;
      v_data := interno.import_istante(interno.import_testo(r.dati, v_mappa, 'data'),
                                       interno.import_testo(r.dati, v_mappa, 'ora'));
      continue when v_data is null;
      v_importo := interno.import_numero(interno.import_testo(r.dati, v_mappa, 'importo'));
      continue when v_importo is null;
      v_tessera := case when interno.import_testo(r.dati, v_mappa, 'numero_tessera') is not null
                        then interno.import_tessera(r.dati, v_mappa) end;
      v_cassa := interno.import_testo(r.dati, v_mappa, 'negozio');

      insert into public.vendite (
        numero_documento, tipo_documento, data_vendita, totale,
        negozio_id, cassa, tessera, socio_id, import_batch_id
      ) values (
        v_numero,
        interno.import_testo(r.dati, v_mappa, 'tipo_documento'),
        v_data,
        v_importo,
        (select id from public.negozi where codice_gestionale = v_cassa),
        v_cassa,
        v_tessera,
        coalesce(r.socio_id, case when v_tessera is not null then interno.socio_da_tessera(v_tessera) end),
        p_batch_id
      )
      on conflict (numero_documento) do update set
        tipo_documento = excluded.tipo_documento,
        data_vendita   = excluded.data_vendita,
        totale         = excluded.totale,
        negozio_id     = excluded.negozio_id,
        cassa          = excluded.cassa,
        tessera        = excluded.tessera,
        socio_id       = coalesce(excluded.socio_id, public.vendite.socio_id);
    exception when others then
      null; -- una riga strana non deve fermare l'invio
    end;
  end loop;
end;
$$;

create or replace function interno.vendite_da_batch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform interno.salva_vendite(new.id);
  return new;
end;
$$;

drop trigger if exists import_batch_vendite on public.import_batch;
create trigger import_batch_vendite
  after update of stato on public.import_batch
  for each row
  when (new.tipo = 'movimenti_punti' and new.stato = 'elaborato' and old.stato is distinct from 'elaborato')
  execute function interno.vendite_da_batch();

revoke execute on all functions in schema interno from public;

-- I numeri della Panoramica per i giorni da p_dal a p_al (compresi, ora di Roma),
-- con lo stesso numero di giorni subito prima per il confronto.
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
        from periodo where totale > 0
        group by 1
      ) t),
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

-- Recupera le vendite dei file ancora presenti (le righe restano circa 30 giorni).
do $$
declare
  b record;
begin
  for b in
    select id from public.import_batch
    where tipo = 'movimenti_punti' and stato = 'elaborato'
    order by creato_il
  loop
    perform interno.salva_vendite(b.id);
  end loop;
end;
$$;
