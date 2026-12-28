-- Čtečka testů: stav „Hotovo“ a psaní do testů pro přihlášené uživatele.
-- Soubor je samostatný (nepotřebuje migrace 001–004) a jde spustit opakovaně.

create table if not exists public.test_progress (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- Identifikátor z katalogu aplikace, např. "matematika-2026-1_radny"
  test_id text not null check (char_length(test_id) between 1 and 120),
  done boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, test_id)
);

create table if not exists public.test_annotations (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- Zadání má stejné id jako test, klíč má příponu "--klic"
  doc_id text not null check (char_length(doc_id) between 1 and 120),
  -- Tahy v souřadnicích dokumentu (šířka stránky = 1000)
  strokes jsonb not null default '[]'::jsonb check (jsonb_typeof(strokes) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (user_id, doc_id)
);

alter table public.test_progress enable row level security;
alter table public.test_annotations enable row level security;

-- Nepřihlášený nemá k tabulkám žádný přístup.
revoke all on public.test_progress, public.test_annotations from anon, authenticated;
grant select, insert, update, delete
  on public.test_progress, public.test_annotations to authenticated;

drop policy if exists "Own test_progress" on public.test_progress;
create policy "Own test_progress"
  on public.test_progress for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Own test_annotations" on public.test_annotations;
create policy "Own test_annotations"
  on public.test_annotations for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Ať API nové tabulky uvidí hned.
notify pgrst, 'reload schema';
