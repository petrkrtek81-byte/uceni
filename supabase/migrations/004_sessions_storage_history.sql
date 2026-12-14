-- Auto-save study_sessions, full user_attempts history, and user-canvases Storage bucket

create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null default 'adaptive' check (mode in ('adaptive', 'mission', 'mistakes')),
  mission_id uuid references public.missions(id) on delete set null,
  subject text not null default 'oboje',
  title text not null default '',
  question_ids jsonb not null default '[]'::jsonb,
  results jsonb not null default '{}'::jsonb,
  draft_canvases jsonb not null default '{}'::jsonb,
  current_index integer not null default 0,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  score integer not null default 0,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_study_sessions_user_status
  on public.study_sessions(user_id, status, updated_at desc);

alter table public.study_sessions enable row level security;

drop policy if exists "Users can view own study_sessions" on public.study_sessions;
create policy "Users can view own study_sessions"
  on public.study_sessions for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own study_sessions" on public.study_sessions;
create policy "Users can insert own study_sessions"
  on public.study_sessions for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own study_sessions" on public.study_sessions;
create policy "Users can update own study_sessions"
  on public.study_sessions for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own study_sessions" on public.study_sessions;
create policy "Users can delete own study_sessions"
  on public.study_sessions for delete to authenticated
  using (auth.uid() = user_id);

-- Extend user_progress with optional latest canvas/feedback/created_at
alter table public.user_progress
  add column if not exists canvas_image_url text,
  add column if not exists ai_feedback text,
  add column if not exists created_at timestamptz not null default now();

-- Full chronological attempt history
create table if not exists public.user_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  session_id uuid references public.study_sessions(id) on delete set null,
  user_answer text,
  status text not null check (status in ('correct', 'partial', 'wrong')),
  canvas_image_url text,
  ai_feedback text,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_attempts_user_created
  on public.user_attempts(user_id, created_at desc);

alter table public.user_attempts enable row level security;

drop policy if exists "Users can view own user_attempts" on public.user_attempts;
create policy "Users can view own user_attempts"
  on public.user_attempts for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own user_attempts" on public.user_attempts;
create policy "Users can insert own user_attempts"
  on public.user_attempts for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own user_attempts" on public.user_attempts;
create policy "Users can update own user_attempts"
  on public.user_attempts for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own user_attempts" on public.user_attempts;
create policy "Users can delete own user_attempts"
  on public.user_attempts for delete to authenticated
  using (auth.uid() = user_id);

-- Storage bucket for user canvas sketches
insert into storage.buckets (id, name, public)
values ('user-canvases', 'user-canvases', true)
on conflict (id) do nothing;

drop policy if exists "Public read access for user-canvases" on storage.objects;
create policy "Public read access for user-canvases"
  on storage.objects for select
  using (bucket_id = 'user-canvases');

drop policy if exists "Users can upload own canvas images" on storage.objects;
create policy "Users can upload own canvas images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'user-canvases'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "Users can update own canvas images" on storage.objects;
create policy "Users can update own canvas images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'user-canvases'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "Users can delete own canvas images" on storage.objects;
create policy "Users can delete own canvas images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'user-canvases'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
