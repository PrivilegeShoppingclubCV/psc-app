-- Admin → Crea newsletter: prodotti, foto, loghi e slide in un unico percorso dentro psc-app.
-- Le chiavi (fal, FTP di Aruba, Brave) restano nelle Environment Variables di Vercel e le
-- usa solo il server dell'app, dopo aver controllato che chi chiede sia un admin.
-- Rieseguibile: si può incollare più volte nel SQL Editor.

-- 1. Gli admin diventano anche operatori foto, così il registro delle generazioni
--    (foto_registra), il collegamento delle foto ai prodotti e il costo funzionano come
--    nello strumento foto. Chi è già operatore resta com'è.
insert into public.foto_operatori (email, nome)
select distinct lower(trim(u.email)), s.nome
from public.staff s
join auth.users u on u.id = s.user_id
where s.ruolo = 'admin' and u.email like '%@%'
on conflict (email) do nothing;

-- 2. Tetto di spesa giornaliero per le foto generate (tutti gli operatori insieme, giornata di Roma).
--    Superato il tetto il server non chiama più fal fino a mezzanotte. Si cambia da Admin → Crea newsletter.
insert into public.impostazioni (chiave, valore, descrizione) values
  ('foto_tetto_giornaliero_eur', '10', 'Spesa massima al giorno per le foto generate (euro). Oltre, il server non genera fino a mezzanotte.')
on conflict (chiave) do nothing;

-- 3. Quanto si è speso oggi e qual è il tetto. La chiama il server prima di ogni generazione.
create or replace function public.foto_spesa_oggi()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_op     public.foto_operatori;
  v_inizio timestamptz := ((now() at time zone 'Europe/Rome')::date)::timestamp at time zone 'Europe/Rome';
begin
  v_op := interno.foto_operatore_corrente();
  if v_op.id is null and not public.is_admin() then
    raise exception 'Non sei autorizzato' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'spesa', coalesce((
      select sum(coalesce(g.costo_eur, 0)) from public.foto_generazioni g
      where g.esito = 'ok' and g.creata_il >= v_inizio
    ), 0),
    'foto', (
      select count(*) from public.foto_generazioni g
      where g.esito = 'ok' and g.creata_il >= v_inizio
    ),
    'tetto', coalesce((select (i.valore #>> '{}')::numeric from public.impostazioni i where i.chiave = 'foto_tetto_giornaliero_eur'), 10),
    'costo', coalesce((select (i.valore #>> '{}')::numeric from public.impostazioni i where i.chiave = 'foto_costo_generazione_eur'), 0.04)
  );
end;
$$;

revoke all on function public.foto_spesa_oggi() from public, anon;
grant execute on function public.foto_spesa_oggi() to authenticated;
