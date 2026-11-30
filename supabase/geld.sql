-- =====================================================================
-- Collecte en spaardoel (versie 91). Alleen beheerders kunnen dit zien en aanpassen.
-- Draai dit ná schema.sql en backup.sql (SQL Editor → New query → Run). Opnieuw draaien kan geen kwaad.
-- kind: 'collecte' (bedrag per zondag), 'doel' (spaardoel: title, target, amount = al gespaard bij de start,
-- date = start, done = bereikt) of 'afgedragen' (ref = periode, amount = totaal, date = wanneer afgedragen).
-- =====================================================================
create table if not exists public.geld (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('collecte','doel','afgedragen')),
  date       date not null,
  amount     numeric(10,2) not null default 0,
  target     numeric(10,2),
  title      text not null default '',
  ref        text,
  done       boolean not null default false,
  author     text not null default '',
  created_at timestamptz not null default now()
);
alter table public.geld enable row level security;
drop policy if exists "alleen beheerders" on public.geld;
create policy "alleen beheerders" on public.geld for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.geld to authenticated;
revoke all on public.geld from anon;

-- live bijwerken
do $$ begin
  alter publication supabase_realtime add table public.geld;
exception when duplicate_object then null; end $$;

-- De automatische back-up neemt de collecte voortaan ook mee
-- (draai je backup.sql later opnieuw, draai dan daarna ook dit bestand opnieuw).
do $$ begin
  if to_regclass('public.backups') is null then return; end if;
  execute $f$
create or replace function public.make_backup() returns void
language plpgsql security definer set search_path = public as $b$
begin
  -- via de app alleen voor beheerders; de tijdklok (pg_cron) heeft geen gebruiker en mag altijd
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'Alleen een beheerder kan een back-up maken';
  end if;
  insert into public.backups (data) select jsonb_build_object(
    'leaders',         (select coalesce(jsonb_agg(to_jsonb(t) - 'user_id'), '[]') from public.leaders t),
    'kids',            (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.kids t),
    'checkins',        (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.checkins t),
    'leader_checkins', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.leader_checkins t),
    'notes',           (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.notes t),
    'rosters',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.rosters t),
    'illnesses',       (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.illnesses t),
    'sundays',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.sundays t),
    'periods',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.periods t),
    'meetings',        (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.meetings t),
    'agenda_items',    (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.agenda_items t),
    'actions',         (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.actions t),
    'settings',        (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.settings t),
    'marks',           (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.marks t),
    'geld',            (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.geld t));
  delete from public.backups where id not in (select id from public.backups order by taken_at desc limit 12);
end $b$;
revoke execute on function public.make_backup() from public, anon;
grant execute on function public.make_backup() to authenticated;
  $f$;
end $$;
