begin;

create type public.training_mark as enum ('good', 'partly', 'poor');
create type public.training_result as enum ('shahadah', 'needs_time');

create table public.training_sessions (
  id uuid primary key default gen_random_uuid(),
  volunteer_id uuid not null references public.profiles(id) on delete cascade,
  language text not null check (language in ('en', 'ur')),
  status text not null default 'assigned' check (status in ('assigned', 'active', 'completed')),
  topics smallint[] check (cardinality(topics) = 3),
  score smallint not null default 0 check (score between 0 and 24),
  result public.training_result,
  created_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  check ((status = 'assigned') = (started_at is null)),
  check ((status = 'assigned') = (topics is null)),
  check ((status = 'completed') = (completed_at is not null)),
  check ((status = 'completed') = (result is not null))
);

create unique index training_sessions_one_open on public.training_sessions (volunteer_id)
  where status <> 'completed';
create index training_sessions_volunteer on public.training_sessions (volunteer_id, created_at desc);
create index training_sessions_created on public.training_sessions (created_at desc, id desc);

create table public.training_messages (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.training_sessions(id) on delete cascade,
  sender text not null check (sender in ('bot', 'volunteer')),
  content text not null check (content ~ '[^[:space:]]'
    and char_length(content) <= case sender when 'bot' then 4000 else 2000 end),
  -- Bot messages: the saved question this message asks. follow_up 0 is the main question.
  question_id smallint,
  follow_up smallint check (follow_up between 0 and 3),
  -- Volunteer messages: self_mark opens manual marking after the AI fails.
  self_mark boolean not null default false,
  mark public.training_mark,
  marked_by text check (marked_by in ('ai', 'volunteer')),
  created_at timestamptz not null default clock_timestamp(),
  check ((question_id is null) = (follow_up is null)),
  check (sender = 'bot' or question_id is null),
  check (sender = 'volunteer' or (mark is null and not self_mark)),
  check ((mark is null) = (marked_by is null)),
  check (marked_by is distinct from 'volunteer' or self_mark)
);

create index training_messages_session on public.training_messages (session_id, id);
create unique index training_messages_one_unmarked on public.training_messages (session_id)
  where sender = 'volunteer' and mark is null;

alter table public.training_sessions enable row level security;
alter table public.training_messages enable row level security;
revoke all on public.training_sessions, public.training_messages
  from public, anon, authenticated, service_role;

-- Marks and score stay hidden from the volunteer until the practice ends.
create function private.training_payload(p_session public.training_sessions, p_show_marks boolean)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_session.id, 'language', p_session.language, 'status', p_session.status,
    'score', case when p_show_marks then p_session.score end, 'result', p_session.result,
    'answers', (select count(*) from public.training_messages m
      where m.session_id = p_session.id and m.sender = 'volunteer'),
    'created_at', p_session.created_at, 'started_at', p_session.started_at,
    'completed_at', p_session.completed_at
  );
$$;

create function public.get_my_training()
returns setof jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('volunteer');
  return query
    select private.training_payload(s, s.status = 'completed') from public.training_sessions s
    where s.volunteer_id = auth.uid()
    order by s.created_at desc, s.id desc limit 50;
end;
$$;

create function public.get_training_session(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  training public.training_sessions;
  is_admin boolean;
  show_marks boolean;
begin
  is_admin := exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
  if not is_admin then perform private.require_role('volunteer'); end if;
  select * into training from public.training_sessions
  where id = p_session_id and (is_admin or volunteer_id = auth.uid());
  if not found then return null; end if;
  show_marks := is_admin or training.status = 'completed';
  return private.training_payload(training, show_marks) || jsonb_build_object(
    'volunteer_public_id', (select public_id from public.profiles where id = training.volunteer_id),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'sender', m.sender, 'content', m.content, 'created_at', m.created_at,
        'question_id', m.question_id, 'follow_up', m.follow_up,
        'needs_self_mark', m.self_mark and m.mark is null,
        'mark', case when show_marks then m.mark end,
        'marked_by', case when show_marks then m.marked_by end
      ) order by m.id) from public.training_messages m where m.session_id = training.id
    ), '[]'::jsonb));
end;
$$;

-- Assigns one private practice chat to each volunteer. Volunteers with an
-- unfinished practice, or who are not approved, are reported as skipped.
create function public.admin_assign_training(p_volunteer_ids uuid[], p_language text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  requested uuid[];
  assigned uuid[];
begin
  perform private.require_role('admin');
  if p_language is null or p_language not in ('en', 'ur') then raise exception 'Unsupported language'; end if;
  select array_agg(distinct v order by v) into requested from unnest(p_volunteer_ids) v where v is not null;
  if requested is null or cardinality(requested) > 500 then raise exception 'Choose 1 to 500 volunteers'; end if;

  with created as (
    insert into public.training_sessions (volunteer_id, language)
    select p.id, p_language from public.profiles p
    where p.id = any(requested) and p.role = 'volunteer'
      and coalesce(p.application_status, 'approved') = 'approved'
    order by p.id
    on conflict (volunteer_id) where status <> 'completed' do nothing
    returning volunteer_id
  )
  select coalesce(array_agg(volunteer_id order by volunteer_id), '{}') into assigned from created;

  return jsonb_build_object('assigned', to_jsonb(assigned),
    'skipped', (select coalesce(jsonb_agg(v order by v), '[]'::jsonb)
      from unnest(requested) v where v <> all(assigned)));
end;
$$;

create function public.admin_training_dashboard()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('admin');
  return jsonb_build_object(
    'volunteers', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'public_id', p.public_id, 'full_name', p.full_name,
        'conversation_language', p.conversation_language,
        'has_open_training', exists (select 1 from public.training_sessions s
          where s.volunteer_id = p.id and s.status <> 'completed')) order by p.public_id)
      from public.profiles p
      where p.role = 'volunteer' and coalesce(p.application_status, 'approved') = 'approved'
    ), '[]'::jsonb),
    -- ponytail: newest 200 only, add paging when practice history grows past that.
    'sessions', coalesce((
      select jsonb_agg(private.training_payload(s, true) || jsonb_build_object(
        'volunteer_id', s.volunteer_id, 'volunteer_public_id', p.public_id,
        'self_marked', (select count(*) from public.training_messages m
          where m.session_id = s.id and m.marked_by = 'volunteer')
      ) order by s.created_at desc, s.id desc)
      from (select * from public.training_sessions order by created_at desc, id desc limit 200) s
      join public.profiles p on p.id = s.volunteer_id
    ), '[]'::jsonb)
  );
end;
$$;

-- The functions below are for the training-bot Edge Function only. It checks the
-- login token first, then passes that user's ID as p_volunteer_id.
create function private.lock_training(p_session_id uuid, p_volunteer_id uuid, p_status text)
returns public.training_sessions language plpgsql security definer set search_path = ''
as $$
declare
  training public.training_sessions;
begin
  perform 1 from public.profiles where id = p_volunteer_id and role = 'volunteer'
    and coalesce(application_status, 'approved') = 'approved' for key share;
  if not found then raise exception 'Training unavailable' using errcode = '42501'; end if;
  select * into training from public.training_sessions
  where id = p_session_id and volunteer_id = p_volunteer_id for update;
  if not found then raise exception 'Training unavailable' using errcode = '42501'; end if;
  if training.status <> p_status then raise exception 'Training is not %', p_status; end if;
  return training;
end;
$$;

create function public.training_state(p_session_id uuid, p_volunteer_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('status', s.status, 'language', s.language, 'topics', to_jsonb(s.topics),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'sender', m.sender, 'content', m.content,
        'question_id', m.question_id, 'follow_up', m.follow_up,
        'self_mark', m.self_mark, 'mark', m.mark) order by m.id)
      from public.training_messages m where m.session_id = s.id
    ), '[]'::jsonb))
  from public.training_sessions s join public.profiles p on p.id = s.volunteer_id
  where s.id = p_session_id and s.volunteer_id = p_volunteer_id
    and p.role = 'volunteer' and coalesce(p.application_status, 'approved') = 'approved';
$$;

create function public.training_start(p_session_id uuid, p_volunteer_id uuid, p_topics smallint[], p_message text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_training(p_session_id, p_volunteer_id, 'assigned');
  update public.training_sessions
  set status = 'active', topics = p_topics, started_at = clock_timestamp() where id = p_session_id;
  insert into public.training_messages (session_id, sender, content, question_id, follow_up)
  values (p_session_id, 'bot', p_message, p_topics[1], 0);
end;
$$;

-- Saved before the AI is called, so an AI failure never loses the answer.
create function public.training_save_answer(p_session_id uuid, p_volunteer_id uuid, p_content text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  answer_id bigint;
begin
  perform private.lock_training(p_session_id, p_volunteer_id, 'active');
  if exists (select 1 from public.training_messages
    where session_id = p_session_id and sender = 'volunteer' and mark is null) then
    raise exception 'The last answer is not marked yet';
  end if;
  insert into public.training_messages (session_id, sender, content)
  values (p_session_id, 'volunteer', p_content) returning id into answer_id;
  return answer_id;
end;
$$;

create function public.training_allow_self_mark(p_session_id uuid, p_volunteer_id uuid, p_answer_id bigint)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_training(p_session_id, p_volunteer_id, 'active');
  update public.training_messages set self_mark = true
  where id = p_answer_id and session_id = p_session_id and sender = 'volunteer' and mark is null;
  if not found then raise exception 'Answer is already marked'; end if;
end;
$$;

-- Saves the mark, the score and the bot's reply together. A reply has either
-- the next question or a final result.
create function public.training_save_mark(
  p_session_id uuid, p_volunteer_id uuid, p_answer_id bigint, p_mark public.training_mark,
  p_marked_by text, p_score integer, p_reply text,
  p_question_id smallint default null, p_follow_up smallint default null,
  p_result public.training_result default null
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.lock_training(p_session_id, p_volunteer_id, 'active');
  if p_mark is null or p_marked_by is null then raise exception 'A mark is required'; end if;
  if (p_question_id is null) = (p_result is null) then
    raise exception 'Send the next question or a result';
  end if;
  update public.training_messages set mark = p_mark, marked_by = p_marked_by
  where id = p_answer_id and session_id = p_session_id and sender = 'volunteer' and mark is null;
  if not found then raise exception 'Answer is already marked'; end if;
  insert into public.training_messages (session_id, sender, content, question_id, follow_up)
  values (p_session_id, 'bot', p_reply, p_question_id, p_follow_up);
  update public.training_sessions set score = p_score, result = p_result,
    status = case when p_result is null then 'active' else 'completed' end,
    completed_at = case when p_result is null then null else clock_timestamp() end
  where id = p_session_id;
end;
$$;

revoke all on function
  private.training_payload(public.training_sessions, boolean), private.lock_training(uuid, uuid, text),
  public.get_my_training(), public.get_training_session(uuid),
  public.admin_assign_training(uuid[], text), public.admin_training_dashboard(),
  public.training_state(uuid, uuid), public.training_start(uuid, uuid, smallint[], text),
  public.training_save_answer(uuid, uuid, text), public.training_allow_self_mark(uuid, uuid, bigint),
  public.training_save_mark(uuid, uuid, bigint, public.training_mark, text, integer, text, smallint, smallint, public.training_result)
  from public, anon, authenticated, service_role;

grant execute on function
  public.get_my_training(), public.get_training_session(uuid),
  public.admin_assign_training(uuid[], text), public.admin_training_dashboard()
  to authenticated;

grant execute on function
  public.training_state(uuid, uuid), public.training_start(uuid, uuid, smallint[], text),
  public.training_save_answer(uuid, uuid, text), public.training_allow_self_mark(uuid, uuid, bigint),
  public.training_save_mark(uuid, uuid, bigint, public.training_mark, text, integer, text, smallint, smallint, public.training_result)
  to service_role;

commit;
