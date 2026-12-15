-- Punti da ReadyPro: finché il saldo ReadyPro di un socio non è arrivato,
-- si mostra il saldo dell'app invece di 0.
--
-- Lo script del server manda solo i clienti cambiati: chi non è cambiato da
-- quando c'è la colonna saldo arriva solo con l'invio completo settimanale.
-- Senza questo, accendendo l'interruttore quei soci vedrebbero 0 punti.

create or replace view public.saldi_punti
with (security_invoker = true)
as
select
  s.id as socio_id,
  (case when public.punti_da_readypro() then coalesce(s.punti_readypro, m.saldo, 0)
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

create or replace view public.soci_con_tessere
with (security_invoker = true)
as
select
  s.id, s.nome, s.cognome, s.email, s.telefono, s.livello, s.stato, s.origine, s.user_id, s.iscritto_il,
  t.fisica, t.digitale,
  concat_ws(' ', t.fisica, t.digitale) as codici,
  coalesce(t.in_attivazione, false) as in_attivazione,
  coalesce(
    case when public.punti_da_readypro() then s.punti_readypro end,
    (select sum(m.punti) from public.movimenti_punti m where m.socio_id = s.id),
    0)::integer as saldo
from public.soci s
left join lateral (
  select
    max(codice) filter (where tipo = 'fisica') as fisica,
    max(codice) filter (where tipo = 'digitale') as digitale,
    bool_or(stato_cassa = 'in_attivazione') as in_attivazione
  from public.tessere where socio_id = s.id and stato = 'attiva'
) t on true;
