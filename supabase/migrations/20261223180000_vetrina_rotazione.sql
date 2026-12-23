-- Vetrina che ruota: un prodotto uscito di recente perde punteggio.
--
-- Prima: punteggio = valore fermo × scadenza, e una pausa di 3 giorni. I
-- prodotti con il valore più alto tornavano quindi sempre, ogni 4 giorni.
--
-- Ora, solo per la scelta della vetrina del giorno, il punteggio si moltiplica
-- per un fattore di "stanchezza":
--   ogni uscita degli ultimi vetrina_recupero_giorni giorni (30) pesa 1 il
--   giorno dopo e scende di poco ogni giorno in cui il prodotto non esce,
--   fino a 0 dopo 30 giorni;
--   fattore = (1 - vetrina_calo_percento / 100) ^ somma dei pesi.
-- Con il calo al 50%: dopo un'uscita il prodotto torna con circa metà
-- punteggio, dopo tre uscite ravvicinate con circa un ottavo, e risale piano
-- piano finché resta fuori. Dopo 30 giorni senza uscite torna come nuovo.
-- La pausa di vetrina_pausa_giorni resta com'era.
-- Il catalogo "Vedi tutte le offerte" non cambia: usa sempre il punteggio pieno.
-- Le due impostazioni si cambiano dalla tabella impostazioni, senza codice.

create or replace function public.vetrina_del_giorno()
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
  v_oggi     date := (now() at time zone 'Europe/Rome')::date;
  v_pausa    integer := public.vetrina_impostazione('vetrina_pausa_giorni', 3);
  v_recupero integer := greatest(1, public.vetrina_impostazione('vetrina_recupero_giorni', 30));
  v_calo     integer := least(95, greatest(0, public.vetrina_impostazione('vetrina_calo_percento', 50)));
  v_quanti   integer;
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
        select p.id, p.ean,
               round(p.punteggio * power(1 - v_calo / 100.0, coalesce(u.stanchezza, 0)), 2) as punteggio
        from public.prodotti_in_offerta p
        left join lateral (
          select sum(1 - (v_oggi - v.giorno - 1)::numeric / v_recupero) as stanchezza
          from public.vetrina v
          where v.prodotto_id = p.id and v.giorno >= v_oggi - v_recupero and v.giorno < v_oggi
        ) u on true
        where not exists (
          select 1 from public.vetrina v
          where v.prodotto_id = p.id and v.giorno >= v_oggi - v_pausa and v.giorno < v_oggi
        )
        order by 3 desc, p.ean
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
