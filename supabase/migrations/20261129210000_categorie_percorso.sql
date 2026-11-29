-- Brand e categorie: la categoria di ReadyPro è un percorso il cui ultimo pezzo è
-- il brand, es. "Negozio/Cibo e bevande/Dolci/Cioccolata/Lindt".
--   * "Negozio" all'inizio (la radice) si toglie.
--   * Categoria = primo livello ("Cibo e bevande"), sottocategoria = secondo
--     livello ("Dolci"), brand = ultimo pezzo ("Lindt").
--   * Una colonna Marca o Sottocategoria nel file righe, se c'è, vince sul percorso.
--   * Una categoria senza "/" resta com'è.
-- Va eseguita dopo 20261129200000_vendite_brand_categorie.sql. Rieseguibile.

create or replace function interno.categoria_pezzi(p_percorso text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case when p_percorso is null or btrim(p_percorso) = '' then '{}'::text[]
    else array(
      select btrim(x) from unnest(string_to_array(p_percorso, '/')) with ordinality as u(x, o)
      where btrim(x) <> ''
        and not (o = 1 and lower(btrim(x)) = 'negozio')
      order by o
    ) end;
$$;

create or replace function interno.righe_vendute(p_dal date, p_al date)
returns table (
  giorno date, numero_documento text, socio boolean, quantita numeric, importo numeric,
  marca text, categoria text, sottocategoria text
)
language sql
stable
security definer
set search_path = ''
as $$
  select (v.data_vendita at time zone 'Europe/Rome')::date,
         v.numero_documento,
         v.socio_id is not null,
         coalesce(r.quantita, 1),
         coalesce(r.importo, 0),
         -- Percorso con "/": ultimo pezzo = brand, poi 1° e 2° livello (mai il brand).
         coalesce(r.marca, p.marca,
                  case when position('/' in c.percorso) > 0 then c.pezzi[cardinality(c.pezzi)] end),
         case when position('/' in c.percorso) > 0
              then case when cardinality(c.pezzi) >= 2 then c.pezzi[1] end
              else nullif(btrim(c.percorso), '') end,
         coalesce(r.sottocategoria,
                  case when position('/' in c.percorso) > 0 and cardinality(c.pezzi) >= 3 then c.pezzi[2] end)
  from public.vendite_righe r
  join public.vendite v on v.numero_norm = r.numero_documento
  left join lateral (
    select pr.marca, pr.categoria from public.prodotti pr
    where pr.ean = coalesce(r.codice_barre, r.codice)
       or pr.ean = r.codice
       or (pr.sku is not null and pr.sku = r.codice)
    order by (pr.ean = coalesce(r.codice_barre, r.codice)) desc
    limit 1
  ) p on true
  cross join lateral (
    select coalesce(r.categoria, p.categoria) as percorso,
           interno.categoria_pezzi(coalesce(r.categoria, p.categoria)) as pezzi
  ) c
  where v.data_vendita >= (p_dal::timestamp at time zone 'Europe/Rome')
    and v.data_vendita <  ((p_al + 1)::timestamp at time zone 'Europe/Rome');
$$;

revoke execute on all functions in schema interno from public;
