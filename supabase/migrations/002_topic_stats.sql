-- Adaptive learning topic statistics per user + performance indexes

create table if not exists public.topic_stats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (subject in ('matematika', 'cestina')),
  topic_tag text not null,
  correct_count integer not null default 0,
  wrong_count integer not null default 0,
  mastery_score double precision not null default 0,
  last_practiced_at timestamptz not null default now(),
  constraint topic_stats_user_subject_topic_unique unique (user_id, subject, topic_tag)
);

create index if not exists idx_topic_stats_user_mastery
  on public.topic_stats(user_id, subject, mastery_score asc);

create index if not exists idx_questions_subject_topic
  on public.questions(subject, topic_tag);

alter table public.topic_stats enable row level security;

drop policy if exists "Users can view own topic_stats" on public.topic_stats;
create policy "Users can view own topic_stats"
  on public.topic_stats
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own topic_stats" on public.topic_stats;
create policy "Users can insert own topic_stats"
  on public.topic_stats
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own topic_stats" on public.topic_stats;
create policy "Users can update own topic_stats"
  on public.topic_stats
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own topic_stats" on public.topic_stats;
create policy "Users can delete own topic_stats"
  on public.topic_stats
  for delete
  to authenticated
  using (auth.uid() = user_id);
