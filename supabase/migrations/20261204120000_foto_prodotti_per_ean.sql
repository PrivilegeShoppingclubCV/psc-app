-- Strumento foto: cerca più prodotti insieme dal codice EAN.
-- In negozio si scrivono gli EAN dei prodotti da mettere in offerta: lo strumento
-- li carica da qui senza dover copiare le righe dal gestionale.
-- Restituisce anche i prodotti senza pezzi e una riga per ogni EAN cercato
-- (nello stesso ordine): quelli che non ci sono tornano con trovato = false.
-- "08058664140398" e "8058664140398" valgono come lo stesso codice.

-- Indice per trovare l'EAN anche con gli zeri davanti diversi.
create index if not exists prodotti_ean_senza_zeri_idx on public.prodotti (ltrim(ean, '0'));

create or replace function public.foto_prodotti_per_ean(p_ean text[])
returns table (
  cercato           text,
  trovato           boolean,
  ean               text,
  sku               text,
  marca             text,
  descrizione       text,
  colore            text,
  taglia            text,
  categoria         text,
  disponibilita     integer,
  prezzo_listino    numeric,
  prezzo_soci       numeric,
  iva               numeric,
  scadenza          date,
  scadenza_2        date,
  note_scadenza     text,
  tipo_6            text,
  tipo_7            text,
  valore_fermo      numeric,
  prossima_scadenza date,
  arrivato_il       date,
  ha_foto           boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_op public.foto_operatori;
begin
  v_op := interno.foto_operatore_corrente();
  if v_op.id is null then
    raise exception 'Non sei autorizzato' using errcode = '42501';
  end if;
  if coalesce(array_length(p_ean, 1), 0) > 500 then
    raise exception 'Al massimo 500 EAN per volta' using errcode = '22023';
  end if;

  return query
  select c.cercato, p.ean is not null,
         p.ean, p.sku, p.marca, p.descrizione, p.colore, p.taglia, p.categoria,
         p.disponibilita, p.prezzo_listino, p.prezzo_soci, p.iva,
         p.scadenza, p.scadenza_2, p.note_scadenza, p.tipo_6, p.tipo_7,
         p.valore_fermo,
         least(
           case when p.scadenza >= (now() at time zone 'Europe/Rome')::date then p.scadenza end,
           case when p.scadenza_2 >= (now() at time zone 'Europe/Rome')::date then p.scadenza_2 end
         ),
         p.arrivato_il, p.immagine_path is not null
  from unnest(p_ean) with ordinality as c (cercato, n)
  left join lateral (
    select x.*
    from public.prodotti x
    where ltrim(x.ean, '0') = ltrim(btrim(c.cercato), '0')
    order by (x.ean = btrim(c.cercato)) desc
    limit 1
  ) p on true
  order by c.n;
end;
$$;

revoke execute on function public.foto_prodotti_per_ean(text[]) from public, anon;
grant execute on function public.foto_prodotti_per_ean(text[]) to authenticated;
