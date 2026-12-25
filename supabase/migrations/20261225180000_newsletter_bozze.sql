-- Admin → Newsletters: le newsletter programmate (bozze) salvate nel database, così si
-- riprendono da qualsiasi computer. Una riga per newsletter, con la data di uscita e
-- tutto il lavoro (prodotti scelti, stato delle foto, loghi, slide) in jsonb.
-- Le foto di partenza (pesanti) restano solo nel browser di chi le ha caricate.
-- Rieseguibile: si può incollare più volte nel SQL Editor.

create table if not exists public.newsletter_bozze (
  id            uuid primary key default gen_random_uuid(),
  data_uscita   date not null,
  titolo        text,
  -- 'bozza' finché la stai preparando, 'pronta' quando l'hai segnata come finita.
  stato         text not null default 'bozza' check (stato in ('bozza', 'pronta')),
  -- 0-100, calcolato dalla pagina a ogni salvataggio (prodotti, foto, loghi, slide).
  completamento smallint not null default 0 check (completamento between 0 and 100),
  prodotti      integer not null default 0,
  lavoro        jsonb not null default '{}'::jsonb,
  slide         jsonb,
  creata_da     text,
  creato_il     timestamptz not null default now(),
  aggiornato_il timestamptz not null default now()
);
create index if not exists newsletter_bozze_data_idx on public.newsletter_bozze (data_uscita desc);

comment on table public.newsletter_bozze is 'Newsletter programmate preparate da Admin → Newsletters (bozze e pronte).';

alter table public.newsletter_bozze enable row level security;
drop policy if exists "newsletter_bozze: solo admin" on public.newsletter_bozze;
create policy "newsletter_bozze: solo admin" on public.newsletter_bozze
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create or replace function interno.newsletter_bozze_aggiornato_il()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.aggiornato_il := now();
  return new;
end;
$$;
drop trigger if exists newsletter_bozze_aggiornato_il on public.newsletter_bozze;
create trigger newsletter_bozze_aggiornato_il before update on public.newsletter_bozze
  for each row execute function interno.newsletter_bozze_aggiornato_il();
