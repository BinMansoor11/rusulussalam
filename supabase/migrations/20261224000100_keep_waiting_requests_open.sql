begin;

-- Waiting requests no longer expire. They stay open until an administrator assigns
-- them or the visitor ends them.
drop index public.conversations_waiting_expiry;

create or replace function public.admin_assign_conversation(p_conversation_id uuid, p_volunteer_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  settings public.volunteers;
  chat public.conversations;
  selected_public_id text;
begin
  perform private.require_role('admin');
  select public_id into selected_public_id from public.profiles
  where id = p_volunteer_id and role = 'volunteer' and coalesce(application_status, 'approved') = 'approved'
  for key share;
  if not found then raise exception 'Volunteer unavailable'; end if;
  select * into settings from public.volunteers where id = p_volunteer_id for update;
  if not found or not settings.is_available then raise exception 'Volunteer unavailable'; end if;

  select * into chat from public.conversations where id = p_conversation_id and status = 'waiting' for update;
  if not found then raise exception 'Request is no longer waiting'; end if;
  if not (chat.language = any(settings.supported_languages)) then raise exception 'Language mismatch'; end if;
  if (select count(*) from public.conversations where volunteer_id = p_volunteer_id and status = 'active')
    >= settings.max_active_conversations then raise exception 'Volunteer capacity reached'; end if;

  update public.conversations set volunteer_id = p_volunteer_id,
    volunteer_public_id = selected_public_id,
    status = 'active', started_at = clock_timestamp() where id = chat.id;
  update public.volunteers set assignment_revision = assignment_revision + 1 where id = p_volunteer_id;
end;
$$;

create or replace function public.admin_assignment_dashboard()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('admin');
  return (
    with accounts as (
      select p.id, p.public_id, p.full_name, u.email, p.role, p.conversation_language,
        p.application_status, u.email_confirmed_at is not null as verified
      from public.profiles p join auth.users u on u.id = p.id where p.role <> 'admin'
    ), open_chats as (
      select id, visitor_id, volunteer_id, visitor_public_id, volunteer_public_id, language, status
      from public.conversations where status in ('waiting', 'active')
    ), capacity as (
      select a.*, v.supported_languages, v.max_active_conversations as capacity, count(c.id) as active_count
      from accounts a join public.volunteers v on v.id = a.id
      left join open_chats c on c.volunteer_id = v.id and c.status = 'active'
      where a.role = 'volunteer' and coalesce(a.application_status, 'approved') = 'approved' and v.is_available
      group by a.id, a.public_id, a.full_name, a.email, a.role, a.conversation_language,
        a.application_status, a.verified, v.supported_languages, v.max_active_conversations
      having count(c.id) < v.max_active_conversations
    )
    select jsonb_build_object(
      'users', coalesce((select jsonb_agg(a order by a.public_id) from accounts a), '[]'::jsonb),
      'capacity', coalesce((select jsonb_agg(v order by v.active_count, v.public_id) from capacity v), '[]'::jsonb),
      'conversations', coalesce((select jsonb_agg(c order by c.visitor_public_id) from open_chats c), '[]'::jsonb)
    )
  );
end;
$$;

create or replace function public.purge_expired_data()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  cutoff timestamptz := clock_timestamp();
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

  result := jsonb_build_object('status', 'success',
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
