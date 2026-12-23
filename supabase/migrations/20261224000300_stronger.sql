-- Stronger: history that's exact about who was there, saving that can safely be repeated, and deleted things that stay deleted.
-- Run it after the first two. It adds to them and changes nothing that people have saved.

-- ---------- who was there ----------

-- A visit's "since" reaches back to the oldest message somebody was shown when they came in, because that's what they
-- may read later. Whether two people met is another question. For that it counts when each of them really came.
alter table app.visits add column came_at timestamptz;
update app.visits set came_at = since;
alter table app.visits alter column came_at set not null;

/* The people who were in the room while this person was. */
create or replace function app.company(p_uid uuid, p_room uuid) returns setof app.profiles language sql stable set search_path = '' as $$
  select x.* from app.profiles x where x.id in (
    select b.user_id from app.visits a join app.visits b on b.room_id = a.room_id and b.came_at <= a.last_at and a.came_at <= b.last_at
    where a.room_id = p_room and a.user_id = p_uid)
$$;

-- ---------- deleted messages ----------

-- Messages that were deleted: only their random ids, for 31 days. The live servers take them out of rooms, also out of
-- rooms that were asleep, and a copy that arrives late is turned away.
create table app.removed (
  id text primary key check (char_length(id) <= 40),
  at timestamptz not null default now()
);
create index removed_at on app.removed (at desc);
alter table app.removed enable row level security;
revoke all on app.removed from public, anon, authenticated;
insert into app.removed (id) select distinct left(x, 40) from app.settings s, jsonb_array_elements_text(s.value::jsonb) x where s.name = 'removed' and x is not null;
delete from app.settings where name = 'removed';

/* Deletes a message for everyone. The live server hears about it the next time it saves, and takes it out of the room as well. */
create or replace function app.unsay(p_id text) returns void language plpgsql set search_path = '' as $$
begin
  insert into app.removed (id) values (p_id) on conflict do nothing;
  delete from app.messages where id = p_id;
end $$;

-- ---------- reports ----------

-- The live server names every report. When an answer gets lost and it sends the same one again, it stays one report.
alter table app.reports add column ref text unique check (char_length(ref) <= 40);

/* Saves a report, with a copy of the message it's about. */
create or replace function app.add_report(p_reporter uuid, p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare v_about app.profiles; v_room app.rooms; v_kind text := p ->> 'kind'; v_reason text := p ->> 'reason'; v_ref text := left(p ->> 'ref', 40);
begin
  if v_kind not in ('message', 'person', 'room') then return app.no('bad', 'That can’t be reported.'); end if;
  if exists (select 1 from app.reports where ref = v_ref) then return jsonb_build_object('ok', true); end if;
  if v_reason is null or v_reason not in ('spam', 'rude', 'hate', 'sexual', 'child', 'violence', 'other') then v_reason := 'other'; end if;
  select * into v_about from app.find(p ->> 'about');
  select * into v_room from app.rooms where id = app.uuid(p ->> 'room');
  if (select count(*) from app.reports where reporter = p_reporter and at > now() - interval '1 day') >= 40 then return app.no('slow_down', 'You’ve sent a lot of reports today. We’ll look at those first.'); end if;
  insert into app.reports (ref, reporter, about, about_username, kind, reason, note, room_id, room_code, room_name, message_id, message, context)
    values (v_ref, p_reporter, v_about.id, coalesce(v_about.username, ''), v_kind, v_reason, left(btrim(coalesce(p ->> 'note', '')), 500), v_room.id, coalesce(v_room.code, ''), coalesce(v_room.name, ''),
      left(p ->> 'message_id', 40), left(p ->> 'message', 1000), case when pg_column_size(p -> 'context') < 20000 then p -> 'context' end)
    on conflict (ref) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- the live server's door ----------

/* Saves what happened in rooms since the last call. Sending the same batch twice changes nothing.
   Answers with the people who may not be in a room any more (suspended, or their account is gone), and with the messages
   and accounts that were deleted. "heard" says how far the live server has already heard about those: it sends back the
   one from its last answer, so nothing is told over and over. One that has just started ("start") hears all of it. */
create or replace function app.record(p_key text, p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_at timestamptz := coalesce(app.ts(p -> 'at'), now());
  -- A minute further back, for a deletion that had begun but wasn't finished yet the last time.
  v_heard timestamptz := case when p ->> 'start' = 'true' then '-infinity' else coalesce(app.ts(p -> 'heard') - interval '1 minute', now() - interval '2 days') end;
  v_out jsonb;
  r jsonb; x jsonb; v_room uuid; v_uid uuid; v_since timestamptz; v_came timestamptz; v_now timestamptz;
begin
  if p_key is null or not exists (select 1 from app.keys where name = 'live' and hash = app.hash(p_key)) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p -> 'rooms', '[]')) loop
    v_room := app.uuid(r ->> 'id');
    continue when v_room is null;
    v_now := coalesce(app.ts(r -> 'at'), v_at); -- the room's own clock, which can be a moment ahead
    insert into app.rooms as t (id, code, name, owner, public, created_at, last_at, ended_at)
      values (v_room, left(r ->> 'code', 12), left(coalesce(r ->> 'name', ''), 60), (select id from app.profiles where id = app.uuid(r ->> 'owner')), coalesce((r ->> 'public')::boolean, false),
        coalesce(app.ts(r -> 'created'), v_now), v_now, app.ts(r -> 'ended'))
      on conflict (id) do update set name = excluded.name, owner = coalesce(excluded.owner, t.owner), public = excluded.public, last_at = greatest(t.last_at, excluded.last_at), ended_at = coalesce(excluded.ended_at, t.ended_at);

    -- Who came in. Coming back within two minutes, or before the last visit's end, continues that visit.
    for x in select * from jsonb_array_elements(coalesce(r -> 'entered', '[]')) loop
      v_uid := app.uuid(x ->> 'u');
      v_since := coalesce(app.ts(x -> 'since'), v_now);
      v_came := coalesce(app.ts(x -> 'at'), v_now);
      continue when not exists (select 1 from app.profiles where id = v_uid);
      update app.visits v set last_at = greatest(v.last_at, v_came)
        where v.room_id = v_room and v.user_id = v_uid and v.last_at + interval '2 minutes' >= v_since
          and v.since = (select max(w.since) from app.visits w where w.room_id = v_room and w.user_id = v_uid);
      if not found then
        insert into app.visits (room_id, user_id, since, came_at, last_at) values (v_room, v_uid, v_since, v_came, greatest(v_since, v_came)) on conflict do nothing;
      end if;
      update app.profiles set seen_at = now() where id = v_uid and seen_at < now() - interval '1 minute';
    end loop;
    -- Who left, and when; who is still there.
    update app.visits v set last_at = greatest(v.last_at, app.ts(l.e -> 'at')) from jsonb_array_elements(coalesce(r -> 'left', '[]')) l (e)
      where v.room_id = v_room and v.user_id = app.uuid(l.e ->> 'u') and app.ts(l.e -> 'at') is not null
        and v.since = (select max(w.since) from app.visits w where w.room_id = v_room and w.user_id = v.user_id);
    update app.visits v set last_at = greatest(v.last_at, v_now) from jsonb_array_elements_text(coalesce(r -> 'here', '[]')) h (u)
      where v.room_id = v_room and v.user_id = app.uuid(h.u)
        and v.since = (select max(w.since) from app.visits w where w.room_id = v_room and w.user_id = v.user_id);

    -- Deleted first, so a message can't slip back in with this batch or a later one.
    insert into app.removed (id) select distinct left(q.id, 40) from jsonb_array_elements_text(coalesce(r -> 'removed', '[]')) q (id) where coalesce(q.id, '') <> '' on conflict do nothing;
    delete from app.messages where room_id = v_room and id in (select jsonb_array_elements_text(coalesce(r -> 'removed', '[]')));
    insert into app.messages (id, room_id, user_id, at, text, reply_to, pin, reactions)
      select left(m ->> 'id', 40), v_room, a.id, coalesce(app.ts(m -> 'at'), v_now), left(m ->> 'text', 1000), left(m ->> 're', 40), nullif(m -> 'pin', 'null'), nullif(m -> 'reactions', 'null')
      from jsonb_array_elements(coalesce(r -> 'messages', '[]')) m join app.profiles a on a.id = app.uuid(m ->> 'u')
      where coalesce(m ->> 'id', '') <> '' and coalesce(m ->> 'text', '') <> '' and not exists (select 1 from app.removed d where d.id = left(m ->> 'id', 40))
      on conflict (id) do nothing;
    update app.messages t set reactions = nullif(e.value, '{}') from jsonb_each(coalesce(r -> 'reactions', '{}')) e where t.id = e.key and t.room_id = v_room;

    insert into app.plays (id, room_id, user_id, at, song)
      select left(s ->> 'id', 40), v_room, (select id from app.profiles where id = app.uuid(s ->> 'u')), coalesce(app.ts(s -> 'at'), v_now), s -> 'song'
      from jsonb_array_elements(coalesce(r -> 'plays', '[]')) s
      where coalesce(s ->> 'id', '') <> '' and jsonb_typeof(s -> 'song') = 'object' and pg_column_size(s -> 'song') < 8000
      on conflict (id) do nothing;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p -> 'reports', '[]')) loop
    v_uid := app.uuid(x ->> 'by');
    if exists (select 1 from app.profiles where id = v_uid) then perform app.add_report(v_uid, x); end if;
  end loop;

  select coalesce(jsonb_agg(distinct h.u), '[]') into v_out
    from jsonb_array_elements(coalesce(p -> 'rooms', '[]')) q (r), jsonb_array_elements_text(coalesce(q.r -> 'here', '[]')) h (u)
    where not exists (select 1 from app.profiles a where a.id = app.uuid(h.u) and a.suspended_at is null);
  return jsonb_build_object('ok', true, 'out', v_out, 'heard', app.ms(now()),
    'removed', (select coalesce(jsonb_agg(d.id), '[]') from (select id from app.removed where at > v_heard order by at desc, id desc limit 2000) d),
    'gone', (select coalesce(jsonb_agg(g.user_id), '[]') from (select user_id from app.gone where at > greatest(v_heard, now() - interval '31 days') order by at desc limit 2000) g));
end $$;

-- ---------- one year, then it's gone ----------

create or replace function app.clean() returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from app.messages where at < now() - interval '1 year';
  delete from app.plays where at < now() - interval '1 year';
  delete from app.visits where last_at < now() - interval '1 year';
  -- A room nobody has in their history any more goes too, with its chat.
  delete from app.rooms r where r.last_at < now() - interval '1 year' or (r.last_at < now() - interval '1 day' and not exists (select 1 from app.visits v where v.room_id = r.id));
  delete from app.reports where at < now() - interval '1 year';
  delete from app.decisions where at < now() - interval '1 year';
  delete from app.tries where at < now() - interval '1 day';
  delete from app.gone where at < now() - interval '31 days';
  delete from app.removed where at < now() - interval '31 days';
end $$;
