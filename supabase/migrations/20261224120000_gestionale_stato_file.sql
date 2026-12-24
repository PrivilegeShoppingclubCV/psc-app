-- Stato dei file del gestionale, giro per giro (2026-12-24).
-- clienti.csv è rimasto bloccato per ore: un altro programma lo teneva aperto e
-- lo script saltava ogni giro scrivendolo solo nel log del server, mentre nel
-- pannello non si vedeva niente (compaiono solo i file arrivati). Ora a ogni giro
-- lo script dice all'app com'è andata per ogni file, anche quando non manda nulla,
-- e il pannello mostra un errore importante se un file non arriva da più di
-- un'ora o se lo script non si fa sentire.
-- Si può eseguire anche più volte.

create table if not exists public.gestionale_file_stato (
  file               text primary key check (file in ('clienti', 'vendite', 'righe')),
  esito              text not null,
  messaggio          text,
  -- Ora di modifica del file sul server (scritto da ReadyPro).
  file_modificato_il timestamptz,
  controllato_il     timestamptz not null default now(),
  -- Ultimo giro andato bene (file inviato, o uguale a quello già inviato).
  ultimo_ok_il       timestamptz,
  -- Primo giro andato male dall'ultimo andato bene; null se va tutto bene.
  problema_dal       timestamptz
);

alter table public.gestionale_file_stato enable row level security;
drop policy if exists "gestionale_file_stato: lettura admin" on public.gestionale_file_stato;
create policy "gestionale_file_stato: lettura admin" on public.gestionale_file_stato
  for select to authenticated using ((select public.is_admin()));
grant select on public.gestionale_file_stato to authenticated;

-- Esiti che lo script manda: inviato, invariato (ok); in_scrittura, aperto,
-- senza_acapo, corto, mancante, errore (problemi).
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
  if p_file not in ('clienti', 'vendite', 'righe') then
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

revoke all on function public.gestionale_segnala_file(text, text, text, text, timestamptz) from public;
grant execute on function public.gestionale_segnala_file(text, text, text, text, timestamptz) to anon, authenticated;
