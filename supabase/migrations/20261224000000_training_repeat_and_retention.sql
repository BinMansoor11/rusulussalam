begin;

alter table public.training_sessions add column self_started boolean not null default false;

create or replace function private.training_payload(p_session public.training_sessions, p_show_marks boolean)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_session.id, 'language', p_session.language, 'status', p_session.status,
    'score', case when p_show_marks then p_session.score end, 'result', p_session.result,
    'answers', (select count(*) from public.training_messages m
      where m.session_id = p_session.id and m.sender = 'volunteer'),
    'created_at', p_session.created_at, 'started_at', p_session.started_at,
    'completed_at', p_session.completed_at, 'self_started', p_session.self_started
  );
$$;

-- Lets a volunteer practise again after finishing once. Every volunteer shares the
-- free AI limit, so each may start 2 in any 24 hours. Admin assignments do not count.
create function public.start_my_training(p_language text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  training_id uuid;
begin
  perform private.require_role('volunteer');
  if p_language is null or p_language not in ('en', 'ur') then raise exception 'Unsupported language'; end if;
  -- Parallel requests from one volunteer wait here, so the limit cannot be passed.
  perform 1 from public.profiles where id = auth.uid() for update;
  select id into training_id from public.training_sessions
  where volunteer_id = auth.uid() and status <> 'completed';
  if found then return training_id; end if;
  if not exists (select 1 from public.training_sessions where volunteer_id = auth.uid()) then
    raise exception 'Finish an assigned practice first';
  end if;
  if (select count(*) from public.training_sessions where volunteer_id = auth.uid() and self_started
    and created_at > clock_timestamp() - interval '24 hours') >= 2 then
    raise exception 'Practice limit reached';
  end if;
  insert into public.training_sessions (volunteer_id, language, self_started)
  values (auth.uid(), p_language, true)
  -- An administrator can assign one at the same moment.
  on conflict (volunteer_id) where status <> 'completed' do nothing returning id into training_id;
  if training_id is null then
    select id into training_id from public.training_sessions
    where volunteer_id = auth.uid() and status <> 'completed';
  end if;
  return training_id;
end;
$$;

revoke all on function public.start_my_training(text) from public, anon, authenticated, service_role;
grant execute on function public.start_my_training(text) to authenticated;

create or replace function public.purge_expired_data()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  cutoff timestamptz := clock_timestamp();
  stale_waiting integer;
  purged_messages integer;
  purged_conversations integer;
  purged_reports integer;
  purged_logs integer;
  purged_training integer;
  result jsonb;
begin
  if not pg_try_advisory_xact_lock(42086, 1) then
    return jsonb_build_object('status', 'skipped', 'reason', 'cleanup_in_progress');
  end if;

  update public.conversations set status = 'ended', ended_at = cutoff, ended_by = 'system'
  where status = 'waiting' and created_at <= cutoff - interval '60 minutes';
  get diagnostics stale_waiting = row_count;

  -- Lock eligible conversations before deleting messages so a concurrent flag
  -- either applies its longer retention tier first or waits for cleanup.
  with expired as materialized (
    select id from public.conversations
    where (status = 'ended' and ended_at <= cutoff - interval '14 days')
       or (status = 'flagged' and flagged_at <= cutoff - interval '90 days')
    for update
  )
  delete from public.messages m using expired e where m.conversation_id = e.id;
  get diagnostics purged_messages = row_count;

  delete from public.conversations
  where (status = 'ended' and ended_at <= cutoff - interval '30 days')
     or (status = 'flagged' and flagged_at <= cutoff - interval '180 days');
  get diagnostics purged_conversations = row_count;

  delete from public.reports where created_at <= cutoff - interval '365 days';
  get diagnostics purged_reports = row_count;
  delete from public.cleanup_logs where executed_at <= cutoff - interval '365 days';
  get diagnostics purged_logs = row_count;

  -- Unfinished practice counts from the day it was assigned. Messages are deleted with it.
  delete from public.training_sessions
  where coalesce(completed_at, created_at) <= cutoff - interval '90 days';
  get diagnostics purged_training = row_count;

  result := jsonb_build_object('status', 'success', 'closed_waiting', stale_waiting,
    'purged_messages', purged_messages, 'purged_conversations', purged_conversations,
    'purged_reports', purged_reports, 'purged_logs', purged_logs,
    'purged_training', purged_training);
  insert into public.cleanup_logs (status, details) values ('success', result);
  return result;
exception when others then
  -- PL/pgSQL rolls back the cleanup block before recording this failure.
  result := jsonb_build_object('status', 'failure', 'sqlstate', sqlstate);
  insert into public.cleanup_logs (status, details) values ('failure', result);
  return result;
end;
$$;

commit;
