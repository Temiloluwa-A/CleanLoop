create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null unique,
  lat double precision check (lat is null or lat between -90 and 90),
  lng double precision check (lng is null or lng between -180 and 180),
  sha256 text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.analyses (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null unique references public.photos (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  category text not null check (
    category in ('household_mixed', 'organic', 'recyclables', 'construction', 'electronic', 'hazardous')
  ),
  composition jsonb not null default '[]'::jsonb check (jsonb_typeof(composition) = 'array'),
  volume_rice_bags numeric(8, 2) not null check (volume_rice_bags >= 0),
  confidence numeric(4, 3) not null check (confidence between 0 and 1),
  hazards jsonb not null default '[]'::jsonb check (jsonb_typeof(hazards) = 'array'),
  summary text not null default '',
  safety_notes text not null default '',
  recommended_actions jsonb not null default '[]'::jsonb check (jsonb_typeof(recommended_actions) = 'array'),
  raw jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists photos_user_created_idx
  on public.photos (user_id, created_at desc);
create index if not exists analyses_user_created_idx
  on public.analyses (user_id, created_at desc);

alter table public.photos enable row level security;
alter table public.analyses enable row level security;

grant select on public.photos, public.analyses to authenticated;
grant select, insert, delete on public.photos to service_role;
grant select, insert on public.analyses to service_role;

drop policy if exists "Users can read their own photos" on public.photos;
create policy "Users can read their own photos"
  on public.photos for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can read their own analyses" on public.analyses;
create policy "Users can read their own analyses"
  on public.analyses for select
  to authenticated
  using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can upload photos to their own folder" on storage.objects;
create policy "Users can upload photos to their own folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "Users can read photos from their own folder" on storage.objects;
create policy "Users can read photos from their own folder"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
