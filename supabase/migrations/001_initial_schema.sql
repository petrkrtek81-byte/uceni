-- CERMAT Trenazer: initial schema and RLS policies

create extension if not exists pgcrypto;

create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  subject text not null check (subject in ('matematika', 'cestina')),
  title text not null,
  description text,
  mission_type text not null default 'topic' check (mission_type in ('topic', 'exam')),
  order_index integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  mission_id uuid references public.missions(id) on delete set null,
  subject text not null check (subject in ('matematika', 'cestina')),
  topic_tag text not null,
  source_year text not null,
  question_number integer,
  question_text text not null,
  diagram_svg text,
  image_url text,
  answer_type text not null check (answer_type in ('input', 'abcd', 'ano_ne')),
  options jsonb,
  correct_answer text not null,
  accepted_variants jsonb not null default '[]'::jsonb,
  explanation text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.user_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  status text not null check (status in ('correct', 'wrong', 'skipped')),
  user_answer text,
  updated_at timestamptz not null default now(),
  constraint user_progress_user_question_unique unique (user_id, question_id)
);

create index if not exists idx_missions_subject_order on public.missions(subject, order_index);
create index if not exists idx_questions_mission on public.questions(mission_id);
create index if not exists idx_questions_subject on public.questions(subject);
create index if not exists idx_user_progress_user_status on public.user_progress(user_id, status);

alter table public.missions enable row level security;
alter table public.questions enable row level security;
alter table public.user_progress enable row level security;

-- Public read access to missions and questions
drop policy if exists "Missions are publicly readable" on public.missions;
create policy "Missions are publicly readable"
  on public.missions
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Questions are publicly readable" on public.questions;
create policy "Questions are publicly readable"
  on public.questions
  for select
  to anon, authenticated
  using (true);

-- Authenticated users can manage only their own progress
drop policy if exists "Users can view own progress" on public.user_progress;
create policy "Users can view own progress"
  on public.user_progress
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own progress" on public.user_progress;
create policy "Users can insert own progress"
  on public.user_progress
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own progress" on public.user_progress;
create policy "Users can update own progress"
  on public.user_progress
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own progress" on public.user_progress;
create policy "Users can delete own progress"
  on public.user_progress
  for delete
  to authenticated
  using (auth.uid() = user_id);
