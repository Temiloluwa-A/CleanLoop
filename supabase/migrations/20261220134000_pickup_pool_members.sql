alter table public.waste_reports
  add column if not exists pickup_pool_enabled boolean not null default false;

create table if not exists public.pickup_pool_members (
  report_id uuid not null references public.waste_reports (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (report_id, user_id)
);

alter table public.pickup_pool_members enable row level security;

grant insert, delete on public.pickup_pool_members to authenticated;

drop policy if exists "Users can join open pickup pools"
  on public.pickup_pool_members;
create policy "Users can join open pickup pools"
  on public.pickup_pool_members for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.waste_reports report
      where report.id = pickup_pool_members.report_id
        and report.pickup_pool_enabled
        and report.status = 'open'
    )
  );

drop policy if exists "Users can leave their pickup pools"
  on public.pickup_pool_members;
create policy "Users can leave their pickup pools"
  on public.pickup_pool_members for delete
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.add_reporter_to_pickup_pool()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.pickup_pool_enabled then
    if tg_op = 'INSERT' or not old.pickup_pool_enabled then
      insert into public.pickup_pool_members (report_id, user_id)
      values (new.id, new.reporter_id)
      on conflict do nothing;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.add_reporter_to_pickup_pool() from public;

drop trigger if exists add_reporter_to_pickup_pool
  on public.waste_reports;
create trigger add_reporter_to_pickup_pool
  after insert or update of pickup_pool_enabled on public.waste_reports
  for each row
  execute function public.add_reporter_to_pickup_pool();

create or replace function public.get_pickup_pool_summary(report_ids uuid[])
returns table (report_id uuid, member_count bigint, joined boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select
    member.report_id,
    count(*) as member_count,
    bool_or(member.user_id = (select auth.uid())) as joined
  from public.pickup_pool_members member
  join public.waste_reports report on report.id = member.report_id
  where report.pickup_pool_enabled
    and report.status = 'open'
    and report.id = any(coalesce(report_ids, array[]::uuid[]))
  group by member.report_id;
$$;

revoke all on function public.get_pickup_pool_summary(uuid[]) from public;
grant execute on function public.get_pickup_pool_summary(uuid[]) to authenticated;
