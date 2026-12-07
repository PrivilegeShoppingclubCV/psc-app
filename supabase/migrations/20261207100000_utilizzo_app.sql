-- Utilizzo dell'app: numeri per la Panoramica admin (tab «Utilizzo app").
--
--   * public.app_utilizzo: una riga per socio e per giorno con quante volte ha
--     aperto l'app, quali sezioni ha guardato, se l'ha usata installata, da che
--     tipo di dispositivo e in che lingua. Niente indirizzi IP, niente browser
--     esatto, niente servizi esterni, niente legame con gli acquisti.
--     Le righe più vecchie di 13 mesi si cancellano da sole.
--   * public.registra_utilizzo(...): la chiama l'app del socio, solo per sé.
--     Lo staff (admin e operatori) non viene contato.
--   * public.admin_utilizzo_app(dal, al): i numeri della Panoramica, solo admin.
--     Iscrizioni, tessere collegate e buoni vengono dalle tabelle che ci sono già,
--     quindi hanno anche lo storico; aperture e sezioni partono da oggi.
-- Rieseguibile: si può lanciare più volte senza doppioni.

create table if not exists public.app_utilizzo (
  giorno      date not null,                 -- giorno a Roma
  socio_id    uuid not null references public.soci (id) on delete cascade,
  aperture    integer not null default 0,    -- volte che ha aperto l'app quel giorno
  installata  boolean not null default false, -- almeno una volta aperta dall'icona sulla Home del telefono
  dispositivo text check (dispositivo in ('iphone', 'android', 'computer', 'altro')),
  lingua      text,
  sezioni     jsonb not null default '{}',   -- {"home": 3, "tessera": 1, ...}
  primo_il    timestamptz not null default now(),
  ultimo_il   timestamptz not null default now(),
  primary key (giorno, socio_id)
);

create index if not exists app_utilizzo_socio on public.app_utilizzo (socio_id, giorno desc);

alter table public.app_utilizzo enable row level security;

drop policy if exists "app_utilizzo: solo admin" on public.app_utilizzo;
create policy "app_utilizzo: solo admin" on public.app_utilizzo
  for select to authenticated using ((select public.is_admin()));

grant select on public.app_utilizzo to authenticated;

-- Segna un momento d'uso del socio collegato. p_evento = 'apertura' oppure il nome
-- di una sezione. Non dà mai errore: se qualcosa non torna, non registra e basta.
create or replace function public.registra_utilizzo(
  p_evento      text,
  p_installata  boolean default false,
  p_dispositivo text default null,
  p_lingua      text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_socio  uuid := public.socio_corrente_id();
  v_giorno date := (now() at time zone 'Europe/Rome')::date;
  v_disp   text := case when p_dispositivo in ('iphone', 'android', 'computer', 'altro') then p_dispositivo end;
  v_lingua text := case when p_lingua ~ '^[a-z]{2}$' then p_lingua end;
  v_sez    text := case when p_evento in ('home', 'tessera', 'offerte', 'offerte_tutte', 'punti', 'scontrini',
                                            'premi', 'buoni', 'negozi', 'profilo') then p_evento end;
  v_apre   int  := case when p_evento = 'apertura' then 1 else 0 end;
begin
  -- Lo staff (admin e operatori) non conta: provano l'app, non la usano da soci.
  if v_socio is null or (v_sez is null and v_apre = 0)
     or exists (select 1 from public.staff where user_id = auth.uid()) then
    return;
  end if;

  insert into public.app_utilizzo as u (giorno, socio_id, aperture, installata, dispositivo, lingua, sezioni)
  values (v_giorno, v_socio, v_apre, coalesce(p_installata, false), v_disp, v_lingua,
          case when v_sez is null then '{}'::jsonb else jsonb_build_object(v_sez, 1) end)
  on conflict (giorno, socio_id) do update set
    -- Tetto a 500 al giorno: un telefono impazzito non falsa i numeri.
    aperture    = least(u.aperture + v_apre, 500),
    installata  = u.installata or coalesce(p_installata, false),
    dispositivo = coalesce(v_disp, u.dispositivo),
    lingua      = coalesce(v_lingua, u.lingua),
    sezioni     = case when v_sez is null then u.sezioni
                  else u.sezioni || jsonb_build_object(v_sez, least(coalesce((u.sezioni ->> v_sez)::int, 0) + 1, 500)) end,
    ultimo_il   = now();

  -- Pulizia ogni tanto (circa una chiamata su 200): via le righe di più di 13 mesi.
  if random() < 0.005 then
    delete from public.app_utilizzo where giorno < v_giorno - interval '13 months';
  end if;
end;
$$;

revoke execute on function public.registra_utilizzo(text, boolean, text, text) from public, anon;
grant execute on function public.registra_utilizzo(text, boolean, text, text) to authenticated;

-- I numeri della tab «Utilizzo app» per i giorni da p_dal a p_al (compresi, ora di
-- Roma), con lo stesso numero di giorni subito prima per il confronto.
create or replace function public.admin_utilizzo_app(p_dal date, p_al date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_giorni int;
  v_pdal   date;
  v_pal    date;
  v_esito  jsonb;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Solo gli admin vedono l''utilizzo dell''app.' using errcode = '42501';
  end if;
  if p_dal is null or p_al is null or p_al < p_dal then
    raise exception 'Periodo non valido.';
  end if;
  v_giorni := p_al - p_dal + 1;
  v_pal  := p_dal - 1;
  v_pdal := p_dal - v_giorni;

  with
  u as (
    select * from public.app_utilizzo where giorno between v_pdal and p_al
  ),
  -- Primo accesso all'app = creazione dell'account (auth.users) del socio.
  account as (
    select s.id, s.origine, (au.created_at at time zone 'Europe/Rome')::date as giorno
    from public.soci s
    join auth.users au on au.id = s.user_id
    where s.stato <> 'cessato'
  ),
  account_periodo as (select * from account where giorno between v_pdal and p_al),
  b as (
    select (creato_il at time zone 'Europe/Rome')::date as creato, (usato_il at time zone 'Europe/Rome')::date as usato
    from public.buoni
    where creato_il >= (v_pdal::timestamp at time zone 'Europe/Rome')
       or usato_il  >= (v_pdal::timestamp at time zone 'Europe/Rome')
  ),
  ultimo as (
    -- Lingua e dispositivo più recenti di ogni socio attivo nel periodo.
    select distinct on (socio_id) socio_id, lingua, dispositivo
    from u where giorno >= p_dal
    order by socio_id, giorno desc
  ),
  numeri as (
    select dal, al,
      (select count(distinct socio_id) from u where giorno between dal and al) as attivi,
      (select coalesce(sum(aperture), 0) from u where giorno between dal and al) as aperture,
      (select count(*) from u where giorno between dal and al) as giorni_socio,
      (select coalesce(sum((sezioni ->> 'tessera')::int), 0) from u where giorno between dal and al) as tessera,
      (select count(distinct socio_id) from u where giorno between dal and al and sezioni ? 'tessera') as soci_tessera,
      (select count(distinct socio_id) from u where giorno between dal and al and installata) as installata,
      (select count(*) from account_periodo where giorno between dal and al and origine = 'app') as iscrizioni,
      (select count(*) from account_periodo where giorno between dal and al and origine <> 'app') as collegate,
      (select count(*) from b where creato between dal and al) as buoni_riscattati,
      (select count(*) from b where usato between dal and al) as buoni_usati
    from (values (p_dal, p_al, 'periodo'), (v_pdal, v_pal, 'prima')) as p(dal, al, quale)
  ),
  totali as (
    select to_jsonb(n) - 'dal' - 'al' as j from numeri n where n.dal = p_dal
  ),
  precedente as (
    select to_jsonb(n) - 'dal' - 'al' as j from numeri n where n.dal = v_pdal
  ),
  giorni as (
    select g::date as giorno from generate_series(p_dal, p_al, interval '1 day') g
  )
  select jsonb_build_object(
    'dal', p_dal, 'al', p_al, 'giorni_periodo', v_giorni,
    'oggi', jsonb_build_object(
      'soci_attivi', (select count(*) from public.soci where stato = 'attivo'),
      'con_app',     (select count(*) from public.soci where stato = 'attivo' and user_id is not null),
      'attivi_30',   (select count(distinct socio_id) from public.app_utilizzo
                      where giorno > (now() at time zone 'Europe/Rome')::date - 30)
    ),
    'totali', (select j from totali),
    'precedente', (select j from precedente),
    'per_giorno', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'giorno', g.giorno,
        'attivi', (select count(*) from u where u.giorno = g.giorno),
        'iscrizioni', (select count(*) from account_periodo a where a.giorno = g.giorno and a.origine = 'app'),
        'collegate', (select count(*) from account_periodo a where a.giorno = g.giorno and a.origine <> 'app')
      ) order by g.giorno), '[]'::jsonb)
      from giorni g
    ),
    'sezioni', (
      select coalesce(jsonb_agg(jsonb_build_object('sezione', x.k, 'volte', x.volte, 'soci', x.soci) order by x.volte desc), '[]'::jsonb)
      from (
        select e.key as k, sum(e.value::int) as volte, count(distinct u.socio_id) as soci
        from u, jsonb_each_text(u.sezioni) e
        where u.giorno >= p_dal
        group by e.key
      ) x
    ),
    'lingue', (
      select coalesce(jsonb_agg(jsonb_build_object('lingua', x.lingua, 'soci', x.soci) order by x.soci desc), '[]'::jsonb)
      from (select coalesce(lingua, '?') as lingua, count(*) as soci from ultimo group by 1) x
    ),
    'dispositivi', (
      select coalesce(jsonb_agg(jsonb_build_object('dispositivo', x.dispositivo, 'soci', x.soci) order by x.soci desc), '[]'::jsonb)
      from (select coalesce(dispositivo, 'altro') as dispositivo, count(*) as soci from ultimo group by 1) x
    ),
    'inizio_raccolta', (select min(giorno) from public.app_utilizzo)
  ) into v_esito;

  return v_esito;
end;
$$;

revoke execute on function public.admin_utilizzo_app(date, date) from public, anon;
grant execute on function public.admin_utilizzo_app(date, date) to authenticated;
