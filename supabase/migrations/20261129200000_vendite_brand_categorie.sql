-- Vendite per brand e categoria nella Panoramica del pannello admin.
--
-- Le righe degli scontrini (prodotti venduti) oggi restano poco: 1 giorno per le
-- vendite senza tessera, 30 giorni per quelle dei soci. Per i confronti serve uno
-- storico che resti:
--   * public.vendite_righe: ogni riga del file righe di ReadyPro, di tutte le
--     vendite, tenuta per sempre. Codice, codice a barre, quantità, importo e, se il
--     filtro di ReadyPro li esporta, Marca, Categoria e Sottocategoria.
--   * Marca e categoria che mancano nel file si prendono dall'elenco Prodotti del
--     pannello (per codice a barre/EAN o SKU), al momento della lettura: aggiornando
--     i prodotti si aggiorna anche lo storico.
--   * public.admin_vendite_gruppi(dal, al, per, categoria, confronta): classifica e
--     confronto nel tempo, solo admin.
-- Va eseguita dopo 20261129190000_andamento_vendite.sql. Rieseguibile.

-- Lo stesso numero documento scritto nei due file ("000123" e "123").
alter table public.vendite add column if not exists numero_norm text generated always as (
  coalesce(nullif(ltrim(substring(btrim(numero_documento) from '^(\d+)'), '0'), ''), nullif(btrim(numero_documento), ''))
) stored;
create index if not exists vendite_numero_norm on public.vendite (numero_norm);

create table if not exists public.vendite_righe (
  chiave           text primary key,        -- la stessa di scontrini_righe
  numero_documento text not null,           -- già normalizzato
  codice           text,
  codice_barre     text,
  descrizione      text not null,
  quantita         numeric(12, 3),
  importo          numeric(10, 2),
  marca            text,
  categoria        text,
  sottocategoria   text,
  ricevuto_il      timestamptz not null default now()
);

create index if not exists vendite_righe_numero on public.vendite_righe (numero_documento);

alter table public.vendite_righe enable row level security;
drop policy if exists "vendite_righe: solo admin" on public.vendite_righe;
create policy "vendite_righe: solo admin" on public.vendite_righe
  for select to authenticated using ((select public.is_admin()));
grant select on public.vendite_righe to authenticated;

-- Per cercare i prodotti dal codice letto in cassa.
create index if not exists prodotti_sku_idx on public.prodotti (sku) where sku is not null;

-- Colonne riconosciute dal nome: aggiunte marca, categoria, sottocategoria e
-- codice a barre. "Descrizione categoria" non è più scambiata per la descrizione.
create or replace function interno.colonna_righe(p_mappa jsonb, p_colonne text[], p_campo text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  c    text;
  v_ok boolean;
begin
  if p_mappa ? p_campo then
    return p_mappa ->> p_campo;
  end if;
  foreach c in array p_colonne loop
    v_ok := case p_campo
      when 'numero_documento' then c ~* '(numero.*doc|n\.\s*doc)'
      when 'id_riga'          then c ~* '(id\s*dettaglio|progressivo\s*linea|^id$)'
      when 'descrizione'      then c ~* 'descrizione' and c !~* '(tipo|estesa|divisa|imposte|conto|categ|marca|marchio|reparto|famiglia|gruppo)'
      when 'quantita'         then c ~* '^(q\.?\s*t[aà]|quant)' and c !~* '(evasa|residua|composizione|magazzino)'
      when 'importo'          then c ~* '(totale|importo)' and c !~* '(non\s*scontato|esclusa|imposte)'
      when 'codice'           then c ~* '(^cod\.?$|codice|ean|barre)' and c !~* '(progressivo|divisa|intestatario|produttore|imposte|conto|categ|marca|marchio|reparto|famiglia|gruppo)'
      when 'codice_barre'     then c ~* '(barre|ean)'
      when 'ordine'           then c ~* 'ordinamento'
      when 'marca'            then c ~* '(marca|marchio|brand|produttore)' and c !~* '(^cod|codice)'
      when 'sottocategoria'   then c ~* '(sotto\s*-?\s*(categoria|gruppo|famiglia|reparto)|sub\s*categ)' and c !~* '(^cod|codice)'
      when 'categoria'        then c ~* '(categoria|reparto|famiglia|gruppo\s*merc)' and c !~* '(sotto|sub|^cod|codice)'
      else false end;
    if v_ok then
      return c;
    end if;
  end loop;
  return null;
end;
$$;

-- Come prima, in più salva ogni riga anche nello storico vendite_righe.
create or replace function public.gestionale_ricevi_righe(
  p_chiave        text,
  p_nome_file     text,
  p_impronta_file text,
  p_righe         jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chiave_id uuid := interno.gestionale_verifica_chiave(p_chiave);
  v_mappa     jsonb := coalesce((select valore from public.impostazioni where chiave = 'gestionale_mappatura_righe'), '{}');
  v_colonne   text[];
  c_numero    text; c_desc text; c_qta text; c_importo text; c_id text; c_codice text; c_ordine text;
  c_barre     text; c_marca text; c_cat text; c_sotto text;
  r           jsonb;
  n           bigint;
  v_numero    text;
  v_desc      text;
  v_chiave    text;
  v_salvate   int := 0;
  v_visti     jsonb := '{}';
  v_base      text;
  v_volta     int;
  v_saltate   int := 0;
begin
  if jsonb_typeof(p_righe) is distinct from 'array' then
    raise exception 'Le righe devono essere un elenco.';
  end if;
  if jsonb_array_length(p_righe) = 0 then
    return jsonb_build_object('esito', 'vuoto');
  end if;

  select array_agg(k) into v_colonne from jsonb_object_keys(p_righe -> 0) k;
  c_numero  := interno.colonna_righe(v_mappa, v_colonne, 'numero_documento');
  c_desc    := interno.colonna_righe(v_mappa, v_colonne, 'descrizione');
  c_qta     := interno.colonna_righe(v_mappa, v_colonne, 'quantita');
  c_importo := interno.colonna_righe(v_mappa, v_colonne, 'importo');
  c_id      := interno.colonna_righe(v_mappa, v_colonne, 'id_riga');
  c_codice  := interno.colonna_righe(v_mappa, v_colonne, 'codice');
  c_ordine  := interno.colonna_righe(v_mappa, v_colonne, 'ordine');
  c_barre   := interno.colonna_righe(v_mappa, v_colonne, 'codice_barre');
  c_marca   := interno.colonna_righe(v_mappa, v_colonne, 'marca');
  c_cat     := interno.colonna_righe(v_mappa, v_colonne, 'categoria');
  c_sotto   := interno.colonna_righe(v_mappa, v_colonne, 'sottocategoria');
  if c_numero is null or c_desc is null then
    raise exception 'Righe scontrini: non trovo le colonne del numero documento e della descrizione (colonne: %). Imposta la mappatura nel pannello.',
      array_to_string(v_colonne, ', ');
  end if;

  for r, n in select e, i from jsonb_array_elements(p_righe) with ordinality as x(e, i) loop
    v_numero := interno.numero_documento(r ->> c_numero);
    v_desc := nullif(btrim(r ->> c_desc), '');
    if v_numero is null or v_desc is null then
      v_saltate := v_saltate + 1;
      continue;
    end if;
    v_base := v_numero || '#' || md5(r::text);
    v_volta := coalesce((v_visti ->> v_base)::int, 0) + 1;
    v_visti := v_visti || jsonb_build_object(v_base, v_volta);
    v_chiave := coalesce(nullif(btrim(r ->> c_id), ''), v_base || '#' || v_volta);
    begin
      insert into public.scontrini_righe (chiave, numero_documento, ordine, codice, descrizione, quantita, importo)
      values (
        v_chiave,
        v_numero,
        coalesce(round(interno.import_numero(r ->> c_ordine))::int, n::int),
        nullif(btrim(r ->> c_codice), ''),
        v_desc,
        interno.import_numero(r ->> c_qta),
        interno.import_numero(r ->> c_importo)
      )
      on conflict (chiave) do update set
        numero_documento = excluded.numero_documento,
        codice = excluded.codice,
        descrizione = excluded.descrizione,
        quantita = excluded.quantita,
        importo = excluded.importo;

      insert into public.vendite_righe (chiave, numero_documento, codice, codice_barre, descrizione,
                                        quantita, importo, marca, categoria, sottocategoria)
      values (
        v_chiave,
        v_numero,
        nullif(btrim(r ->> c_codice), ''),
        case when c_barre is not null then nullif(btrim(r ->> c_barre), '') end,
        v_desc,
        interno.import_numero(r ->> c_qta),
        interno.import_numero(r ->> c_importo),
        case when c_marca is not null then nullif(btrim(r ->> c_marca), '') end,
        case when c_cat   is not null then nullif(btrim(r ->> c_cat), '')   end,
        case when c_sotto is not null then nullif(btrim(r ->> c_sotto), '') end
      )
      on conflict (chiave) do update set
        numero_documento = excluded.numero_documento,
        codice           = excluded.codice,
        codice_barre     = excluded.codice_barre,
        descrizione      = excluded.descrizione,
        quantita         = excluded.quantita,
        importo          = excluded.importo,
        marca            = excluded.marca,
        categoria        = excluded.categoria,
        sottocategoria   = excluded.sottocategoria;
      v_salvate := v_salvate + 1;
    exception when others then
      v_saltate := v_saltate + 1;
    end;
  end loop;

  perform interno.pulisci_righe_scontrini();
  return jsonb_build_object('esito', 'elaborato', 'righe_ok', v_salvate, 'righe_saltate', v_saltate);
end;
$$;

revoke execute on all functions in schema interno from public;
revoke execute on function public.gestionale_ricevi_righe(text, text, text, jsonb) from public;
grant execute on function public.gestionale_ricevi_righe(text, text, text, jsonb) to anon, authenticated;

-- Righe vendute con data, negozio, socio e marca/categoria già risolte.
-- Marca e categoria: dal file di ReadyPro, altrimenti dall'elenco Prodotti.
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
         coalesce(r.marca, p.marca),
         coalesce(r.categoria, p.categoria),
         r.sottocategoria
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
  where v.data_vendita >= (p_dal::timestamp at time zone 'Europe/Rome')
    and v.data_vendita <  ((p_al + 1)::timestamp at time zone 'Europe/Rome');
$$;

revoke execute on all functions in schema interno from public;

-- Classifica per marca, categoria o sottocategoria, con il periodo prima, e
-- l'andamento nel tempo dei gruppi scelti (p_confronta, al massimo 4; vuoto = i primi 3).
--   p_per: 'marca' | 'categoria' | 'sottocategoria'
--   p_categoria: solo le righe di questa categoria (per vedere le sue
--                sottocategorie o i suoi brand); null = tutte.
create or replace function public.admin_vendite_gruppi(
  p_dal date, p_al date, p_per text, p_categoria text default null, p_confronta text[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_giorni int;
  v_pdal   date;
  v_passo  text;
  v_esito  jsonb;
begin
  if not public.is_admin() then
    raise exception 'Solo gli admin vedono le vendite per brand e categoria.' using errcode = '42501';
  end if;
  if p_dal is null or p_al is null or p_al < p_dal then
    raise exception 'Periodo non valido.';
  end if;
  if p_per not in ('marca', 'categoria', 'sottocategoria') then
    raise exception 'Raggruppamento non previsto: %', p_per;
  end if;
  v_giorni := p_al - p_dal + 1;
  v_pdal := p_dal - v_giorni;
  -- Punti del grafico: giorni fino a un mese, settimane fino a 3 mesi, poi mesi.
  v_passo := case when v_giorni <= 31 then 'day' when v_giorni <= 92 then 'week' else 'month' end;

  with righe as (
    select x.*,
           coalesce(case p_per when 'marca' then x.marca when 'categoria' then x.categoria else x.sottocategoria end,
                    'Non indicato') as gruppo
    from interno.righe_vendute(v_pdal, p_al) x
    where p_categoria is null or x.categoria = p_categoria
  ),
  ora   as (select * from righe where giorno >= p_dal),
  prima as (select * from righe where giorno <  p_dal),
  gruppi as (
    select gruppo,
           sum(importo) as incasso,
           sum(quantita) as pezzi,
           count(distinct numero_documento) as scontrini,
           coalesce(sum(importo) filter (where socio), 0) as incasso_soci
    from ora group by gruppo
  ),
  gruppi_prima as (
    select gruppo, sum(importo) as incasso from prima group by gruppo
  ),
  passi as (
    select distinct date_trunc(v_passo, g)::date as passo
    from generate_series(p_dal, p_al, interval '1 day') g
  ),
  -- I gruppi scelti, oppure i primi 3 (senza «Non indicato») se non c'è scelta.
  scelti as (
    (select u.gruppo from unnest(coalesce(p_confronta, '{}'::text[])) with ordinality as u(gruppo, o) order by u.o limit 4)
    union all
    (select g.gruppo from gruppi g
     where coalesce(cardinality(p_confronta), 0) = 0 and g.gruppo <> 'Non indicato'
     order by g.incasso desc limit 3)
  )
  select jsonb_build_object(
    'per', p_per, 'categoria', p_categoria, 'passo', v_passo,
    'totale', (select coalesce(sum(importo), 0) from ora),
    'totale_prima', (select coalesce(sum(importo), 0) from prima),
    'righe', (select count(*) from ora),
    'righe_senza_gruppo', (select count(*) from ora where gruppo = 'Non indicato'),
    'gruppi', (select coalesce(jsonb_agg(jsonb_build_object(
        'gruppo', g.gruppo, 'incasso', g.incasso, 'pezzi', g.pezzi, 'scontrini', g.scontrini,
        'incasso_soci', g.incasso_soci, 'incasso_prima', coalesce(gp.incasso, 0)
      ) order by g.incasso desc), '[]'::jsonb)
      from gruppi g left join gruppi_prima gp on gp.gruppo = g.gruppo),
    'categorie', (select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from (
        select distinct x.categoria as c from interno.righe_vendute(v_pdal, p_al) x where x.categoria is not null
      ) t),
    'serie', (select coalesce(jsonb_agg(jsonb_build_object(
        'gruppo', s.gruppo,
        'punti', (select jsonb_agg(jsonb_build_object(
                    'passo', ps.passo,
                    'incasso', coalesce((select sum(o.importo) from ora o
                                         where o.gruppo = s.gruppo
                                           and date_trunc(v_passo, o.giorno)::date = ps.passo), 0)
                  ) order by ps.passo) from passi ps)
      )), '[]'::jsonb) from scelti s),
    'storico_dal', (select min(v.data_vendita) from public.vendite_righe r join public.vendite v on v.numero_norm = r.numero_documento)
  ) into v_esito;

  return v_esito;
end;
$$;

revoke execute on function public.admin_vendite_gruppi(date, date, text, text, text[]) from public, anon;
grant execute on function public.admin_vendite_gruppi(date, date, text, text, text[]) to authenticated;

-- Le righe dei soci ancora presenti (ultimi 30 giorni) entrano subito nello storico.
insert into public.vendite_righe (chiave, numero_documento, codice, descrizione, quantita, importo, ricevuto_il)
select chiave, numero_documento, codice, descrizione, quantita, importo, ricevuto_il
from public.scontrini_righe
on conflict (chiave) do nothing;
