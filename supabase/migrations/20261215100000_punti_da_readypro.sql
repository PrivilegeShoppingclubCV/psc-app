-- Punti da ReadyPro (decisione del 2 dicembre 2026).
--
-- I punti li calcola ReadyPro con la campagna fidelity FID001. Il filtro di
-- export "PSC clienti" ha una colonna con il saldo di ogni cliente (campo
-- script Rdy.FidelityCampaign("FID001").TotalPointsAnag(Anag.Id)), che arriva
-- ogni ora con l'invio automatico dei clienti.
--
-- 1. La chiave di mappatura "punti" dei clienti non crea più un "saldo
--    iniziale": il numero di ReadyPro si salva sul socio (punti_readypro) e
--    sostituisce ogni volta il precedente.
-- 2. Interruttore punti_da_readypro (spento finché non lo accende l'admin):
--    - spento: il socio vede il saldo calcolato dall'app come oggi; il saldo
--      ReadyPro si salva lo stesso, per confrontarlo;
--    - acceso: il socio vede il saldo ReadyPro, le vendite non danno più punti
--      in app (scontrini e statistiche restano), i premi si ritirano in cassa.
-- Il registro movimenti_punti non si tocca: resta lo storico dell'app.

alter table public.soci
  add column punti_readypro    integer,
  add column punti_readypro_il timestamptz;

comment on column public.soci.punti_readypro is 'Saldo punti della campagna fidelity di ReadyPro, dall''export clienti (colonna mappata come "punti").';
comment on column public.soci.punti_readypro_il is 'Quando è cambiato l''ultima volta punti_readypro.';

insert into public.impostazioni (chiave, valore, descrizione) values
  ('punti_da_readypro', 'false',
   'true = il saldo mostrato ai soci è quello di ReadyPro; le vendite non danno più punti in app e i premi si ritirano in cassa.')
on conflict (chiave) do nothing;

create or replace function public.punti_da_readypro()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (valore #>> '{}')::boolean from public.impostazioni where chiave = 'punti_da_readypro'), false);
$$;

revoke execute on function public.punti_da_readypro() from public;
grant execute on function public.punti_da_readypro() to anon, authenticated;

-- Saldo: una riga per socio. saldo = quello da mostrare; saldo_app e
-- saldo_readypro servono al pannello per il confronto.
create or replace view public.saldi_punti
with (security_invoker = true)
as
select
  s.id as socio_id,
  (case when public.punti_da_readypro() then coalesce(s.punti_readypro, 0)
        else coalesce(m.saldo, 0) end)::integer as saldo,
  m.ultimo_movimento,
  coalesce(m.saldo, 0)::integer as saldo_app,
  s.punti_readypro as saldo_readypro,
  s.punti_readypro_il as saldo_readypro_il
from public.soci s
left join (
  select socio_id, sum(punti) as saldo, max(data_movimento) as ultimo_movimento
  from public.movimenti_punti
  group by socio_id
) m on m.socio_id = s.id;

grant select on public.saldi_punti to authenticated;

-- ---------------------------------------------------------------------------
-- Import clienti: come 20261124090000, il saldo ReadyPro al posto del saldo iniziale
-- ---------------------------------------------------------------------------

create or replace function public.importa_soci(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch       public.import_batch := interno.apri_batch(p_batch_id, 'soci');
  v_mappa       jsonb := v_batch.mappatura_colonne;
  v_versione    text := (select valore #>> '{}' from public.impostazioni where chiave = 'versione_consensi_import');
  r             public.import_righe;
  v_tessera     text;
  v_altra       text;
  v_livello     text;
  v_negozio     text;
  v_negozio_id  uuid;
  v_iscritto_il date;
  v_punti       integer;
  v_consenso    boolean;
  v_tipo        text;
  v_socio_id    uuid;
  v_nuovo       boolean;
  v_avvisi      text[];
  v_avviso      text;
  v_app         boolean;
  v_nome        text;
  v_cognome     text;
begin
  for r in
    select * from public.import_righe
    where batch_id = p_batch_id and stato = 'in_attesa'
    order by numero_riga
  loop
    begin
      v_avvisi := '{}';
      v_tessera := interno.pulisci_codice(interno.import_tessera(r.dati, v_mappa));
      v_altra := interno.pulisci_codice(interno.import_testo(r.dati, v_mappa, 'altra_tessera'));
      if v_altra = v_tessera then
        v_altra := null;
      end if;

      v_livello := lower(interno.import_testo(r.dati, v_mappa, 'livello'));
      if v_livello is not null and not exists (select 1 from public.livelli where codice = v_livello) then
        v_avvisi := v_avvisi || format('Livello "%s" sconosciuto: ignorato.', v_livello);
        v_livello := null;
      end if;

      v_negozio := interno.import_testo(r.dati, v_mappa, 'negozio');
      v_negozio_id := (select id from public.negozi where codice_gestionale = v_negozio);
      if v_negozio is not null and v_negozio_id is null then
        v_avvisi := v_avvisi || format('Negozio "%s" non trovato: ignorato.', v_negozio);
      end if;

      v_iscritto_il := interno.import_data(interno.import_testo(r.dati, v_mappa, 'iscritto_il'));

      v_socio_id := coalesce(interno.socio_da_tessera(v_tessera), interno.socio_da_tessera(v_altra));
      v_nuovo := v_socio_id is null;

      -- Tessera mai vista: se la persona si era già iscritta dall'app (stessa email
      -- o stesso cellulare, nessuna tessera fisica), la tessera va sulla sua scheda
      -- invece di crearne una seconda. La digitale viene sostituita dalla fisica.
      if v_nuovo then
        v_socio_id := interno.socio_da_contatti(
          interno.import_testo(r.dati, v_mappa, 'email'),
          interno.import_testo(r.dati, v_mappa, 'telefono'));
        if v_socio_id is not null then
          v_nuovo := false;
          v_avvisi := v_avvisi || format('Tessera %s collegata alla scheda già iscritta dall''app (stessa email o cellulare).', v_tessera);
        end if;
      end if;

      -- Nome e cognome: ReadyPro a volte li separa nel punto sbagliato
      -- ("Mammoli D" + "aniele"): si rimettono a posto prima di salvarli.
      select x.cognome, x.nome into v_cognome, v_nome
      from interno.ripara_nome_cognome(
        interno.import_testo(r.dati, v_mappa, 'cognome'),
        interno.import_testo(r.dati, v_mappa, 'nome')) x;

      -- Il gestionale è la fonte dei dati anagrafici: un valore presente nel file
      -- sovrascrive quello salvato, una cella vuota non cancella nulla.
      if v_nuovo then
        insert into public.soci (
          nome, cognome, email, telefono, data_nascita, indirizzo, cap, citta,
          livello, negozio_preferito_id, iscritto_il, origine, dati_gestionale, ultimo_import_id
        ) values (
          v_nome,
          v_cognome,
          lower(interno.import_testo(r.dati, v_mappa, 'email')),
          interno.import_testo(r.dati, v_mappa, 'telefono'),
          interno.import_data(interno.import_testo(r.dati, v_mappa, 'data_nascita')),
          interno.import_testo(r.dati, v_mappa, 'indirizzo'),
          interno.import_testo(r.dati, v_mappa, 'cap'),
          interno.import_testo(r.dati, v_mappa, 'citta'),
          coalesce(v_livello, 'classic'),
          v_negozio_id,
          coalesce(v_iscritto_il, current_date),
          'import',
          r.dati - array(select value from jsonb_each_text(v_mappa)),
          p_batch_id
        )
        returning id into v_socio_id;
      else
        v_app := interno.profilo_recente(v_socio_id, v_batch.creato_il);
        if v_app then
          v_avvisi := v_avvisi || 'Dati modificati di recente in app: tenuti quelli dell''app.'::text;
        end if;
        -- Stesse lettere di nome e cognome già salvati, solo divise in un altro
        -- punto: è la stessa persona, si tiene la divisione dell'app (rimessa a
        -- posto se era rovinata). Un nome davvero cambiato in ReadyPro arriva.
        if v_app or interno.stesse_lettere(v_cognome, v_nome,
             (select cognome from public.soci where id = v_socio_id),
             (select nome from public.soci where id = v_socio_id)) then
          select x.cognome, x.nome into v_cognome, v_nome
          from public.soci s, interno.ripara_nome_cognome(s.cognome, s.nome) x
          where s.id = v_socio_id;
        end if;
        update public.soci s set
          nome                 = coalesce(v_nome, s.nome),
          cognome              = coalesce(v_cognome, s.cognome),
          -- Email corretta dall'admin: il file con ancora quella sbagliata non la riporta.
          email                = case
                                   when lower(btrim(interno.import_testo(r.dati, v_mappa, 'email'))) = s.email_sbagliata then s.email
                                   else coalesce(lower(interno.import_testo(r.dati, v_mappa, 'email')), s.email)
                                 end,
          email_sbagliata      = case
                                   when lower(btrim(interno.import_testo(r.dati, v_mappa, 'email'))) is distinct from s.email_sbagliata
                                    and interno.import_testo(r.dati, v_mappa, 'email') is not null then null
                                   else s.email_sbagliata
                                 end,
          telefono             = case when v_app then s.telefono else coalesce(interno.import_testo(r.dati, v_mappa, 'telefono'), s.telefono) end,
          data_nascita         = case when v_app then s.data_nascita else coalesce(interno.import_data(interno.import_testo(r.dati, v_mappa, 'data_nascita')), s.data_nascita) end,
          indirizzo            = case when v_app then s.indirizzo else coalesce(interno.import_testo(r.dati, v_mappa, 'indirizzo'), s.indirizzo) end,
          cap                  = case when v_app then s.cap else coalesce(interno.import_testo(r.dati, v_mappa, 'cap'), s.cap) end,
          citta                = case when v_app then s.citta else coalesce(interno.import_testo(r.dati, v_mappa, 'citta'), s.citta) end,
          livello              = coalesce(v_livello, s.livello),
          negozio_preferito_id = coalesce(v_negozio_id, s.negozio_preferito_id),
          iscritto_il          = coalesce(v_iscritto_il, s.iscritto_il),
          dati_gestionale      = s.dati_gestionale || (r.dati - array(select value from jsonb_each_text(v_mappa))),
          ultimo_import_id     = p_batch_id
        where s.id = v_socio_id;
      end if;

      v_avviso := interno.import_aggancia_tessera(v_socio_id, v_tessera, p_batch_id);
      if v_avviso is not null then
        v_avvisi := v_avvisi || v_avviso;
      end if;

      -- Saldo punti di ReadyPro (campagna fidelity): sostituisce sempre il
      -- precedente, non si somma. Una cella vuota lascia il saldo com'era.
      if v_mappa ? 'punti' then
        v_punti := round(interno.import_numero(interno.import_testo(r.dati, v_mappa, 'punti')));
        if v_punti is not null then
          update public.soci set punti_readypro = v_punti, punti_readypro_il = now()
          where id = v_socio_id and punti_readypro is distinct from v_punti;
        end if;
      end if;

      -- Consensi: si importano solo se il socio non ne ha ancora per quel tipo.
      -- Una scelta fatta poi in app non viene mai sovrascritta dal gestionale.
      foreach v_tipo in array array['privacy', 'marketing', 'profilazione'] loop
        v_consenso := interno.import_booleano(interno.import_testo(r.dati, v_mappa, 'consenso_' || v_tipo));
        if v_consenso is not null
           and not exists (select 1 from public.consensi where socio_id = v_socio_id and tipo = v_tipo) then
          insert into public.consensi (socio_id, tipo, concesso, versione_testo, canale, registrato_da)
          values (v_socio_id, v_tipo, v_consenso, v_versione, 'import', auth.uid());
        end if;
      end loop;

      update public.import_righe set
        stato = case when v_nuovo then 'importata' else 'aggiornata' end,
        socio_id = v_socio_id,
        errore = null,
        avviso = nullif(array_to_string(v_avvisi, ' '), '')
      where id = r.id;
    exception when others then
      update public.import_righe set stato = 'errore', errore = sqlerrm where id = r.id;
    end;
  end loop;

  return interno.chiudi_batch(p_batch_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Import vendite: come 20261123090000, senza punti quando li gestisce ReadyPro
-- ---------------------------------------------------------------------------

create or replace function public.importa_movimenti_punti(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch       public.import_batch := interno.apri_batch(p_batch_id, 'movimenti_punti');
  v_mappa       jsonb := v_batch.mappatura_colonne;
  v_euro_punto  numeric := public.euro_per_punto();
  v_dal         date := (select nullif(valore #>> '{}', '')::date from public.impostazioni where chiave = 'punti_dal');
  v_quando      timestamptz;
  r             public.import_righe;
  v_tessera     text;
  v_socio_id    uuid;
  v_importo     numeric;
  v_punti       integer;
  v_tipo        text;
  v_negozio     text;
  v_negozio_id  uuid;
  v_riferimento text;
  v_avviso      text;
  v_id          uuid;
begin
  -- Punti gestiti da ReadyPro: le vendite non danno più punti in app. Le righe
  -- si chiudono come saltate (col socio) così scontrini e statistiche restano.
  if public.punti_da_readypro() then
    update public.import_righe set
      stato = 'saltata',
      socio_id = interno.socio_da_tessera(interno.import_testo(dati, v_mappa, 'numero_tessera')),
      errore = null,
      avviso = 'Punti gestiti da ReadyPro.'
    where batch_id = p_batch_id and stato = 'in_attesa';
    return interno.chiudi_batch(p_batch_id);
  end if;

  for r in
    select * from public.import_righe
    where batch_id = p_batch_id and stato = 'in_attesa'
    order by numero_riga
  loop
    begin
      v_avviso := null;

      if v_mappa ? 'importo' and interno.import_testo(r.dati, v_mappa, 'numero_tessera') is null then
        update public.import_righe set stato = 'saltata', avviso = 'Vendita senza tessera.' where id = r.id;
        continue;
      end if;

      v_tessera := interno.import_tessera(r.dati, v_mappa);
      v_socio_id := interno.socio_da_tessera(v_tessera);
      if v_socio_id is null then
        raise exception 'Tessera % non trovata: importa prima i soci.', v_tessera;
      end if;

      v_quando := interno.import_istante(interno.import_testo(r.dati, v_mappa, 'data'), interno.import_testo(r.dati, v_mappa, 'ora'));
      if v_dal is not null and v_quando is not null and (v_quando at time zone 'Europe/Rome')::date < v_dal then
        update public.import_righe set stato = 'saltata', socio_id = v_socio_id,
          avviso = format('Vendita del %s, prima dell''avvio dei punti (%s).',
                          to_char(v_quando at time zone 'Europe/Rome', 'DD/MM/YYYY'), to_char(v_dal, 'DD/MM/YYYY'))
        where id = r.id;
        continue;
      end if;

      v_importo := interno.import_numero(interno.import_testo(r.dati, v_mappa, 'importo'));
      if v_mappa ? 'punti' then
        v_punti := round(interno.import_numero(interno.import_testo(r.dati, v_mappa, 'punti')));
      else
        -- 1 punto ogni euro_per_punto euro, per difetto anche sui resi: con 5,
        -- 24,90 € danno 4 punti e un reso di -24,90 € ne toglie 4.
        v_punti := (sign(v_importo) * floor(abs(v_importo) / v_euro_punto))::integer;
        if coalesce(v_punti, 0) = 0 then
          update public.import_righe set stato = 'saltata', socio_id = v_socio_id,
            avviso = 'Importo sotto il primo punto.' where id = r.id;
          continue;
        end if;
      end if;
      if coalesce(v_punti, 0) = 0 then
        raise exception 'Punti mancanti o a zero.';
      end if;

      v_tipo := coalesce(lower(interno.import_testo(r.dati, v_mappa, 'tipo')),
                         case when v_punti < 0 then 'storno' else 'acquisto' end);
      if v_tipo not in ('acquisto', 'bonus', 'rettifica', 'storno', 'riscatto', 'scadenza') then
        raise exception 'Tipo di movimento "%" non previsto.', v_tipo;
      end if;

      v_negozio := interno.import_testo(r.dati, v_mappa, 'negozio');
      v_negozio_id := (select id from public.negozi where codice_gestionale = v_negozio);
      if v_negozio is not null and v_negozio_id is null then
        v_avviso := format('Negozio "%s" non trovato.', v_negozio);
      end if;

      v_riferimento := interno.import_testo(r.dati, v_mappa, 'riferimento');
      if v_riferimento is null then
        v_avviso := concat_ws(' ', v_avviso, 'Senza riferimento: reimportando il file questo movimento verrebbe duplicato.');
      end if;

      insert into public.movimenti_punti (
        socio_id, punti, tipo, descrizione, negozio_id, importo_spesa,
        fonte, riferimento_esterno, import_batch_id, data_movimento, creato_da
      ) values (
        v_socio_id, v_punti, v_tipo,
        interno.import_testo(r.dati, v_mappa, 'descrizione'),
        v_negozio_id,
        v_importo,
        'gestionale', v_riferimento, p_batch_id,
        coalesce(v_quando, now()),
        auth.uid()
      )
      on conflict (fonte, riferimento_esterno) do nothing
      returning id into v_id;

      update public.import_righe set
        stato = case when v_id is null then 'saltata' else 'importata' end,
        socio_id = v_socio_id,
        errore = null,
        avviso = case when v_id is null then 'Movimento già importato.' else v_avviso end
      where id = r.id;
    exception when others then
      update public.import_righe set stato = 'errore', errore = sqlerrm where id = r.id;
    end;
  end loop;

  return interno.chiudi_batch(p_batch_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Riscatto in app: come 20261123160000, chiuso quando i punti sono in ReadyPro
-- ---------------------------------------------------------------------------

create or replace function public.riscatta_premio(p_premio_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_socio   uuid := public.socio_corrente_id();
  v_premio  public.premi;
  v_giorni  int := coalesce((select (valore #>> '{}')::int from public.impostazioni where chiave = 'buoni_giorni_validita'), 30);
  v_mov     uuid;
  v_buono   public.buoni;
begin
  if v_socio is null then
    raise exception 'Collega prima la tessera.' using errcode = 'insufficient_privilege';
  end if;
  if public.punti_da_readypro() then
    raise exception 'I premi si ritirano in cassa: il commesso scala i punti dalla tua tessera.';
  end if;
  if not interno.punti_attivi(v_socio) then
    raise exception 'I premi si sbloccano quando un genitore approva la raccolta punti.';
  end if;
  select * into v_premio from public.premi where id = p_premio_id and attivo;
  if not found then
    raise exception 'Questo premio non è più disponibile.';
  end if;

  -- Il trigger sui movimenti blocca il riscatto se i punti non bastano.
  insert into public.movimenti_punti (socio_id, punti, tipo, descrizione, premio_id, fonte, creato_da)
  values (v_socio, -v_premio.soglia_punti, 'riscatto', v_premio.nome, v_premio.id, 'app', auth.uid())
  returning id into v_mov;

  insert into public.buoni (codice, socio_id, premio_id, nome_premio, valore_euro, punti, scade_il, movimento_id)
  values (interno.nuovo_codice_buono(), v_socio, v_premio.id, v_premio.nome, v_premio.valore_euro,
          v_premio.soglia_punti, now() + make_interval(days => v_giorni), v_mov)
  returning * into v_buono;

  return jsonb_build_object('id', v_buono.id, 'codice', v_buono.codice);
end;
$$;

-- ---------------------------------------------------------------------------
-- Pannello Soci e scheda del personale: lo stesso saldo che vede il socio
-- ---------------------------------------------------------------------------

create or replace view public.soci_con_tessere
with (security_invoker = true)
as
select
  s.id, s.nome, s.cognome, s.email, s.telefono, s.livello, s.stato, s.origine, s.user_id, s.iscritto_il,
  t.fisica, t.digitale,
  concat_ws(' ', t.fisica, t.digitale) as codici,
  coalesce(t.in_attivazione, false) as in_attivazione,
  (case when public.punti_da_readypro() then coalesce(s.punti_readypro, 0)
        else coalesce((select sum(m.punti) from public.movimenti_punti m where m.socio_id = s.id), 0) end)::integer as saldo
from public.soci s
left join lateral (
  select
    max(codice) filter (where tipo = 'fisica') as fisica,
    max(codice) filter (where tipo = 'digitale') as digitale,
    bool_or(stato_cassa = 'in_attivazione') as in_attivazione
  from public.tessere where socio_id = s.id and stato = 'attiva'
) t on true;

create or replace function public.personale_scheda_socio(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  perform interno.richiedi_personale();
  select jsonb_build_object(
    'id', s.id, 'nome', s.nome, 'cognome', s.cognome, 'email', s.email, 'telefono', s.telefono,
    'data_nascita', s.data_nascita, 'indirizzo', s.indirizzo, 'cap', s.cap, 'citta', s.citta,
    'negozio_preferito_id', s.negozio_preferito_id, 'livello', s.livello, 'stato', s.stato,
    'origine', s.origine, 'iscritto_il', s.iscritto_il, 'ha_app', s.user_id is not null,
    'saldo', coalesce((select v.saldo from public.saldi_punti v where v.socio_id = s.id), 0),
    'tessere', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'codice', t.codice, 'tipo', t.tipo, 'stato', t.stato, 'stato_cassa', t.stato_cassa,
               'consegnata_il', t.consegnata_il, 'bloccata_il', t.bloccata_il, 'motivo_blocco', t.motivo_blocco)
             order by t.creato_il)
      from public.tessere t where t.socio_id = s.id), '[]'::jsonb),
    'movimenti', coalesce((
      select jsonb_agg(x.m order by x.data_movimento desc)
      from (
        select m.data_movimento, jsonb_build_object(
                 'id', m.id, 'data_movimento', m.data_movimento, 'tipo', m.tipo, 'descrizione', m.descrizione,
                 'punti', m.punti, 'fonte', m.fonte, 'negozio', n.nome) as m
        from public.movimenti_punti m
        left join public.negozi n on n.id = m.negozio_id
        where m.socio_id = s.id
        order by m.data_movimento desc
        limit 100
      ) x), '[]'::jsonb),
    -- Senza l'operatore che ha battuto lo scontrino: quello resta all'amministrazione.
    'scontrini', coalesce((
      select jsonb_agg(jsonb_build_object(
               'numero_documento', c.numero_documento, 'data_scontrino', c.data_scontrino,
               'totale', c.totale, 'punti', c.punti, 'negozio', coalesce(n.nome, c.cassa))
             order by c.data_scontrino desc)
      from public.scontrini c
      left join public.negozi n on n.id = c.negozio_id
      where c.socio_id = s.id), '[]'::jsonb),
    -- Schede da unire: iscritto dall'app con il cellulare di una scheda senza email.
    'da_unire', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'nome', a.nome, 'cognome', a.cognome, 'email', a.email,
                                          'da_unire_con', a.da_unire_con))
      from public.soci a
      where (a.id = s.da_unire_con or a.da_unire_con = s.id) and a.id <> s.id), '[]'::jsonb)
  ) into v
  from public.soci s
  where s.id = p_id;
  return v;
end;
$$;


-- ---------------------------------------------------------------------------
-- Confronto saldo app / saldo ReadyPro, per il pannello Gestionale
-- ---------------------------------------------------------------------------

create or replace function public.admin_riepilogo_punti_readypro()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform interno.richiedi_admin();
  return (
    select jsonb_build_object(
      'acceso',          public.punti_da_readypro(),
      'con_saldo',       count(*) filter (where v.saldo_readypro is not null),
      'ultimo_cambio',   max(v.saldo_readypro_il),
      'punti_readypro',  coalesce(sum(v.saldo_readypro), 0),
      'punti_app',       coalesce(sum(v.saldo_app), 0),
      'diversi',         count(*) filter (where v.saldo_app <> coalesce(v.saldo_readypro, 0))
    )
    from public.saldi_punti v
  );
end;
$$;

-- Una riga per ogni socio con saldo app diverso dal saldo ReadyPro.
-- differenza = punti da aggiungere (+) o togliere (-) in ReadyPro perché torni
-- uguale all'app. buoni_attivi = punti già scalati in app per buoni non ancora usati.
create or replace function public.admin_confronto_punti_readypro()
returns table (
  socio_id uuid, fisica text, digitale text, cognome text, nome text,
  saldo_app integer, saldo_readypro integer, differenza integer, buoni_attivi integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform interno.richiedi_admin();
  return query
    select v.socio_id, t.fisica, t.digitale, s.cognome, s.nome,
           v.saldo_app, v.saldo_readypro,
           v.saldo_app - coalesce(v.saldo_readypro, 0),
           coalesce((select sum(b.punti) from public.buoni b
                     where b.socio_id = v.socio_id and b.stato = 'attivo'), 0)::integer
    from public.saldi_punti v
    join public.soci s on s.id = v.socio_id
    left join public.soci_con_tessere t on t.id = v.socio_id
    where v.saldo_app <> coalesce(v.saldo_readypro, 0)
    order by abs(v.saldo_app - coalesce(v.saldo_readypro, 0)) desc, s.cognome, s.nome;
end;
$$;

revoke execute on function public.admin_riepilogo_punti_readypro() from public, anon;
revoke execute on function public.admin_confronto_punti_readypro() from public, anon;
grant execute on function public.admin_riepilogo_punti_readypro() to authenticated;
grant execute on function public.admin_confronto_punti_readypro() to authenticated;

-- Il socio non annulla più i buoni quando i punti sono in ReadyPro: i punti
-- tornerebbero nell'app, non in cassa. Un buono che scade senza essere usato
-- finisce nel confronto (saldo app più alto) e si restituisce in ReadyPro.
create or replace function public.annulla_buono(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.punti_da_readypro() and not public.is_admin() then
    raise exception 'Questo buono non si può più annullare.';
  end if;
  if not exists (
    select 1 from public.buoni
    where id = p_id and stato = 'attivo'
      and (socio_id = public.socio_corrente_id() or public.is_admin())
  ) then
    raise exception 'Questo buono non si può più annullare.';
  end if;
  perform interno.chiudi_buono(p_id, 'annullato');
end;
$$;

revoke execute on all functions in schema interno from public;
