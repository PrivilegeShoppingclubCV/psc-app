-- Prezzo promo e data newsletter dal nuovo export di ReadyPro (dicembre 2026).
--
-- PREZZO PROMO: il prezzo con cui il negozio vuole uscire in questi giorni
-- (di solito il prezzo tesserati scontato del 20-30%).
-- DATA NEWSLETTER: il giorno della newsletter in cui esce il prodotto.
--
-- Nell'app il promo vale dal giorno della newsletter (subito, se la data
-- manca o è passata) finché resta nel file: a ogni import i due campi si
-- sovrascrivono, quindi un prodotto senza promo nel nuovo file torna al
-- prezzo tesserati normale. Il promo conta solo se è più basso del prezzo
-- tesserati. Il valore fermo resta calcolato sul prezzo tesserati normale.

alter table public.prodotti
  add column prezzo_promo numeric(10, 2) check (prezzo_promo is null or prezzo_promo > 0),
  add column data_newsletter date;

create index prodotti_data_newsletter_idx on public.prodotti (data_newsletter) where data_newsletter is not null;

-- Il prezzo promo valido oggi (fuso di Roma), o null.
create function public.promo_attivo(p_promo numeric, p_soci numeric, p_newsletter date)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case
    when p_promo > 0 and p_soci > 0 and p_promo < p_soci
     and (p_newsletter is null or p_newsletter <= (now() at time zone 'Europe/Rome')::date)
    then p_promo
  end;
$$;

-- La vista aggiunge in fondo il promo valido oggi e la data newsletter
-- (create or replace accetta solo colonne nuove alla fine).
create or replace view public.prodotti_in_offerta
with (security_invoker = true)
as
select
  p.id, p.ean, p.sku, p.marca, p.descrizione, p.colore, p.taglia, p.disponibilita,
  p.prezzo_listino, p.prezzo_soci, p.valore_fermo, p.categoria, p.immagine_path,
  s.prossima_scadenza,
  round(p.valore_fermo * (1 + greatest(0, f.finestra - (s.prossima_scadenza - f.oggi))::numeric / f.finestra), 2) as punteggio,
  public.promo_attivo(p.prezzo_promo, p.prezzo_soci, p.data_newsletter) as prezzo_promo,
  p.data_newsletter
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
where p.disponibilita > 0
  and p.prezzo_soci > 0
  and p.immagine_path is not null
  and not p.nascosto
  and (s.prossima_scadenza is not null or (p.scadenza is null and p.scadenza_2 is null));

-- vetrina_del_giorno restituisce anche il promo: cambia il tipo restituito,
-- quindi si ricrea. Il corpo è uguale a prima, più la colonna prezzo_promo.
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
  prezzo_promo      numeric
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
         p.prezzo_listino, p.prezzo_soci, p.prossima_scadenza, p.immagine_path, p.prezzo_promo
  from public.vetrina v
  join public.prodotti_in_offerta p on p.id = v.prodotto_id
  where v.giorno = v_oggi
  order by v.posizione;
end;
$$;

revoke execute on function public.vetrina_del_giorno() from public, anon;
grant execute on function public.vetrina_del_giorno() to authenticated;

-- L'import scrive anche promo e data newsletter. Se il file non li ha, restano
-- vuoti: il promo vale solo finché è nel file.
create or replace function public.importa_prodotti(p_import uuid, p_righe jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_righe integer;
begin
  if not interno.puo_importare() then
    raise exception 'Solo un admin può importare.' using errcode = 'insufficient_privilege';
  end if;

  insert into public.prodotti (
    ean, sku, marca, descrizione, colore, taglia, disponibilita, prezzo_listino, prezzo_soci, iva,
    scadenza, scadenza_2, note_scadenza, tipo_6, tipo_7, categoria, arrivato_il,
    prezzo_promo, data_newsletter, ultimo_import, importato_il
  )
  select distinct on (btrim(r.ean))
    btrim(r.ean), nullif(btrim(r.sku), ''), nullif(btrim(r.marca), ''), btrim(r.descrizione),
    nullif(btrim(r.colore), ''), nullif(btrim(r.taglia), ''), coalesce(r.disponibilita, 0),
    r.prezzo_listino, r.prezzo_soci, r.iva, r.scadenza, r.scadenza_2, nullif(btrim(r.note_scadenza), ''),
    nullif(btrim(r.tipo_6), ''), nullif(btrim(r.tipo_7), ''), nullif(btrim(r.categoria), ''), r.arrivato_il,
    case when r.prezzo_promo > 0 then round(r.prezzo_promo, 2) end, r.data_newsletter, p_import, now()
  from jsonb_to_recordset(p_righe) as r (
    ean text, sku text, marca text, descrizione text, colore text, taglia text, disponibilita integer,
    prezzo_listino numeric, prezzo_soci numeric, iva numeric, scadenza date, scadenza_2 date,
    note_scadenza text, tipo_6 text, tipo_7 text, categoria text, arrivato_il date,
    prezzo_promo numeric, data_newsletter date
  )
  where coalesce(btrim(r.ean), '') <> '' and coalesce(btrim(r.descrizione), '') <> ''
  on conflict (ean) do update set
    sku = excluded.sku,
    marca = excluded.marca,
    descrizione = excluded.descrizione,
    colore = excluded.colore,
    taglia = excluded.taglia,
    disponibilita = excluded.disponibilita,
    prezzo_listino = excluded.prezzo_listino,
    prezzo_soci = excluded.prezzo_soci,
    iva = excluded.iva,
    scadenza = excluded.scadenza,
    scadenza_2 = excluded.scadenza_2,
    note_scadenza = excluded.note_scadenza,
    tipo_6 = excluded.tipo_6,
    tipo_7 = excluded.tipo_7,
    categoria = excluded.categoria,
    -- Se il foglio non ha la colonna della data, resta quella che c'era.
    arrivato_il = coalesce(excluded.arrivato_il, public.prodotti.arrivato_il),
    prezzo_promo = excluded.prezzo_promo,
    data_newsletter = excluded.data_newsletter,
    ultimo_import = excluded.ultimo_import,
    importato_il = excluded.importato_il;
  get diagnostics v_righe = row_count;
  return v_righe;
end;
$$;
