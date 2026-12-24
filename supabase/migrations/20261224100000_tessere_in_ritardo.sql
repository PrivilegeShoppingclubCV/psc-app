-- Tessere che non passano a ReadyPro: errore importante nel pannello ed email agli admin.
-- Richiesta di Daniele (2026-12-24): lo script sincronizza ogni ora, quindi una
-- tessera nata in app (o consegnata dal pannello) che dopo un'ora ReadyPro non
-- conosce ancora vuol dire che qualcosa si è fermato.
--
-- 1. Impostazione tessere_minuti_avviso (70 = un'ora più 10 minuti di margine,
--    perché l'export clienti orario può partire un attimo prima che ReadyPro
--    abbia importato la tessera). Si cambia da Admin → Gestionale.
-- 2. Vista tessere_in_ritardo: le tessere in attesa della cassa da più di quei
--    minuti, con il punto in cui si sono fermate (motivo):
--      non_ritirata  lo script del server non le ha scaricate (server spento,
--                    attività pianificata ferma, chiave revocata);
--      non_salvata   scaricate ma il server non ha confermato di averle salvate
--                    nella cartella di ReadyPro;
--      non_tornata   salvate, ma ReadyPro non le ha rimandate nell'export
--                    clienti (import di ReadyPro fermo o export orario fermo).
--    Le schede "da unire" non vanno a ReadyPro e restano fuori.
-- 3. Email agli admin: ogni 10 minuti pg_cron controlla e, solo se c'è una
--    tessera in ritardo non ancora segnalata, chiama l'app
--    (POST /api/avvisi/tessere) con pg_net. L'app manda una sola email con
--    l'elenco e segna le tessere come avvisate: ogni tessera si segnala una volta.
--    Il segreto per la chiamata lo crea questa migrazione e resta nello schema
--    interno (non esposto dalle API).
-- Si può eseguire anche più volte.

insert into public.impostazioni (chiave, valore, descrizione) values
  ('tessere_minuti_avviso', '70', 'Minuti dopo i quali una tessera che ReadyPro non conosce ancora diventa un errore importante (pannello ed email agli admin)'),
  ('app_indirizzo', '"https://app.privilegeshoppingclub.it"', 'Indirizzo pubblico dell''app, usato dal database per chiamare l''app (avvisi email)')
on conflict (chiave) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Vista
-- ---------------------------------------------------------------------------

create or replace view public.tessere_in_ritardo
with (security_invoker = true)
as
select
  t.id, t.codice, t.tipo, t.socio_id, s.nome, s.cognome, s.email,
  coalesce(t.consegnata_il, t.creato_il) as creata_il,
  floor(extract(epoch from now() - coalesce(t.consegnata_il, t.creato_il)) / 60)::int as minuti_di_attesa,
  l.creato_il     as inviata_il,
  l.confermato_il as ritirata_il,
  case
    when l.id is null then 'non_ritirata'
    when l.confermato_il is null then 'non_salvata'
    else 'non_tornata'
  end as motivo
from public.tessere t
join public.soci s on s.id = t.socio_id
left join public.gestionale_lotti l on l.id = t.lotto_cassa_id
where t.stato_cassa = 'in_attivazione' and t.stato = 'attiva' and s.stato = 'attivo' and s.da_unire_con is null
  and coalesce(t.consegnata_il, t.creato_il) < now() - make_interval(mins => coalesce(
        (select (valore #>> '{}')::int from public.impostazioni where chiave = 'tessere_minuti_avviso'), 70))
order by coalesce(t.consegnata_il, t.creato_il);

grant select on public.tessere_in_ritardo to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Email agli admin
-- ---------------------------------------------------------------------------

create table if not exists interno.avvisi_tessere (
  tessera_id uuid primary key references public.tessere (id) on delete cascade,
  avvisato_il timestamptz not null default now()
);

create table if not exists interno.avvisi_segreto (
  id      boolean primary key default true check (id),
  segreto text not null
);
insert into interno.avvisi_segreto (segreto)
values ('avv_' || encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (id) do nothing;

create or replace function interno.avvisi_verifica(p_segreto text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_segreto is null or not exists (select 1 from interno.avvisi_segreto where segreto = p_segreto) then
    raise exception 'Segreto degli avvisi non valido.' using errcode = '42501';
  end if;
end;
$$;

-- Tessere in ritardo non ancora segnalate e indirizzi email degli admin.
create or replace function public.avvisi_tessere_da_inviare(p_segreto text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform interno.avvisi_verifica(p_segreto);
  return jsonb_build_object(
    'tessere', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'codice', r.codice, 'tipo', r.tipo, 'socio_id', r.socio_id,
               'nome', r.nome, 'cognome', r.cognome, 'email', r.email,
               'creata_il', r.creata_il, 'minuti_di_attesa', r.minuti_di_attesa, 'motivo', r.motivo)
             order by r.creata_il)
      from public.tessere_in_ritardo r
      where not exists (select 1 from interno.avvisi_tessere a where a.tessera_id = r.id)), '[]'::jsonb),
    'destinatari', coalesce((
      select jsonb_agg(distinct lower(u.email))
      from public.staff st
      join auth.users u on u.id = st.user_id
      where st.ruolo = 'admin' and u.email is not null), '[]'::jsonb),
    'pannello', (select valore #>> '{}' from public.impostazioni where chiave = 'app_indirizzo')
  );
end;
$$;

-- Dopo l'invio riuscito: le tessere non si segnalano più.
create or replace function public.avvisi_tessere_inviate(p_segreto text, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform interno.avvisi_verifica(p_segreto);
  insert into interno.avvisi_tessere (tessera_id)
  select distinct unnest(p_ids)
  on conflict (tessera_id) do nothing;
end;
$$;

revoke all on function public.avvisi_tessere_da_inviare(text), public.avvisi_tessere_inviate(text, uuid[]) from public;
grant execute on function public.avvisi_tessere_da_inviare(text), public.avvisi_tessere_inviate(text, uuid[]) to anon, authenticated;

-- Il controllo che gira ogni 10 minuti: chiama l'app solo se c'è da avvisare.
-- Gira come proprietario (postgres), quindi la vista vede tutte le tessere.
create or replace function interno.avvisi_controlla()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := (select valore #>> '{}' from public.impostazioni where chiave = 'app_indirizzo');
begin
  if v_url is null or not exists (
    select 1 from public.tessere_in_ritardo r
    where not exists (select 1 from interno.avvisi_tessere a where a.tessera_id = r.id)) then
    return;
  end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 30000)'
  using rtrim(v_url, '/') || '/api/avvisi/tessere',
        jsonb_build_object('Content-Type', 'application/json',
                           'Authorization', 'Bearer ' || (select segreto from interno.avvisi_segreto));
end;
$$;

-- Per il pannello: il segreto non esce, si dice solo se la pianificazione c'è.
create or replace function public.admin_avvisi_pianificati()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v boolean := false;
begin
  if not public.is_admin() then
    raise exception 'Solo per gli admin.' using errcode = '42501';
  end if;
  begin
    execute 'select exists (select 1 from cron.job where jobname = ''psc-avvisi-tessere'' and active)' into v;
  exception when others then
    v := false;
  end;
  return v and exists (select 1 from pg_extension where extname = 'pg_net');
end;
$$;
grant execute on function public.admin_avvisi_pianificati() to authenticated;

-- pg_net e pg_cron: su Supabase si attivano anche da Database → Extensions.
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net non disponibile (%): attivalo da Database → Extensions e riesegui questo file.', sqlerrm;
end;
$$;

do $$
begin
  create extension if not exists pg_cron;
exception when others then
  raise notice 'pg_cron non disponibile (%): attivalo da Database → Extensions e riesegui questo file.', sqlerrm;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('psc-avvisi-tessere', '*/10 * * * *', 'select interno.avvisi_controlla()');
  end if;
exception when others then
  raise notice 'Pianificazione degli avvisi non riuscita (%): l''errore resta visibile nel pannello, ma senza email.', sqlerrm;
end;
$$;
