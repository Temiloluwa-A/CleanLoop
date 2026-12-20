create table if not exists public.waste_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  analysis_id uuid not null unique references public.analyses (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  category text not null check (
    category in ('household_mixed', 'organic', 'recyclables', 'construction', 'electronic', 'hazardous')
  ),
  summary text not null default '' check (char_length(summary) <= 200),
  hazards jsonb not null default '[]'::jsonb check (jsonb_typeof(hazards) = 'array'),
  state text not null check (char_length(btrim(state)) between 2 and 50),
  location_label text not null check (char_length(btrim(location_label)) between 2 and 160),
  lat double precision check (lat is null or lat between -90 and 90),
  lng double precision check (lng is null or lng between -180 and 180),
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check ((lat is null) = (lng is null)),
  check (
    (status = 'open' and resolved_at is null)
    or (status = 'resolved' and resolved_at is not null)
  )
);

create index if not exists waste_reports_created_idx
  on public.waste_reports (created_at desc);
create index if not exists waste_reports_status_created_idx
  on public.waste_reports (status, created_at desc);
create index if not exists waste_reports_state_status_created_idx
  on public.waste_reports (state, status, created_at desc);

alter table public.waste_reports enable row level security;

grant select, insert, update on public.waste_reports to authenticated;

drop policy if exists "Authenticated users can read community waste reports"
  on public.waste_reports;
create policy "Authenticated users can read community waste reports"
  on public.waste_reports for select
  to authenticated
  using (true);

drop policy if exists "Users can report their own analyzed photos"
  on public.waste_reports;
create policy "Users can report their own analyzed photos"
  on public.waste_reports for insert
  to authenticated
  with check (
    reporter_id = (select auth.uid())
    and created_at >= now() - interval '1 minute'
    and created_at <= now() + interval '1 minute'
    and exists (
      select 1
      from public.analyses a
      join public.photos p on p.id = a.photo_id
      where a.id = waste_reports.analysis_id
        and p.id = waste_reports.photo_id
        and a.user_id = (select auth.uid())
        and p.user_id = (select auth.uid())
        and a.created_at >= now() - interval '24 hours'
    )
  );

drop policy if exists "Report owners can update their community reports"
  on public.waste_reports;
create policy "Report owners can update their community reports"
  on public.waste_reports for update
  to authenticated
  using (reporter_id = (select auth.uid()))
  with check (reporter_id = (select auth.uid()));
