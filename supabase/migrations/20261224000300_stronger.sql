-- Stronger: history that's exact about who was there, saving that can safely be repeated, deleted things that stay
-- deleted, and limits that one person can't use to shut everyone else out.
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

-- ---------- reading history ----------

/* When somebody was in a room (or in every room), as stretches of time that don't overlap, however often they came back and on
   however many devices. What they can read later is what was said in them; app.saw says the same about a single message. */
create function app.stays(p_uid uuid, p_room uuid) returns table (room_id uuid, since timestamptz, last_at timestamptz) language sql stable set search_path = '' as $$
  select r.room_id, lower(t.stay), upper(t.stay)
  from (select v.room_id, range_agg(tstzrange(v.since, v.last_at, '[]')) as stays from app.visits v
    where v.user_id = p_uid and v.since <= v.last_at and (p_room is null or v.room_id = p_room) group by v.room_id) r, unnest(r.stays) t (stay)
$$;

/* A page of old messages, newest first. It goes back stay by stay, and stops when nothing newer can come any more: a page costs
   the same whether somebody has a hundred messages to look back on or a hundred thousand. */
create or replace function app.history_chat(p_uid uuid, p jsonb) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_before timestamptz := app.ts(p -> 'before');
  v_like text := case when coalesce(p ->> 'q', '') <> '' then '%' || regexp_replace(left(p ->> 'q', 60), '([\\%_])', '\\\1', 'g') || '%' end;
  v_page app.messages[] := array[]::app.messages[];
  v record;
begin
  for v in select * from app.stays(p_uid, app.uuid(p ->> 'room')) s where s.since <= coalesce(v_before, 'infinity') order by s.last_at desc loop
    exit when cardinality(v_page) = 60 and v_page[60].at > v.last_at;
    v_page := array(select y.x from (
        select x from unnest(v_page) x
        union all
        (select m from app.messages m where m.room_id = v.room_id and m.at between v.since and least(v.last_at, v_before)
          and (v_before is null or (m.at, m.id) < (v_before, coalesce(p ->> 'before_id', '')))
          and (v_like is null or m.text ilike v_like)
          and not exists (select 1 from app.blocks b where b.user_id = p_uid and b.blocked = m.user_id)
          order by m.at desc, m.id desc limit 60)) y (x)
      order by (y.x).at desc, (y.x).id desc limit 60);
  end loop;
  return (select jsonb_build_object('ok', true, 'more', count(*) = 60, 'messages', coalesce(jsonb_agg(app.message(m, a)
      || jsonb_build_object('mine', a.id = p_uid, 'room', m.room_id, 'roomName', r.name) order by m.at desc, m.id desc), '[]'))
    from unnest(v_page) m join app.profiles a on a.id = m.user_id join app.rooms r on r.id = m.room_id);
end $$;

/* The same for songs. */
create or replace function app.history_songs(p_uid uuid, p jsonb) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_before timestamptz := app.ts(p -> 'before');
  v_like text := case when coalesce(p ->> 'q', '') <> '' then '%' || regexp_replace(left(p ->> 'q', 60), '([\\%_])', '\\\1', 'g') || '%' end;
  v_page app.plays[] := array[]::app.plays[];
  v record;
begin
  for v in select * from app.stays(p_uid, app.uuid(p ->> 'room')) t where t.since <= coalesce(v_before, 'infinity') order by t.last_at desc loop
    exit when cardinality(v_page) = 60 and v_page[60].at > v.last_at;
    v_page := array(select y.x from (
        select x from unnest(v_page) x
        union all
        (select s from app.plays s where s.room_id = v.room_id and s.at between v.since and least(v.last_at, v_before)
          and (v_before is null or (s.at, s.id) < (v_before, coalesce(p ->> 'before_id', '')))
          and (v_like is null or (s.song ->> 'title') || ' ' || coalesce(s.song ->> 'author', '') ilike v_like)
          order by s.at desc, s.id desc limit 60)) y (x)
      order by (y.x).at desc, (y.x).id desc limit 60);
  end loop;
  return (select jsonb_build_object('ok', true, 'more', count(*) = 60, 'songs', coalesce(jsonb_agg(app.play(s)
      || jsonb_build_object('room', s.room_id, 'roomName', r.name) order by s.at desc, s.id desc), '[]'))
    from unnest(v_page) s join app.rooms r on r.id = s.room_id);
end $$;

-- Postgres compiles a query first when it expects a lot of work. These are all small, so that took longer than the work itself:
-- the owner's numbers came after 1.3 seconds instead of 0.1 (with a million messages).
alter function app.api(text, jsonb) set jit = off;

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

-- ---------- limits that count the right person ----------

/* An address, as who it stands for. With IPv6 everyone gets a whole block of addresses (a /64) to use, so the block is the visitor. */
create function app.place(p_ip text) returns text language plpgsql immutable set search_path = '' as $$
declare v_ip inet;
begin
  v_ip := regexp_replace(lower(btrim(p_ip)), '^::ffff:(?=[0-9.]+$)', '')::inet;
  return coalesce(case when family(v_ip) = 6 then host(network(set_masklen(v_ip, 64))) else host(v_ip) end, 'unknown');
exception when others then return 'unknown';
end $$;
/* Where a request comes from. Cloudflare, which stands in front of Supabase, writes cf-connecting-ip itself. Anyone can
   put what they like at the start of x-forwarded-for; only its end is added on the way here. */
create function app.caller() returns text language sql stable set search_path = '' as $$
  select app.place(coalesce(nullif(h ->> 'cf-connecting-ip', ''), (regexp_match(h ->> 'x-forwarded-for', '([^,]+)$'))[1]))
  from (select coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb) x (h)
$$;

/* The sign-up function's own steps. */
create or replace function app.account(p_action text, p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_username text := coalesce(p ->> 'username', '');
  v_ip text := app.place(p ->> 'ip');
  v_owner boolean := false;
  v_person app.profiles;
  v_hash text;
begin
  case p_action
  when 'signup.check' then
    if v_username !~ '^[A-Za-z0-9][A-Za-z0-9._]{1,18}[A-Za-z0-9]$' or v_username ~ '[._]{2}' then
      return app.no('bad_id', 'A user ID has 3 to 20 letters, numbers, dots or underscores.');
    end if;
    -- The owner's user ID is kept until they claim it with the code they were given.
    if lower(v_username) = app.setting('owner_id') and exists (select 1 from app.keys where name = 'owner') then
      if coalesce(p ->> 'owner_code', '') = '' then return app.no('owner', 'This user ID is kept for Humtaal’s owner. Enter the owner code.'); end if;
      if not app.allow('owner', v_ip, 20, '1 hour') then return app.no('slow_down', 'Too many tries. Wait an hour and try again.'); end if;
      select hash into v_hash from app.keys where name = 'owner';
      if v_hash <> app.hash(upper(regexp_replace(p ->> 'owner_code', '[^A-Za-z0-9]', '', 'g'))) then return app.no('owner', 'That owner code isn’t right.'); end if;
      v_owner := true;
    elsif app.kept(v_username) or app.rude_id(v_username) then
      return app.no('taken', 'That user ID can’t be used. Try another.');
    end if;
    if (app.find(v_username)).id is not null then return app.no('taken', 'That user ID is taken. Try another.'); end if;
    -- Generous, because a whole class can share one address.
    if not app.allow('signup', v_ip, 80, '1 hour') or not app.allow('signup.day', v_ip, 300, '1 day') then
      return app.no('slow_down', 'A lot of people are signing up from here. Try again in an hour.');
    end if;
    -- Everyone together: only accounts that were really made count. Tries that lead nowhere can't close the door for others.
    if not v_owner and (select count(*) from app.profiles where created_at > now() - interval '1 day') >= 3000 then
      return app.no('slow_down', 'A lot of people signed up today. Try again tomorrow.');
    end if;
    return jsonb_build_object('ok', true, 'admin', v_owner);

  when 'signup.done' then
    select * into v_person from app.profiles where id = app.uuid(p ->> 'id');
    if v_person.id is null then return app.no('gone', 'That account doesn’t exist.'); end if;
    update app.profiles set name = case when app.rude(p ->> 'name') then name else coalesce(nullif(app.line(p ->> 'name', 24), ''), name) end, face = app.line(p ->> 'face', 16) where id = v_person.id;
    if v_person.admin then delete from app.keys where name = 'owner'; end if;
    return jsonb_build_object('ok', true, 'recovery', app.new_code(v_person.id));

  when 'recover.check' then
    -- Counted by who is trying, not by whose account it is: otherwise a stranger's guesses would lock the real person out.
    -- A code has 80 random bits, so guessing from many addresses leads nowhere either.
    if not app.allow('recover', v_ip, 60, '1 hour') or not app.allow('recover', v_ip || ' ' || lower(v_username), 12, '1 hour') then
      return app.no('slow_down', 'Too many tries. Wait an hour and try again.');
    end if;
    select * into v_person from app.find(v_username);
    select code_hash into v_hash from app.recovery where user_id = v_person.id;
    if v_hash is null or v_hash <> app.hash(upper(regexp_replace(coalesce(p ->> 'code', ''), '[^A-Za-z0-9]', '', 'g'))) then
      return app.no('wrong', 'That user ID and recovery code don’t belong together.');
    end if;
    return jsonb_build_object('ok', true, 'id', v_person.id);

  when 'recover.done' then
    select * into v_person from app.profiles where id = app.uuid(p ->> 'id');
    if v_person.id is null then return app.no('gone', 'That account doesn’t exist.'); end if;
    delete from auth.sessions where user_id = v_person.id; -- whoever was signed in elsewhere has to know the new password
    return jsonb_build_object('ok', true, 'recovery', app.new_code(v_person.id));
  else
    return app.no('unknown', 'Unknown step.');
  end case;
end $$;

/* The contact page: anyone may write to the person who runs this, with or without an account. It lands with the reports. */
create or replace function app.contact(p_uid uuid, p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_text text := left(btrim(coalesce(p ->> 'text', '')), 2000);
  v_ok boolean;
begin
  if char_length(v_text) < 5 then return app.no('short', 'Write a little more, so it’s clear what you need.'); end if;
  -- With an account, it's counted by account. Everyone else shares a daily total, which a flood can use up; people with an account can still write then.
  if p_uid is not null then v_ok := app.allow('contact', 'account ' || p_uid, 10, '1 day');
  else v_ok := app.allow('contact', app.caller(), 10, '1 day') and app.allow('contact', 'everyone', 300, '1 day'); end if;
  if not v_ok then return app.no('slow_down', 'That’s a lot of messages today. Try again tomorrow.'); end if;
  insert into app.reports (reporter, kind, reason, message, note) values ((select id from app.profiles where id = p_uid), 'contact', 'other', v_text, app.line(p ->> 'reply', 120));
  return jsonb_build_object('ok', true);
end $$;

-- ---------- the live server's door ----------

/* Saves what happened in rooms since the last call. Sending the same batch twice changes nothing, and one that comes late
   (what a server couldn't save any more before it died) is put where it belongs: "came" says which visit is meant.
   Answers with the people who may not be in a room any more (suspended, or their account is gone), and with the messages
   and accounts that were deleted. "heard" says how far the live server has already heard about those: it sends back the
   one from its last answer, so nothing is told over and over. One that has just started ("start") hears all of it. */
create or replace function app.record(p_key text, p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_at timestamptz := coalesce(app.ts(p -> 'at'), now());
  -- A minute further back, for a deletion that had begun but wasn't finished yet the last time.
  v_heard timestamptz := case when p ->> 'start' = 'true' then '-infinity' else coalesce(app.ts(p -> 'heard') - interval '1 minute', now() - interval '2 days') end;
  v_out jsonb;
  r jsonb; x jsonb; v_room uuid; v_uid uuid; v_since timestamptz; v_came timestamptz; v_now timestamptz; v_late boolean;
begin
  if p_key is null or not exists (select 1 from app.keys where name = 'live' and hash = app.hash(p_key)) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  -- Always in the same order, so that two servers saving the same rooms never wait for each other.
  for r in select e from jsonb_array_elements(coalesce(p -> 'rooms', '[]')) e order by e ->> 'id' loop
    v_room := app.uuid(r ->> 'id');
    continue when v_room is null;
    v_now := coalesce(app.ts(r -> 'at'), v_at); -- the room's own clock, which can be a moment ahead
    v_late := exists (select 1 from app.rooms where id = v_room and last_at > v_now);
    insert into app.rooms as t (id, code, name, owner, public, created_at, last_at, ended_at)
      values (v_room, left(r ->> 'code', 12), left(coalesce(r ->> 'name', ''), 60), (select id from app.profiles where id = app.uuid(r ->> 'owner')), coalesce((r ->> 'public')::boolean, false),
        coalesce(app.ts(r -> 'created'), v_now), v_now, app.ts(r -> 'ended'))
      on conflict (id) do update set name = case when v_late then t.name else excluded.name end, public = case when v_late then t.public else excluded.public end,
        owner = case when v_late then coalesce(t.owner, excluded.owner) else coalesce(excluded.owner, t.owner) end, last_at = greatest(t.last_at, excluded.last_at), ended_at = coalesce(excluded.ended_at, t.ended_at);

    -- Who came in. Coming back within two minutes, or before the last visit's end, continues that visit.
    for x in select * from jsonb_array_elements(coalesce(r -> 'entered', '[]')) loop
      v_uid := app.uuid(x ->> 'u');
      v_since := coalesce(app.ts(x -> 'since'), v_now);
      v_came := coalesce(app.ts(x -> 'at'), v_now);
      continue when not exists (select 1 from app.profiles where id = v_uid);
      update app.visits v set last_at = greatest(v.last_at, v_came)
        where v.room_id = v_room and v.user_id = v_uid and v.last_at + interval '2 minutes' >= v_since
          and v.came_at = (select max(w.came_at) from app.visits w where w.room_id = v_room and w.user_id = v_uid and w.came_at <= v_came);
      if not found then
        insert into app.visits as t (room_id, user_id, since, came_at, last_at) values (v_room, v_uid, v_since, v_came, greatest(v_since, v_came))
          on conflict (room_id, user_id, since) do update set came_at = least(t.came_at, excluded.came_at), last_at = greatest(t.last_at, excluded.last_at);
      end if;
    end loop;
    -- Who left, and when; who is still there. Only the visit they came for grows: when that's gone (someone deleted this room
    -- from their history while they were in it), it stays gone.
    update app.visits v set last_at = e.until from (
        select w.user_id, w.since, max(s.until) as until
        from (select app.uuid(l ->> 'u') as u, app.ts(l -> 'came') as came, app.ts(l -> 'at') as until from jsonb_array_elements(coalesce(r -> 'left', '[]')) l
          union all select app.uuid(h ->> 'u'), app.ts(h -> 'came'), v_now from jsonb_array_elements(coalesce(r -> 'here', '[]')) h) s
        join app.visits w on w.room_id = v_room and w.user_id = s.u and s.came between w.came_at and w.last_at
        group by w.user_id, w.since) e
      where v.room_id = v_room and v.user_id = e.user_id and v.since = e.since and v.last_at < e.until;

    -- Deleted first, so a message can't slip back in with this batch or a later one.
    insert into app.removed (id) select distinct left(q.id, 40) from jsonb_array_elements_text(coalesce(r -> 'removed', '[]')) q (id) where coalesce(q.id, '') <> '' on conflict do nothing;
    delete from app.messages where room_id = v_room and id in (select jsonb_array_elements_text(coalesce(r -> 'removed', '[]')));
    insert into app.messages (id, room_id, user_id, at, text, reply_to, pin, reactions)
      select left(m ->> 'id', 40), v_room, a.id, coalesce(app.ts(m -> 'at'), v_now), left(m ->> 'text', 1000), left(m ->> 're', 40), nullif(m -> 'pin', 'null'), nullif(m -> 'reactions', 'null')
      from jsonb_array_elements(coalesce(r -> 'messages', '[]')) m join app.profiles a on a.id = app.uuid(m ->> 'u')
      where coalesce(m ->> 'id', '') <> '' and coalesce(m ->> 'text', '') <> '' and not exists (select 1 from app.removed d where d.id = left(m ->> 'id', 40))
      on conflict (id) do nothing;
    update app.messages t set reactions = nullif(e.value, '{}') from jsonb_each(coalesce(r -> 'reactions', '{}')) e where t.id = e.key and t.room_id = v_room and (not v_late or t.reactions is null);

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
  update app.profiles set seen_at = now() where id in (
    select a.id from app.profiles a where a.seen_at < now() - interval '1 minute'
      and a.id in (select app.uuid(e ->> 'u') from jsonb_array_elements(coalesce(p -> 'rooms', '[]')) q (r), jsonb_array_elements(coalesce(q.r -> 'entered', '[]')) e)
    for no key update skip locked); -- if someone else is just noting the same, that will do

  select coalesce(jsonb_agg(distinct h.e ->> 'u'), '[]') into v_out
    from jsonb_array_elements(coalesce(p -> 'rooms', '[]')) q (r), jsonb_array_elements(coalesce(q.r -> 'here', '[]')) h (e)
    where not exists (select 1 from app.profiles a where a.id = app.uuid(h.e ->> 'u') and a.suspended_at is null);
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

-- ---------- who may do what ----------

-- Postgres lets everyone run a new function. These three are only for the functions behind the doors.
revoke all on function app.stays(uuid, uuid), app.place(text), app.caller() from public, anon, authenticated;
