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
