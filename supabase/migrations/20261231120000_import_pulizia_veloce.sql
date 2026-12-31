-- Import clienti e vendite in statement timeout (31/12).
--
-- A ogni invio, anche di una riga sola, gestionale_ricevi_soci e
-- gestionale_ricevi_vendite cancellavano le righe di import riuscite più
-- vecchie di 30 giorni con una join su TUTTI gli invii più vecchi: il database
-- leggeva per intero import_righe (centinaia di migliaia di righe con i dati
-- dei file). A memoria fredda (dopo qualche minuto senza invii) andava oltre
-- il tempo concesso; due minuti dopo, a memoria calda, passava. Le righe degli
-- scontrini (che non puliscono) non andavano mai in errore.
--
-- Ora ogni invio si pulisce una volta sola: import_batch.righe_pulite_il segna
-- quelli già fatti, e a ogni giro si guardano solo gli invii appena usciti dai
-- 30 giorni, una cancellazione per invio sull'indice (batch_id, numero_riga).
-- In fondo la pulizia una tantum di quello che è rimasto indietro.
-- Rieseguibile.

alter table public.import_batch add column if not exists righe_pulite_il timestamptz;

create index if not exists import_batch_da_pulire on public.import_batch (creato_il)
  where righe_pulite_il is null and chiave_id is not null;
create index if not exists import_batch_tipo_creato_il on public.import_batch (tipo, creato_il desc);

create or replace function interno.pulisci_import_righe(p_giorni int)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch uuid;
  v_tolte int := 0;
  v_n     int;
begin
  -- Al massimo 50 invii per giro: dopo una lunga pausa il resto va ai giri dopo.
  for v_batch in
    select b.id from public.import_batch b
    where b.righe_pulite_il is null and b.chiave_id is not null
      and b.creato_il < now() - make_interval(days => p_giorni)
    order by b.creato_il
    limit 50
  loop
    delete from public.import_righe r
    where r.batch_id = v_batch and r.stato in ('importata', 'aggiornata', 'saltata');
    get diagnostics v_n = row_count;
    v_tolte := v_tolte + v_n;
    update public.import_batch set righe_pulite_il = now() where id = v_batch;
  end loop;
  return v_tolte;
end;
$$;

revoke execute on function interno.pulisci_import_righe(int) from public;

create or replace function public.gestionale_ricevi_soci(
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
  v_mappa     jsonb := coalesce((select valore from public.impostazioni where chiave = 'gestionale_mappatura_soci'), '{}');
  v_giorni    int := coalesce((select (valore #>> '{}')::int from public.impostazioni where chiave = 'gestionale_giorni_righe'), 30);
  v_batch_id  uuid;
  v_esito     jsonb;
begin
  if jsonb_typeof(p_righe) is distinct from 'array' then
    raise exception 'Le righe devono essere un elenco.';
  end if;

  -- Stesso file dell'ultimo invio elaborato: niente da fare.
  if p_impronta_file is not null and p_impronta_file = (
    select impronta_file from public.import_batch
    where chiave_id is not null and tipo = 'soci' and stato = 'elaborato'
    order by creato_il desc limit 1
  ) then
    return jsonb_build_object('esito', 'invariato');
  end if;

  insert into public.import_batch (tipo, nome_file, mappatura_colonne, righe_totali, note, chiave_id, impronta_file)
  values ('soci', coalesce(nullif(btrim(p_nome_file), ''), 'clienti.csv'), v_mappa,
          jsonb_array_length(p_righe), 'Invio automatico dal server dei negozi', v_chiave_id, p_impronta_file)
  returning id into v_batch_id;

  insert into public.import_righe (batch_id, numero_riga, dati)
  select v_batch_id, n::int, r
  from jsonb_array_elements(p_righe) with ordinality as e(r, n);

  -- Finché la mappatura non è impostata il file resta "caricato": un admin
  -- guarda le intestazioni in import_righe, imposta gestionale_mappatura_soci,
  -- aggiorna mappatura_colonne del batch e lancia importa_soci().
  if v_mappa ->> 'numero_tessera' is null then
    return jsonb_build_object('esito', 'da_mappare', 'batch_id', v_batch_id, 'righe', jsonb_array_length(p_righe));
  end if;

  -- Clienti senza tessera: non sono soci del club, si saltano.
  update public.import_righe
  set stato = 'saltata', avviso = 'Cliente senza tessera in ReadyPro.'
  where batch_id = v_batch_id
    and interno.import_testo(dati, v_mappa, 'numero_tessera') is null;

  perform set_config('psc.import_gestionale', 'on', true);
  v_esito := public.importa_soci(v_batch_id);
  perform set_config('psc.import_gestionale', '', true);

  perform interno.pulisci_import_righe(v_giorni);

  return jsonb_build_object('esito', 'elaborato', 'batch_id', v_batch_id) || v_esito;
end;
$$;

create or replace function public.gestionale_ricevi_vendite(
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
  v_mappa     jsonb := coalesce((select valore from public.impostazioni where chiave = 'gestionale_mappatura_vendite'), '{}');
  v_giorni    int := coalesce((select (valore #>> '{}')::int from public.impostazioni where chiave = 'gestionale_giorni_righe'), 30);
  v_batch_id  uuid;
  v_esito     jsonb;
begin
  if jsonb_typeof(p_righe) is distinct from 'array' then
    raise exception 'Le righe devono essere un elenco.';
  end if;

  if p_impronta_file is not null and p_impronta_file = (
    select impronta_file from public.import_batch
    where chiave_id is not null and tipo = 'movimenti_punti' and stato = 'elaborato'
    order by creato_il desc limit 1
  ) then
    return jsonb_build_object('esito', 'invariato');
  end if;

  insert into public.import_batch (tipo, nome_file, mappatura_colonne, righe_totali, note, chiave_id, impronta_file)
  values ('movimenti_punti', coalesce(nullif(btrim(p_nome_file), ''), 'vendite.csv'), v_mappa,
          jsonb_array_length(p_righe), 'Invio automatico dal server dei negozi', v_chiave_id, p_impronta_file)
  returning id into v_batch_id;

  insert into public.import_righe (batch_id, numero_riga, dati)
  select v_batch_id, n::int, r
  from jsonb_array_elements(p_righe) with ordinality as e(r, n);

  if v_mappa ->> 'numero_tessera' is null or not (v_mappa ? 'importo' or v_mappa ? 'punti') then
    return jsonb_build_object('esito', 'da_mappare', 'batch_id', v_batch_id, 'righe', jsonb_array_length(p_righe));
  end if;

  perform set_config('psc.import_gestionale', 'on', true);
  v_esito := public.importa_movimenti_punti(v_batch_id);
  perform set_config('psc.import_gestionale', '', true);

  perform interno.pulisci_import_righe(v_giorni);

  return jsonb_build_object('esito', 'elaborato', 'batch_id', v_batch_id) || v_esito;
end;
$$;

-- Pulizia completa una tantum di quello che è rimasto indietro.
delete from public.import_righe r
using public.import_batch b
where r.batch_id = b.id
  and b.chiave_id is not null
  and b.righe_pulite_il is null
  and b.creato_il < now() - make_interval(days => coalesce(
        (select (valore #>> '{}')::int from public.impostazioni where chiave = 'gestionale_giorni_righe'), 30))
  and r.stato in ('importata', 'aggiornata', 'saltata');

update public.import_batch set righe_pulite_il = now()
where righe_pulite_il is null and chiave_id is not null
  and creato_il < now() - make_interval(days => coalesce(
        (select (valore #>> '{}')::int from public.impostazioni where chiave = 'gestionale_giorni_righe'), 30));

analyze public.import_batch;
analyze public.import_righe;
