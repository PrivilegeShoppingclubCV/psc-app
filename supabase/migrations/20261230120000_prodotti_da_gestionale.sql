-- Prodotti in automatico dal gestionale (2026-12-30).
-- ReadyPro esporta prodotti.csv tre volte al giorno (8, 14, 20); lo script del
-- server lo manda intero a /api/gestionale/prodotti, a blocchi, come fa con
-- clienti e vendite. L'app legge le colonne con lo stesso lettore dell'import
-- a mano (Admin → Prodotti → Importa) e chiama queste due funzioni con la chiave
-- del gestionale:
--   gestionale_ricevi_prodotti  salva un blocco di prodotti (per EAN)
--   gestionale_chiudi_prodotti  a file finito, mette a 0 i pezzi dei prodotti
--                               che nel file non c'erano (esauriti o tolti)
-- Differenza dall'import a mano: si aggiornano solo le colonne che il file ha.
-- Se il filtro di ReadyPro non esporta, per esempio, DATA NEWSLETTER, la data
-- già salvata resta e non viene cancellata.
-- Si può eseguire anche più volte.

-- Lo stato del file prodotti compare in Admin → Gestionale → Ultimo giro dello script.
alter table public.gestionale_file_stato drop constraint if exists gestionale_file_stato_file_check;
alter table public.gestionale_file_stato add constraint gestionale_file_stato_file_check
  check (file in ('clienti', 'vendite', 'righe', 'prodotti'));

create or replace function public.gestionale_segnala_file(
  p_chiave text, p_file text, p_esito text, p_messaggio text, p_file_modificato_il timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ok boolean := p_esito in ('inviato', 'invariato');
begin
  perform interno.gestionale_verifica_chiave(p_chiave);
  if p_file not in ('clienti', 'vendite', 'righe', 'prodotti') then
    raise exception 'File sconosciuto: %', p_file;
  end if;

  insert into public.gestionale_file_stato as s
    (file, esito, messaggio, file_modificato_il, controllato_il, ultimo_ok_il, problema_dal)
  values
    (p_file, left(p_esito, 30), left(p_messaggio, 500), p_file_modificato_il, now(),
     case when v_ok then now() end, case when v_ok then null else now() end)
  on conflict (file) do update set
    esito              = excluded.esito,
    messaggio          = excluded.messaggio,
    file_modificato_il = excluded.file_modificato_il,
    controllato_il     = now(),
    ultimo_ok_il       = case when v_ok then now() else s.ultimo_ok_il end,
    problema_dal       = case when v_ok then null else coalesce(s.problema_dal, now()) end;
end;
$$;

-- p_invio: lo stesso per tutti i blocchi di un file (lo sceglie lo script).
-- p_campi: le colonne che il file porta (ean e descrizione ci sono sempre).
create or replace function public.gestionale_ricevi_prodotti(
  p_chiave text, p_invio uuid, p_campi text[], p_righe jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_righe integer;
  c       text[] := coalesce(p_campi, '{}');
begin
  perform interno.gestionale_verifica_chiave(p_chiave);
  if p_invio is null then
    raise exception 'Manca l''identificativo dell''invio.';
  end if;
  if jsonb_typeof(p_righe) is distinct from 'array' then
    raise exception 'Le righe devono essere un elenco.';
  end if;

  insert into public.prodotti as p (
    ean, sku, marca, descrizione, colore, taglia, disponibilita, prezzo_listino, prezzo_soci, iva,
    scadenza, scadenza_2, note_scadenza, tipo_6, tipo_7, categoria, arrivato_il,
    prezzo_promo, data_newsletter, ultimo_import, importato_il
  )
  select distinct on (btrim(r.ean))
    btrim(r.ean), nullif(btrim(r.sku), ''), nullif(btrim(r.marca), ''), btrim(r.descrizione),
    nullif(btrim(r.colore), ''), nullif(btrim(r.taglia), ''), coalesce(r.disponibilita, 0),
    r.prezzo_listino, r.prezzo_soci, r.iva, r.scadenza, r.scadenza_2, nullif(btrim(r.note_scadenza), ''),
    nullif(btrim(r.tipo_6), ''), nullif(btrim(r.tipo_7), ''), nullif(btrim(r.categoria), ''), r.arrivato_il,
    case when r.prezzo_promo > 0 then round(r.prezzo_promo, 2) end, r.data_newsletter, p_invio, now()
  from jsonb_to_recordset(p_righe) as r (
    ean text, sku text, marca text, descrizione text, colore text, taglia text, disponibilita integer,
    prezzo_listino numeric, prezzo_soci numeric, iva numeric, scadenza date, scadenza_2 date,
    note_scadenza text, tipo_6 text, tipo_7 text, categoria text, arrivato_il date,
    prezzo_promo numeric, data_newsletter date
  )
  where coalesce(btrim(r.ean), '') <> '' and coalesce(btrim(r.descrizione), '') <> ''
  on conflict (ean) do update set
    sku             = case when 'sku'             = any(c) then excluded.sku             else p.sku end,
    marca           = case when 'marca'           = any(c) then excluded.marca           else p.marca end,
    descrizione     = excluded.descrizione,
    colore          = case when 'colore'          = any(c) then excluded.colore          else p.colore end,
    taglia          = case when 'taglia'          = any(c) then excluded.taglia          else p.taglia end,
    disponibilita   = case when 'disponibilita'   = any(c) then excluded.disponibilita   else p.disponibilita end,
    prezzo_listino  = case when 'prezzo_listino'  = any(c) then excluded.prezzo_listino  else p.prezzo_listino end,
    prezzo_soci     = case when 'prezzo_soci'     = any(c) then excluded.prezzo_soci     else p.prezzo_soci end,
    iva             = case when 'iva'             = any(c) then excluded.iva             else p.iva end,
    scadenza        = case when 'scadenza'        = any(c) then excluded.scadenza        else p.scadenza end,
    scadenza_2      = case when 'scadenza_2'      = any(c) then excluded.scadenza_2      else p.scadenza_2 end,
    note_scadenza   = case when 'note_scadenza'   = any(c) then excluded.note_scadenza   else p.note_scadenza end,
    tipo_6          = case when 'tipo_6'          = any(c) then excluded.tipo_6          else p.tipo_6 end,
    tipo_7          = case when 'tipo_7'          = any(c) then excluded.tipo_7          else p.tipo_7 end,
    categoria       = case when 'categoria'       = any(c) then excluded.categoria       else p.categoria end,
    -- Come nell'import a mano: senza data resta quella che c'era.
    arrivato_il     = coalesce(excluded.arrivato_il, p.arrivato_il),
    prezzo_promo    = case when 'prezzo_promo'    = any(c) then excluded.prezzo_promo    else p.prezzo_promo end,
    data_newsletter = case when 'data_newsletter' = any(c) then excluded.data_newsletter else p.data_newsletter end,
    ultimo_import   = excluded.ultimo_import,
    importato_il    = excluded.importato_il;
  get diagnostics v_righe = row_count;
  return v_righe;
end;
$$;

-- A file finito: i prodotti che non c'erano passano a 0 pezzi (spariscono dalle
-- offerte, foto e schede restano). Protezione contro un export fermato a metà:
-- se l'invio ha meno dell'80% dei prodotti oggi disponibili non si azzera nulla.
create or replace function public.gestionale_chiudi_prodotti(p_chiave text, p_invio uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ricevuti    integer;
  v_disponibili integer;
  v_righe       integer;
begin
  perform interno.gestionale_verifica_chiave(p_chiave);
  select count(*) into v_ricevuti from public.prodotti where ultimo_import = p_invio;
  if v_ricevuti = 0 then
    raise exception 'Nessun prodotto ricevuto con questo invio: non azzero il magazzino.';
  end if;
  select count(*) into v_disponibili from public.prodotti where disponibilita > 0;
  if v_ricevuti < v_disponibili * 0.8 then
    raise exception 'Il file ha % prodotti ma nell''app ne risultano % disponibili: export forse incompleto, non azzero nulla.',
      v_ricevuti, v_disponibili;
  end if;
  update public.prodotti set disponibilita = 0
  where ultimo_import is distinct from p_invio and disponibilita <> 0;
  get diagnostics v_righe = row_count;
  return v_righe;
end;
$$;

revoke all on function public.gestionale_segnala_file(text, text, text, text, timestamptz) from public;
grant execute on function public.gestionale_segnala_file(text, text, text, text, timestamptz) to anon, authenticated;
revoke all on function public.gestionale_ricevi_prodotti(text, uuid, text[], jsonb) from public;
grant execute on function public.gestionale_ricevi_prodotti(text, uuid, text[], jsonb) to anon, authenticated;
revoke all on function public.gestionale_chiudi_prodotti(text, uuid) from public;
grant execute on function public.gestionale_chiudi_prodotti(text, uuid) to anon, authenticated;
