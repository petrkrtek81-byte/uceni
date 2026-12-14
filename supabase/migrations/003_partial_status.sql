-- Support 'partial' status in user_progress and partial_count in topic_stats

do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.user_progress'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table public.user_progress drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.user_progress
  add constraint user_progress_status_check
  check (status in ('correct', 'partial', 'wrong', 'skipped'));

alter table public.topic_stats
  add column if not exists partial_count integer not null default 0;
