-- Humtaal's database: people, rooms, chats, songs, libraries, blocks and reports.
--
-- Passwords and sign-ins belong to Supabase Auth; none of them are kept here.
-- The tables live in the private schema "app". Row level security is on and no rule lets anyone in, so the only
-- ways to them are three doors in the public schema:
--
--   api(action, args)      what the app asks for, always as the person who is signed in
--   record(key, batch)     the live server saving what happened in rooms; it must know a secret key
--   account(action, args)  the sign-up function's own steps; only the project's secret key may call it
--
-- Every door leads to one function in "app" that checks who is asking before anything else runs.
-- Times go in and out as milliseconds since 1970, the way browsers count.

create schema if not exists app;
revoke all on schema app from public;

-- ---------- tables ----------

create table app.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9][A-Za-z0-9._]{1,18}[A-Za-z0-9]$' and username !~ '[._]{2}'),
  username_key text generated always as (lower(username)) stored unique,
  name text not null check (char_length(name) between 1 and 24),
  face text not null default '' check (char_length(face) <= 16),
  admin boolean not null default false,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  suspended_at timestamptz,
  suspended_why text not null default ''
);
create index profiles_created on app.profiles (created_at desc);

-- The way back in after a forgotten password. Only a hash of the code is kept.
create table app.recovery (
  user_id uuid primary key references app.profiles (id) on delete cascade,
  code_hash text not null,
  made_at timestamptz not null default now()
);

-- Counts sign-ups and recovery tries, so nobody can make thousands or guess codes. Addresses are kept scrambled, for a day.
create table app.tries (
  kind text not null,
  who text not null,
  at timestamptz not null default now()
);
create index tries_who on app.tries (kind, who, at);

create table app.rooms (
  id uuid primary key,
  code text not null,
  name text not null,
  owner uuid references app.profiles (id) on delete set null,
  public boolean not null default false,
  created_at timestamptz not null,
  last_at timestamptz not null,
  ended_at timestamptz
);
create index rooms_owner on app.rooms (owner);
create index rooms_last on app.rooms (last_at desc);

-- When somebody was in a room. What they can read later is what they could see then: from the oldest message they
-- were shown when they came in, to the moment they left.
create table app.visits (
  room_id uuid not null references app.rooms (id) on delete cascade,
  user_id uuid not null references app.profiles (id) on delete cascade,
  since timestamptz not null,
  last_at timestamptz not null,
  primary key (room_id, user_id, since)
);
create index visits_user on app.visits (user_id, last_at desc);

create table app.messages (
  id text primary key check (char_length(id) <= 40),
  room_id uuid not null references app.rooms (id) on delete cascade,
  user_id uuid not null references app.profiles (id) on delete cascade,
  at timestamptz not null,
  text text not null check (char_length(text) <= 1000),
  reply_to text,
  pin jsonb,
  reactions jsonb
);
create index messages_room on app.messages (room_id, at desc, id desc);
create index messages_user on app.messages (user_id);
create index messages_at on app.messages using brin (at);

create table app.plays (
  id text primary key check (char_length(id) <= 40),
  room_id uuid not null references app.rooms (id) on delete cascade,
  user_id uuid references app.profiles (id) on delete set null,
  at timestamptz not null,
  song jsonb not null
);
create index plays_room on app.plays (room_id, at desc, id desc);
create index plays_user on app.plays (user_id);
create index plays_at on app.plays using brin (at);

-- Likes, playlists, listening history and friends: one document per person, the same one the app keeps on the device.
create table app.library (
  user_id uuid primary key references app.profiles (id) on delete cascade,
  data jsonb not null,
  at timestamptz not null default now()
);

create table app.blocks (
  user_id uuid not null references app.profiles (id) on delete cascade,
  blocked uuid not null references app.profiles (id) on delete cascade,
  at timestamptz not null default now(),
  primary key (user_id, blocked),
  check (user_id <> blocked)
);
create index blocks_blocked on app.blocks (blocked);

create table app.reports (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  reporter uuid references app.profiles (id) on delete set null,
  about uuid references app.profiles (id) on delete set null,
  about_username text not null default '',
  kind text not null check (kind in ('message', 'person', 'room', 'contact')), -- contact: someone wrote through the contact page
  reason text not null check (reason in ('spam', 'rude', 'hate', 'sexual', 'child', 'violence', 'other')),
  note text not null default '',
  room_id uuid references app.rooms (id) on delete set null,
  room_code text not null default '',
  room_name text not null default '',
  message_id text,
  message text,
  context jsonb,
  outcome text,
  done_at timestamptz,
  done_by uuid references app.profiles (id) on delete set null
);
create index reports_open on app.reports (at desc) where done_at is null;
create index reports_reporter on app.reports (reporter);
create index reports_about on app.reports (about);
create index reports_room on app.reports (room_id);
create index reports_done_by on app.reports (done_by);

-- What the admin did, so there's a record of every decision.
create table app.decisions (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin uuid references app.profiles (id) on delete set null,
  what text not null,
  about text not null default '',
  why text not null default ''
);
create index decisions_admin on app.decisions (admin);

-- Accounts that were deleted: only their random ids, for 31 days, so the live server can take their last messages out
-- of rooms that are still open.
create table app.gone (
  user_id uuid primary key,
  at timestamptz not null default now()
);

-- Names of secrets and their SHA-256 hashes; the secrets themselves are never here.
create table app.keys (
  name text primary key,
  hash text not null,
  made_at timestamptz not null default now()
);
create table app.settings (
  name text primary key,
  value text not null
);
insert into app.settings values ('pepper', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- Abusive words that can't be part of a name or a user ID: the same coded list as in shared/words.js, which explains it.
-- "inside": the word also counts within a longer one.
create table app.words (
  word text primary key,
  inside boolean not null
);
insert into app.words
  select w.word, l.n = 1 from regexp_split_to_table(convert_from(decode('
YWFpZ2hhbCBhaWdoYWwgYXJzZWhvbGUgYXNzaG9sZSBiYWhhbmNob2QgYmFoZW5jaG9kIGJhbmNob2QgYmVoYW5jaG9kIGJlaGVuY2hvZCBiZW5jaG9kIGJldGljaG9kIGJoYWluY2hvZCBiaGVuY2hvZCBiaGlr
YXJjaG90IGJob3NhZCBiaG9zZGEgYmhvc2RpIGJob3NyaSBibG93am9iIGJva2FjaG9kYSBib2xpbWFnYSBjaHVkaXJiaGFpIGNodXRpeWEgY2h1dGl5ZSBjaHV0aXlvIGNodXRtYXIgY29ja3N1Y2sgY3Vtc2hv
dCBkaWNraGVhZCBkaWxkbyBmYWdnb3QgZnVjayBnYWFuZGZhdCBnYWFuZG1hcmEgZ2FuZGZhdCBnYW5kbWFyYSBnYW5nYmFuZyBoYW5kam9iIGpoYWF0dSBqaGFudHUgbGFuamFrb2Rha2EgbWFkYXJjaG9kIG1h
ZGFyY2h1dCBtYWRhcmphdCBtYWRlcmNob2QgbWFkaGVyY2hvZCBtb3RoZXJjaG9kIHBlbmNob2QgcGhlbmNob2QgcG9ybmh1YiByYW5kaWJhYXogcmFuZGlraGFuYSBzdWxlbWFnYSB0aGF5b2xpIOCkl+CkvuCk
guCkoeCkruCksOCkviDgpJfgpL7gpKPgpY3gpKHgpK7gpLDgpL4g4KSa4KWB4KSk4KS/4KSvIOCkmuClguCkpOCkv+CkryDgpKzgpLngpKjgpJrgpYvgpKYg4KSs4KS54KWH4KSo4KSa4KWL4KSmIOCkrOClh+Ck
ueCkqOCkmuCli+CkpiDgpK3gpYfgpKjgpJrgpYvgpKYg4KSt4KWL4KS44KSh4KS8IOCkreCli+CkuOCkoeClgCDgpK7gpL7gpKbgpLDgpJrgpYvgpKQg4KSu4KS+4KSm4KSw4KSa4KWL4KSmCmJhbmNob3QgYmFz
dGFyZCBiYXN0YXJkcyBiaGFkdmEgYmhhZHZlIGJoYWR3YSBiaGFkd2UgYmhhZHdpIGJpdGNoIGJpdGNoZXMgYnNkayBjaGluayBjaGlua2kgY2hpbmtzIGNoaW5reSBjaG9kdSBjaG9vdCBjaHVkYWkgY2h1ZHdh
IGNodXQgY2h1dXQgY3VtIGN1bnQgY3VudHMgZ2FhbmQgZ2FhbmR1IGdhbmQgZ2FuZHUgZ29vayBnb29rcyBoYXJhbXphZGEgaGFyYW16YWRlIGhhcmFtemFkaSBqaGFhbnQgamhhYXQgamhhbnQga2F0dWEga2F0
dXdhIGtoYW5raSBraGFua2lyIGtpa2Uga2lrZXMga3lzIGxhbmphIGxhdWRhIGxhdmRhIGxhdmRlIGxhd2RhIGxhd2RlIGxvZGEgbG9kdSBsb3VkYSBsdW5kIG1hbGF1biBuaWdnYSBuaWdnYXMgbmlnZ2F6IG5p
Z2dlciBuaWdnZXJzIHBha2kgcGFraXMgcG9ybiBwb3JubyBwdW5kYSBwdW5kYWkgcHVzc2llcyBwdXNzeSByYWFuZCByYW5kaSByYW5kaXlhIHJldGFyZCByZXRhcmRlZCByZXRhcmRzIHNsdXQgc2x1dHMgc2x1
dHR5IHNwaWMgc3BpY3MgdGhldmRpeWEgdGhldmlkaXlhIHRpdHMgdHJhbm5pZXMgdHJhbm55IHR3YXQgdHdhdHMgd2Fua2VyIHdhbmtlcnMgd2hvcmUgd2hvcmVzIHphdmFkeWEg4KSV4KSf4KWB4KSGIOCkl+Ck
vuCkguCkoSDgpJfgpL7gpILgpKHgpYIg4KSX4KS+4KSj4KWN4KShIOCkl+CkvuCko+CljeCkoeClgiDgpJrgpYHgpKQg4KSa4KWB4KSm4KS+4KSIIOCkmuClguCkpCDgpJ3gpL7gpIHgpJ8g4KSd4KS+4KSC4KSf
IOCkreCkoeCkteCkviDgpK3gpKHgpLXgpYcg4KSt4KSh4KS84KS14KS+IOCkreCkoeCkvOCkteClhyDgpLDgpILgpKHgpYAg4KSw4KSj4KWN4KSh4KWAIOCksuCkguCkoSDgpLLgpKPgpY3gpKEg4KSy4KS14KSh
4KS84KS+IOCksuCkteCkoeCkviDgpLLgpYvgpKHgpLzgpL4g4KSy4KWM4KSh4KS84KS+IOCksuCljOCkoeCkvOClhyDgpLLgpYzgpKHgpL4g4KSy4KWM4KSh4KWHIOCkueCksOCkvuCkruCknOCkvOCkvuCkpuCk
viDgpLngpLDgpL7gpK7gpJzgpLzgpL7gpKbgpYAg4KS54KSw4KS+4KSu4KSc4KS84KS+4KSm4KWHIOCkueCksOCkvuCkruCknOCkvuCkpuCkviDgpLngpLDgpL7gpK7gpJzgpL7gpKbgpYAg4KS54KSw4KS+4KSu
4KSc4KS+4KSm4KWHCmhhbmcgeW91cnNlbGZ8a2lsbCB1cnNlbGZ8a2lsbCB5b3VyIHNlbGZ8a2lsbCB5b3Vyc2VsZg==', 'base64'), 'UTF8'), E'\n') with ordinality l (line, n), regexp_split_to_table(l.line, ' ') w (word)
  where l.n < 3;

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t);
    execute format('revoke all on app.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------- small helpers ----------

create function app.ms(t timestamptz) returns bigint language sql immutable set search_path = '' as $$
  select round(extract(epoch from t) * 1000)::bigint
$$;
create function app.ts(ms jsonb) returns timestamptz language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(ms) = 'number' then to_timestamp((ms #>> '{}')::numeric::double precision / 1000) end
$$;
create function app.hash(t text) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(t, 'UTF8')), 'hex')
$$;
create function app.no(p_reason text, p_error text) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('ok', false, 'reason', p_reason, 'error', p_error)
$$;
/* One line of plain text, never longer than allowed. */
create function app.line(t text, most int) returns text language sql immutable set search_path = '' as $$
  select left(btrim(regexp_replace(coalesce(t, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), most)
$$;
create function app.uuid(t text) returns uuid language sql immutable set search_path = '' as $$
  select case when t ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then t::uuid end
$$;
create function app.setting(p_name text) returns text language sql stable set search_path = '' as $$
  select value from app.settings where name = p_name
$$;
create function app.person(p app.profiles) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('user', p.username, 'name', p.name, 'face', p.face)
$$;
create function app.find(p_username text) returns app.profiles language sql stable set search_path = '' as $$
  select * from app.profiles where username_key = lower(btrim(coalesce(p_username, '')))
$$;
/* Is there an abusive word in this name? Reads it the way shared/words.js does. */
create function app.rude(p_text text) returns boolean language sql stable set search_path = '' as $$
  with words as (
    select regexp_replace(lower(normalize(x, NFKD)), '[\u0300-\u036f\u200b-\u200f\u2060\ufeff]', '', 'g') as w
    from regexp_split_to_table(coalesce(p_text, ''), '[\s.,;:_*?"''()\[\]{}/\\|+=<>&%#~^-]+') x
  ), read as (
    select regexp_replace(w, '[0-9@$!]', '', 'g') as w from words
    union select translate(regexp_replace(w, '[2689]', '', 'g'), '013457@$!', 'oieastasi') from words
  ), tidy as (
    select w from read
    union select regexp_replace(w, '(.)\1{2,}', '\1', 'g') from read
    union select regexp_replace(w, '(.)\1{2,}', '\1\1', 'g') from read
    union select regexp_replace(regexp_replace(w, '(.)\1{2,}', '\1', 'g'), '([aeiou])\1', '\1', 'g') from read
  )
  select exists (select 1 from tidy t join app.words b on t.w = b.word or (b.inside and position(b.word in t.w) > 0))
$$;
/* A user ID has no spaces, so its parts are also read as one word. */
create function app.rude_id(p_username text) returns boolean language sql stable set search_path = '' as $$
  select app.rude(regexp_replace(p_username, '[._0-9]+', ' ', 'g')) or app.rude(regexp_replace(p_username, '[._]', '', 'g'))
$$;
/* Notes a try and says whether there have been too many. */
create function app.allow(p_kind text, p_who text, p_most int, p_within interval) returns boolean language plpgsql set search_path = '' as $$
declare v_who text := app.hash(app.setting('pepper') || p_who); v_n int;
begin
  select count(*) into v_n from app.tries where kind = p_kind and who = v_who and at > now() - p_within;
  if v_n >= p_most then return false; end if;
  insert into app.tries (kind, who) values (p_kind, v_who);
  return true;
end $$;
/* Sensitive steps need a sign-in from the last ten minutes, not just an open app. */
create function app.fresh() returns boolean language sql stable set search_path = '' as $$
  select coalesce(max((m ->> 'timestamp')::numeric), 0) > extract(epoch from now()) - 600
  from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]')) m where jsonb_typeof(m) = 'object'
$$;
/* A new way back in, e.g. K7QM-2XWD-9TFA-HR4P: 80 random bits, without letters that look alike. Replaces the last one. */
create function app.new_code(p_uid uuid) returns text language plpgsql set search_path = '' as $$
declare
  v_letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8'));
  v_code text := '';
begin
  for i in 0..15 loop
    v_code := v_code || substr(v_letters, get_byte(v_bytes, i) % 32 + 1, 1) || case when i in (3, 7, 11) then '-' else '' end;
  end loop;
  insert into app.recovery (user_id, code_hash) values (p_uid, app.hash(replace(v_code, '-', '')))
    on conflict (user_id) do update set code_hash = excluded.code_hash, made_at = now();
  return v_code;
end $$;

-- ---------- making an account ----------

-- Accounts are made by the sign-up function, which marks them with their user ID. Anything else that tries to add a
-- person (Supabase's own public sign-up page, for one) is turned away. This runs at the very end of the change,
-- because Supabase Auth writes the mark a moment after the row.
create function app.on_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
declare v auth.users%rowtype; v_username text;
begin
  select * into v from auth.users where id = new.id;
  if not found then return null; end if;
  v_username := v.raw_app_meta_data ->> 'username';
  if v_username is null or v.email is distinct from lower(v_username) || '@' || app.setting('mail_domain') then
    raise exception 'Accounts are made in the app.' using errcode = '42501';
  end if;
  insert into app.profiles (id, username, name, admin)
    values (v.id, v_username, v_username, coalesce(v.raw_app_meta_data ->> 'admin' = 'true', false));
  return null;
end $$;
insert into app.settings values ('mail_domain', 'users.sumit-labs.me');
create constraint trigger humtaal_new_user after insert on auth.users
  deferrable initially deferred for each row execute function app.on_new_user();

create function app.on_gone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into app.gone (user_id) values (old.id) on conflict do nothing;
  return null;
end $$;
create trigger profile_gone after delete on app.profiles for each row execute function app.on_gone();

/* Words nobody should be able to pose as. */
create function app.kept(p_username text) returns boolean language sql immutable set search_path = '' as $$
  select regexp_replace(lower(p_username), '[._]+', '', 'g')
    ~ '^((admin|administrator|moderator|humtaal[a-z]*|support|helpdesk|official|staff|google[a-z]*|playstore)[0-9]*|mod|team|owner|root|system|security|help|everyone|all|here|null|undefined|guest|you|deleted)$'
$$;

/* The sign-up function's own steps. */
create function app.account(p_action text, p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_username text := coalesce(p ->> 'username', '');
  v_ip text := coalesce(nullif(p ->> 'ip', ''), 'unknown');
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
      if not app.allow('owner', 'owner', 20, '1 hour') then return app.no('slow_down', 'Too many tries. Wait an hour and try again.'); end if;
      select hash into v_hash from app.keys where name = 'owner';
      if v_hash <> app.hash(upper(regexp_replace(p ->> 'owner_code', '[^A-Za-z0-9]', '', 'g'))) then return app.no('owner', 'That owner code isn’t right.'); end if;
      v_owner := true;
    elsif app.kept(v_username) or app.rude_id(v_username) then
      return app.no('taken', 'That user ID can’t be used. Try another.');
    end if;
    if (app.find(v_username)).id is not null then return app.no('taken', 'That user ID is taken. Try another.'); end if;
    -- Generous, because a whole class can share one address.
    if not app.allow('signup', v_ip, 80, '1 hour') or not app.allow('signup', 'everyone', 3000, '1 day') then
      return app.no('slow_down', 'A lot of people are signing up from here. Try again in an hour.');
    end if;
    return jsonb_build_object('ok', true, 'admin', v_owner);

  when 'signup.done' then
    select * into v_person from app.profiles where id = app.uuid(p ->> 'id');
    if v_person.id is null then return app.no('gone', 'That account doesn’t exist.'); end if;
    update app.profiles set name = case when app.rude(p ->> 'name') then name else coalesce(nullif(app.line(p ->> 'name', 24), ''), name) end, face = app.line(p ->> 'face', 16) where id = v_person.id;
    if v_person.admin then delete from app.keys where name = 'owner'; end if;
    return jsonb_build_object('ok', true, 'recovery', app.new_code(v_person.id));

  when 'recover.check' then
    if not app.allow('recover', v_ip, 60, '1 hour') or not app.allow('recover', 'id:' || lower(v_username), 12, '1 hour') then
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

-- ---------- a person's own things ----------

create function app.blocked_list(p_uid uuid) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(app.person(x) order by x.username_key), '[]')
  from app.blocks b join app.profiles x on x.id = b.blocked where b.user_id = p_uid
$$;
create function app.me(p_me app.profiles) returns jsonb language plpgsql set search_path = '' as $$
begin
  update app.profiles set seen_at = now() where id = p_me.id and seen_at < now() - interval '1 minute';
  return jsonb_build_object('ok', true, 'me', app.person(p_me) || jsonb_build_object(
    'id', p_me.id, 'admin', p_me.admin, 'since', app.ms(p_me.created_at), 'blocked', app.blocked_list(p_me.id),
    'code', (select app.ms(made_at) from app.recovery where user_id = p_me.id),
    'reports', case when p_me.admin then (select count(*) from app.reports where done_at is null) end));
end $$;

/* Could this person see what happened in that room at that moment? */
create function app.saw(p_uid uuid, p_room uuid, p_at timestamptz) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from app.visits v where v.room_id = p_room and v.user_id = p_uid and p_at between v.since and v.last_at)
$$;
/* The people who were in the room while this person was. */
create function app.company(p_uid uuid, p_room uuid) returns setof app.profiles language sql stable set search_path = '' as $$
  select x.* from app.profiles x where x.id in (
    select b.user_id from app.visits a join app.visits b on b.room_id = a.room_id and b.since <= a.last_at and a.since <= b.last_at
    where a.room_id = p_room and a.user_id = p_uid)
$$;
create function app.message(m app.messages, a app.profiles) returns jsonb language sql stable set search_path = '' as $$
  select app.person(a) || jsonb_strip_nulls(jsonb_build_object('id', m.id, 'at', app.ms(m.at), 'text', m.text, 'pin', m.pin, 'reactions', m.reactions,
    'reply', (select jsonb_build_object('name', ra.name, 'text', left(r.text, 80)) from app.messages r join app.profiles ra on ra.id = r.user_id where r.id = m.reply_to)))
$$;
create function app.play(s app.plays) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('id', s.id, 'at', app.ms(s.at), 'song', s.song, 'by', (select x.name from app.profiles x where x.id = s.user_id)))
$$;

create function app.history_rooms(p_uid uuid, p jsonb) returns jsonb language sql stable set search_path = '' as $$
  with mine as (
    select room_id, min(since) as since, max(last_at) as last_at from app.visits where user_id = p_uid group by room_id
  ), page as (
    select m.*, r.code, r.name, r.owner, r.ended_at from mine m join app.rooms r on r.id = m.room_id
    where m.last_at < coalesce(app.ts(p -> 'before'), 'infinity') order by m.last_at desc limit 20
  )
  select jsonb_build_object('ok', true, 'more', (select count(*) = 20 from page), 'rooms', coalesce(jsonb_agg(jsonb_build_object(
    'id', page.room_id, 'code', page.code, 'name', page.name, 'mine', page.owner is not distinct from p_uid, 'ended', page.ended_at is not null,
    'since', app.ms(page.since), 'last', app.ms(page.last_at),
    'people', (select coalesce(jsonb_agg(app.person(q.c)), '[]') from (select c from app.company(p_uid, page.room_id) c where c.id <> p_uid order by c.created_at limit 5) q),
    'count', (select count(*) from app.company(p_uid, page.room_id)),
    'messages', (select count(*) from app.messages m where m.room_id = page.room_id
      and exists (select 1 from app.visits v where v.room_id = m.room_id and v.user_id = p_uid and m.at between v.since and v.last_at)),
    'songs', (select count(*) from app.plays s where s.room_id = page.room_id
      and exists (select 1 from app.visits v where v.room_id = s.room_id and v.user_id = p_uid and s.at between v.since and v.last_at)),
    'art', (select coalesce(jsonb_agg(a.art), '[]') from (
      select s.song ->> 'art' as art from app.plays s where s.room_id = page.room_id and coalesce(s.song ->> 'art', '') <> ''
        and exists (select 1 from app.visits v where v.room_id = s.room_id and v.user_id = p_uid and s.at between v.since and v.last_at)
      group by s.song ->> 'art' order by max(s.at) desc limit 4) a)
  ) order by page.last_at desc), '[]')) from page
$$;
create function app.history_room(p_uid uuid, p jsonb) returns jsonb language sql stable set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('ok', true, 'room', jsonb_build_object('id', r.id, 'code', r.code, 'name', r.name, 'mine', r.owner is not distinct from p_uid, 'ended', r.ended_at is not null,
      'since', app.ms(min(v.since)), 'last', app.ms(max(v.last_at)),
      'people', (select coalesce(jsonb_agg(app.person(c) order by c.created_at), '[]') from app.company(p_uid, r.id) c)))
    from app.rooms r join app.visits v on v.room_id = r.id and v.user_id = p_uid where r.id = app.uuid(p ->> 'room') group by r.id
  ), app.no('gone', 'That room isn’t in your history any more.'))
$$;
/* Messages, newest first. With "q" it looks through every room this person was in. */
create function app.history_chat(p_uid uuid, p jsonb) returns jsonb language sql stable set search_path = '' as $$
  with page as (
    select m, a, r.name as room_name from app.messages m join app.profiles a on a.id = m.user_id join app.rooms r on r.id = m.room_id
    where m.room_id in (select v.room_id from app.visits v where v.user_id = p_uid and v.room_id = coalesce(app.uuid(p ->> 'room'), v.room_id))
      and app.saw(p_uid, m.room_id, m.at)
      and not exists (select 1 from app.blocks b where b.user_id = p_uid and b.blocked = m.user_id)
      and (app.ts(p -> 'before') is null or (m.at, m.id) < (app.ts(p -> 'before'), coalesce(p ->> 'before_id', '')))
      and (coalesce(p ->> 'q', '') = '' or m.text ilike '%' || regexp_replace(left(p ->> 'q', 60), '([\\%_])', '\\\1', 'g') || '%')
    order by m.at desc, m.id desc limit 60
  )
  select jsonb_build_object('ok', true, 'more', count(*) = 60, 'messages',
    coalesce(jsonb_agg(app.message(page.m, page.a) || jsonb_build_object('mine', (page.a).id = p_uid, 'room', (page.m).room_id, 'roomName', page.room_name) order by (page.m).at desc, (page.m).id desc), '[]')) from page
$$;
/* Songs that played while this person was there, newest first, in one room or in all of them. */
create function app.history_songs(p_uid uuid, p jsonb) returns jsonb language sql stable set search_path = '' as $$
  with page as (
    select s, r.name as room_name from app.plays s join app.rooms r on r.id = s.room_id
    where s.room_id in (select v.room_id from app.visits v where v.user_id = p_uid and v.room_id = coalesce(app.uuid(p ->> 'room'), v.room_id))
      and app.saw(p_uid, s.room_id, s.at)
      and (app.ts(p -> 'before') is null or (s.at, s.id) < (app.ts(p -> 'before'), coalesce(p ->> 'before_id', '')))
      and (coalesce(p ->> 'q', '') = '' or (s.song ->> 'title') || ' ' || coalesce(s.song ->> 'author', '') ilike '%' || regexp_replace(left(p ->> 'q', 60), '([\\%_])', '\\\1', 'g') || '%')
    order by s.at desc, s.id desc limit 60
  )
  select jsonb_build_object('ok', true, 'more', count(*) = 60, 'songs',
    coalesce(jsonb_agg(app.play(page.s) || jsonb_build_object('room', (page.s).room_id, 'roomName', page.room_name) order by (page.s).at desc, (page.s).id desc), '[]')) from page
$$;
/* Everything kept about one person, to download. */
create function app.export(p_me app.profiles) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'account', app.person(p_me) || jsonb_build_object('created', p_me.created_at, 'lastSeen', p_me.seen_at),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object('room', r.name, 'code', r.code, 'from', v.since, 'to', v.last_at) order by v.since), '[]') from app.visits v join app.rooms r on r.id = v.room_id where v.user_id = p_me.id),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('room', x.name, 'at', x.at, 'text', x.text) order by x.at), '[]') from (
      select r.name, m.at, m.text from app.messages m join app.rooms r on r.id = m.room_id where m.user_id = p_me.id order by m.at desc limit 20000) x),
    'songsYouAdded', (select coalesce(jsonb_agg(jsonb_build_object('room', x.name, 'at', x.at, 'title', x.song ->> 'title', 'by', x.song ->> 'author') order by x.at), '[]') from (
      select r.name, s.at, s.song from app.plays s join app.rooms r on r.id = s.room_id where s.user_id = p_me.id order by s.at desc limit 20000) x),
    'library', (select data from app.library where user_id = p_me.id),
    'blocked', app.blocked_list(p_me.id),
    'reportsYouSent', (select coalesce(jsonb_agg(jsonb_build_object('at', t.at, 'about', t.about_username, 'reason', t.reason, 'note', t.note) order by t.at), '[]') from app.reports t where t.reporter = p_me.id)))
$$;

/* Saves a report, with a copy of the message it's about. */
create function app.add_report(p_reporter uuid, p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare v_about app.profiles; v_room app.rooms; v_kind text := p ->> 'kind'; v_reason text := p ->> 'reason';
begin
  if v_kind not in ('message', 'person', 'room') then return app.no('bad', 'That can’t be reported.'); end if;
  if v_reason is null or v_reason not in ('spam', 'rude', 'hate', 'sexual', 'child', 'violence', 'other') then v_reason := 'other'; end if;
  select * into v_about from app.find(p ->> 'about');
  select * into v_room from app.rooms where id = app.uuid(p ->> 'room');
  if (select count(*) from app.reports where reporter = p_reporter and at > now() - interval '1 day') >= 40 then return app.no('slow_down', 'You’ve sent a lot of reports today. We’ll look at those first.'); end if;
  insert into app.reports (reporter, about, about_username, kind, reason, note, room_id, room_code, room_name, message_id, message, context)
    values (p_reporter, v_about.id, coalesce(v_about.username, ''), v_kind, v_reason, left(btrim(coalesce(p ->> 'note', '')), 500), v_room.id, coalesce(v_room.code, ''), coalesce(v_room.name, ''),
      left(p ->> 'message_id', 40), left(p ->> 'message', 1000), case when pg_column_size(p -> 'context') < 20000 then p -> 'context' end);
  return jsonb_build_object('ok', true);
end $$;
/* Reporting something from the history page: the message and what came before it are taken from what was saved. */
create function app.report_old(p_uid uuid, p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare v app.messages;
begin
  select * into v from app.messages where id = p ->> 'message_id';
  if v.id is null or not app.saw(p_uid, v.room_id, v.at) then return app.no('gone', 'That message is gone.'); end if;
  return app.add_report(p_uid, jsonb_build_object('kind', 'message', 'reason', p ->> 'reason', 'note', p ->> 'note', 'about', (select x.username from app.profiles x where x.id = v.user_id), 'room', v.room_id, 'message_id', v.id, 'message', v.text,
    'context', (select coalesce(jsonb_agg(jsonb_build_object('user', c.username, 'text', c.text, 'at', app.ms(c.at)) order by c.at), '[]')
      from (select a.username, m.text, m.at from app.messages m join app.profiles a on a.id = m.user_id where m.room_id = v.room_id and m.at < v.at and app.saw(p_uid, m.room_id, m.at) order by m.at desc limit 5) c)));
end $$;

/* Deletes a message for everyone. The live server hears about it the next time it saves, and takes it out of the room as well. */
create function app.unsay(p_id text) returns void language plpgsql set search_path = '' as $$
declare v_ids text[];
begin
  insert into app.settings values ('removed', '[]') on conflict do nothing;
  select array_agg(q.x order by q.n) into v_ids from jsonb_array_elements_text((app.setting('removed'))::jsonb) with ordinality q (x, n) where q.n <= 40;
  update app.settings set value = to_jsonb(array[p_id] || coalesce(v_ids, '{}'))::text where name = 'removed';
  delete from app.messages where id = p_id;
end $$;

-- ---------- the admin's things ----------

create function app.admin(p_me app.profiles, p_action text, p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare v app.profiles; v_n bigint; v_text text; v_tz text; v_today timestamptz;
begin
  if p_action = 'admin.stats' then
    -- Days begin at midnight where the admin is.
    select z.name into v_tz from pg_timezone_names z where z.name = p ->> 'tz';
    v_tz := coalesce(v_tz, 'Asia/Kolkata');
    v_today := date_trunc('day', now() at time zone v_tz) at time zone v_tz;
    return jsonb_build_object('ok', true, 'stats', jsonb_build_object(
      'people', (select count(*) from app.profiles), 'newToday', (select count(*) from app.profiles where created_at >= v_today),
      'activeToday', (select count(distinct user_id) from app.visits where last_at >= v_today), 'activeWeek', (select count(distinct user_id) from app.visits where last_at > now() - interval '7 days'),
      'rooms', (select count(*) from app.rooms), 'roomsToday', (select count(*) from app.rooms where last_at >= v_today),
      'messages', (select count(*) from app.messages), 'messagesToday', (select count(*) from app.messages where at >= v_today),
      'songs', (select count(*) from app.plays), 'songsToday', (select count(*) from app.plays where at >= v_today),
      'reports', (select count(*) from app.reports where done_at is null), 'suspended', (select count(*) from app.profiles where suspended_at is not null),
      'bytes', pg_database_size(current_database()),
      'days', (select jsonb_agg(jsonb_build_object('day', (d at time zone v_tz)::date,
          'people', (select count(distinct user_id) from app.visits where since < d + interval '1 day' and last_at >= d),
          'songs', (select count(*) from app.plays where at >= d and at < d + interval '1 day'),
          'messages', (select count(*) from app.messages where at >= d and at < d + interval '1 day')) order by d)
        from generate_series(v_today - interval '13 days', v_today, interval '1 day') d)));

  elsif p_action = 'admin.people' then
    return (with page as (
      select x.* from app.profiles x
      where (coalesce(p ->> 'q', '') = '' or x.username_key like '%' || regexp_replace(lower(left(p ->> 'q', 30)), '([\\%_])', '\\\1', 'g') || '%' or x.name ilike '%' || regexp_replace(left(p ->> 'q', 30), '([\\%_])', '\\\1', 'g') || '%')
        and (coalesce(p ->> 'only', '') <> 'suspended' or x.suspended_at is not null)
        and x.created_at < coalesce(app.ts(p -> 'before'), 'infinity')
      order by x.created_at desc limit 40)
    select jsonb_build_object('ok', true, 'more', count(*) = 40, 'people', coalesce(jsonb_agg(jsonb_build_object('user', page.username, 'name', page.name, 'face', page.face, 'admin', page.admin, 'since', app.ms(page.created_at), 'seen', app.ms(page.seen_at), 'suspended', page.suspended_at is not null,
      'reports', (select count(*) from app.reports t where t.about = page.id)) order by page.created_at desc), '[]')) from page);

  elsif p_action = 'admin.person' then
    select * into v from app.find(p ->> 'user');
    if v.id is null then return app.no('gone', 'Nobody has that user ID.'); end if;
    return jsonb_build_object('ok', true, 'person', app.person(v) || jsonb_build_object('admin', v.admin, 'since', app.ms(v.created_at), 'seen', app.ms(v.seen_at),
      'suspended', app.ms(v.suspended_at), 'why', v.suspended_why, 'messages', (select count(*) from app.messages where user_id = v.id), 'songs', (select count(*) from app.plays where user_id = v.id),
      'rooms', (select coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'name', r.name, 'last', app.ms(r.last)) order by r.last desc), '[]') from (
        select x.code, x.name, max(i.last_at) as last from app.visits i join app.rooms x on x.id = i.room_id where i.user_id = v.id group by x.id order by 3 desc limit 10) r),
      'reports', (select count(*) from app.reports where about = v.id), 'blockedBy', (select count(*) from app.blocks where blocked = v.id)));

  elsif p_action = 'admin.rooms' then
    return (with page as (select r.* from app.rooms r where r.last_at < coalesce(app.ts(p -> 'before'), 'infinity') order by r.last_at desc limit 40)
    select jsonb_build_object('ok', true, 'more', count(*) = 40, 'rooms', coalesce(jsonb_agg(jsonb_build_object('code', page.code, 'name', page.name, 'public', page.public, 'ended', page.ended_at is not null,
      'owner', (select o.username from app.profiles o where o.id = page.owner), 'created', app.ms(page.created_at), 'last', app.ms(page.last_at),
      'people', (select count(distinct i.user_id) from app.visits i where i.room_id = page.id), 'messages', (select count(*) from app.messages m where m.room_id = page.id), 'songs', (select count(*) from app.plays s where s.room_id = page.id)) order by page.last_at desc), '[]')) from page);

  elsif p_action = 'admin.reports' then
    return (with page as (
      select t.* from app.reports t where (t.done_at is not null) = coalesce(p ->> 'done' = 'true', false) and t.at < coalesce(app.ts(p -> 'before'), 'infinity') order by t.at desc limit 40)
    select jsonb_build_object('ok', true, 'more', count(*) = 40, 'reports', coalesce(jsonb_agg(jsonb_build_object('id', page.id, 'at', app.ms(page.at), 'kind', page.kind, 'reason', page.reason, 'note', page.note,
      'by', (select x.username from app.profiles x where x.id = page.reporter), 'about', page.about_username, 'gone', page.about is null, 'suspended', (select x.suspended_at is not null from app.profiles x where x.id = page.about),
      'code', page.room_code, 'room', page.room_name, 'message', page.message, 'messageId', page.message_id, 'kept', exists (select 1 from app.messages m where m.id = page.message_id), 'context', page.context,
      'outcome', page.outcome, 'done', app.ms(page.done_at)) order by page.at desc), '[]')) from page);

  elsif p_action = 'admin.report.done' then
    update app.reports set done_at = now(), done_by = p_me.id, outcome = app.line(p ->> 'outcome', 200) where id = (p ->> 'id')::bigint and done_at is null;
    get diagnostics v_n = row_count;
    if v_n = 0 then return app.no('gone', 'That report is already closed.'); end if;
    insert into app.decisions (admin, what, about, why) values (p_me.id, 'closed a report', p ->> 'id', app.line(p ->> 'outcome', 200));
    return jsonb_build_object('ok', true);

  elsif p_action = 'admin.message.delete' then
    select m.text into v_text from app.messages m where m.id = p ->> 'id';
    if v_text is null then return app.no('gone', 'That message is already gone.'); end if;
    perform app.unsay(p ->> 'id');
    insert into app.decisions (admin, what, about, why) values (p_me.id, 'deleted a message', p ->> 'id', app.line(p ->> 'why', 200));
    return jsonb_build_object('ok', true);

  -- The live server closes the room itself; this writes it down.
  elsif p_action = 'admin.room.closed' then
    update app.rooms set ended_at = coalesce(ended_at, now()) where id = (select id from app.rooms where code = p ->> 'code' order by last_at desc limit 1);
    insert into app.decisions (admin, what, about, why) values (p_me.id, 'closed a room', app.line(p ->> 'code', 12), app.line(p ->> 'why', 200));
    return jsonb_build_object('ok', true);

  elsif p_action in ('admin.suspend', 'admin.unsuspend', 'admin.code') then
    if not app.fresh() then return app.no('password', 'Enter your password again to do this.'); end if;
    select * into v from app.find(p ->> 'user');
    if v.id is null then return app.no('gone', 'Nobody has that user ID.'); end if;
    if v.admin then return app.no('admin', 'That’s the admin’s own account.'); end if;
    if p_action = 'admin.suspend' then
      update app.profiles set suspended_at = now(), suspended_why = app.line(p ->> 'why', 200) where id = v.id;
      update auth.users set banned_until = '2100-01-01' where id = v.id;
      delete from auth.sessions where user_id = v.id;
      insert into app.decisions (admin, what, about, why) values (p_me.id, 'suspended someone', v.username, app.line(p ->> 'why', 200));
      return jsonb_build_object('ok', true);
    elsif p_action = 'admin.unsuspend' then
      update app.profiles set suspended_at = null, suspended_why = '' where id = v.id;
      update auth.users set banned_until = null where id = v.id;
      insert into app.decisions (admin, what, about) values (p_me.id, 'let someone back in', v.username);
      return jsonb_build_object('ok', true);
    end if;
    insert into app.decisions (admin, what, about) values (p_me.id, 'made a new recovery code', v.username);
    return jsonb_build_object('ok', true, 'recovery', app.new_code(v.id));
  end if;
  return app.no('unknown', 'Unknown action.');
end $$;

/* The contact page: anyone may write to the person who runs this, with or without an account. It lands with the reports. */
create function app.contact(p_uid uuid, p jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_text text := left(btrim(coalesce(p ->> 'text', '')), 2000);
  v_ip text := coalesce(nullif(btrim(split_part(coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-forwarded-for', ''), ',', 1)), ''), 'unknown');
begin
  if char_length(v_text) < 5 then return app.no('short', 'Write a little more, so it’s clear what you need.'); end if;
  if not app.allow('contact', v_ip, 10, '1 day') or not app.allow('contact', 'everyone', 300, '1 day') then return app.no('slow_down', 'That’s a lot of messages today. Try again tomorrow.'); end if;
  insert into app.reports (reporter, kind, reason, message, note) values ((select id from app.profiles where id = p_uid), 'contact', 'other', v_text, app.line(p ->> 'reply', 120));
  return jsonb_build_object('ok', true);
end $$;

-- ---------- the app's door ----------

create function app.api(p_action text, p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_me app.profiles;
  v_other app.profiles;
begin
  if p is null or jsonb_typeof(p) <> 'object' then p := '{}'; end if;
  if pg_column_size(p) > 1200000 then return app.no('too_big', 'That’s too much to save.'); end if;
  -- All that strangers may do: ask whether a user ID is free, and write through the contact page.
  if p_action = 'contact' then return app.contact(v_uid, p); end if;
  if p_action = 'id.free' then
    return jsonb_build_object('ok', true, 'free', (app.find(p ->> 'username')).id is null
      and (lower(btrim(p ->> 'username')) is not distinct from app.setting('owner_id') or not (app.kept(coalesce(p ->> 'username', '')) or app.rude_id(coalesce(p ->> 'username', '')))));
  end if;

  select * into v_me from app.profiles where id = v_uid;
  if v_me.id is null then return app.no('sign_in', 'Sign in first.'); end if;
  if v_me.suspended_at is not null then return app.no('suspended', 'This account is suspended.' || case when v_me.suspended_why <> '' then ' Reason: ' || v_me.suspended_why else '' end); end if;
  if p_action like 'admin.%' then
    if not v_me.admin then return app.no('not_admin', 'Only the admin can do that.'); end if;
    return app.admin(v_me, p_action, p);
  end if;

  case p_action
  when 'me' then return app.me(v_me);
  when 'me.save' then
    if app.rude(p ->> 'name') then return app.no('name', 'That name can’t be used. Pick another.'); end if;
    update app.profiles set name = coalesce(nullif(app.line(p ->> 'name', 24), ''), name), face = case when p ? 'face' then app.line(p ->> 'face', 16) else face end where id = v_uid returning * into v_me;
    return app.me(v_me);
  when 'library' then
    return jsonb_build_object('ok', true, 'data', (select data from app.library where user_id = v_uid), 'at', (select app.ms(at) from app.library where user_id = v_uid));
  when 'library.save' then
    if jsonb_typeof(p -> 'data') is distinct from 'object' then return app.no('bad', 'Nothing to save.'); end if;
    insert into app.library (user_id, data) values (v_uid, p -> 'data') on conflict (user_id) do update set data = excluded.data, at = now();
    return jsonb_build_object('ok', true);
  when 'history.rooms' then return app.history_rooms(v_uid, p);
  when 'history.room' then return app.history_room(v_uid, p);
  when 'history.chat' then return app.history_chat(v_uid, p);
  when 'history.songs' then return app.history_songs(v_uid, p);
  when 'history.forget' then
    delete from app.visits where user_id = v_uid and room_id = app.uuid(p ->> 'room');
    return jsonb_build_object('ok', true);
  when 'history.clear' then
    delete from app.visits where user_id = v_uid;
    return jsonb_build_object('ok', true);
  when 'message.delete' then
    if exists (select 1 from app.messages where id = p ->> 'id' and user_id = v_uid) then perform app.unsay(p ->> 'id'); end if;
    return jsonb_build_object('ok', true);
  when 'export' then return app.export(v_me);
  when 'block', 'unblock' then
    select * into v_other from app.find(p ->> 'user');
    if v_other.id is null then return app.no('gone', 'Nobody has that user ID.'); end if;
    if v_other.id = v_uid then return app.no('self', 'That’s you.'); end if;
    if p_action = 'block' then insert into app.blocks (user_id, blocked) values (v_uid, v_other.id) on conflict do nothing;
    else delete from app.blocks where user_id = v_uid and blocked = v_other.id; end if;
    return jsonb_build_object('ok', true, 'blocked', app.blocked_list(v_uid));
  when 'report' then return app.report_old(v_uid, p);
  when 'code.new' then
    if not app.fresh() then return app.no('password', 'Enter your password again to do this.'); end if;
    return jsonb_build_object('ok', true, 'recovery', app.new_code(v_uid));
  when 'delete' then
    if not app.fresh() then return app.no('password', 'Enter your password again to do this.'); end if;
    delete from auth.users where id = v_uid; -- everything that belongs to them goes with it
    return jsonb_build_object('ok', true);
  else
    return app.no('unknown', 'Unknown action.');
  end case;
end $$;

-- ---------- the live server's door ----------

/* Saves what happened in rooms since the last call. Sending the same batch twice changes nothing.
   Answers with the people who may not be in a room any more (suspended, or their account is gone), messages that were
   deleted, and accounts that were deleted (the last two days, or everything known when the live server has just started). */
create function app.record(p_key text, p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_at timestamptz := coalesce(app.ts(p -> 'at'), now());
  v_out jsonb;
  r jsonb; x jsonb; v_room uuid; v_uid uuid; v_since timestamptz;
begin
  if p_key is null or not exists (select 1 from app.keys where name = 'live' and hash = app.hash(p_key)) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p -> 'rooms', '[]')) loop
    v_room := app.uuid(r ->> 'id');
    continue when v_room is null;
    insert into app.rooms as t (id, code, name, owner, public, created_at, last_at, ended_at)
      values (v_room, left(r ->> 'code', 12), left(coalesce(r ->> 'name', ''), 60), (select id from app.profiles where id = app.uuid(r ->> 'owner')), coalesce((r ->> 'public')::boolean, false),
        coalesce(app.ts(r -> 'created'), v_at), v_at, app.ts(r -> 'ended'))
      on conflict (id) do update set name = excluded.name, owner = coalesce(excluded.owner, t.owner), public = excluded.public, last_at = greatest(t.last_at, excluded.last_at), ended_at = coalesce(excluded.ended_at, t.ended_at);

    -- Who came in. Coming back within two minutes, or before the last visit's end, continues that visit.
    for x in select * from jsonb_array_elements(coalesce(r -> 'entered', '[]')) loop
      v_uid := app.uuid(x ->> 'u');
      v_since := coalesce(app.ts(x -> 'since'), v_at);
      continue when not exists (select 1 from app.profiles where id = v_uid);
      update app.visits v set last_at = greatest(v.last_at, coalesce(app.ts(x -> 'at'), v_at))
        where v.room_id = v_room and v.user_id = v_uid and v.last_at + interval '2 minutes' >= v_since
          and v.since = (select max(w.since) from app.visits w where w.room_id = v_room and w.user_id = v_uid);
      if not found then
        insert into app.visits (room_id, user_id, since, last_at) values (v_room, v_uid, v_since, greatest(v_since, coalesce(app.ts(x -> 'at'), v_at))) on conflict do nothing;
      end if;
      update app.profiles set seen_at = now() where id = v_uid and seen_at < now() - interval '1 minute';
    end loop;
    -- Who left, and when; who is still there.
    update app.visits v set last_at = greatest(v.last_at, app.ts(l.e -> 'at')) from jsonb_array_elements(coalesce(r -> 'left', '[]')) l (e)
      where v.room_id = v_room and v.user_id = app.uuid(l.e ->> 'u') and app.ts(l.e -> 'at') is not null
        and v.since = (select max(w.since) from app.visits w where w.room_id = v_room and w.user_id = v.user_id);
    update app.visits v set last_at = greatest(v.last_at, v_at) from jsonb_array_elements_text(coalesce(r -> 'here', '[]')) h (u)
      where v.room_id = v_room and v.user_id = app.uuid(h.u)
        and v.since = (select max(w.since) from app.visits w where w.room_id = v_room and w.user_id = v.user_id);

    insert into app.messages (id, room_id, user_id, at, text, reply_to, pin, reactions)
      select left(m ->> 'id', 40), v_room, a.id, coalesce(app.ts(m -> 'at'), v_at), left(m ->> 'text', 1000), left(m ->> 're', 40), nullif(m -> 'pin', 'null'), nullif(m -> 'reactions', 'null')
      from jsonb_array_elements(coalesce(r -> 'messages', '[]')) m join app.profiles a on a.id = app.uuid(m ->> 'u')
      where coalesce(m ->> 'id', '') <> '' and coalesce(m ->> 'text', '') <> ''
      on conflict (id) do nothing;
    update app.messages t set reactions = nullif(e.value, '{}') from jsonb_each(coalesce(r -> 'reactions', '{}')) e where t.id = e.key and t.room_id = v_room;
    delete from app.messages where room_id = v_room and id in (select jsonb_array_elements_text(coalesce(r -> 'removed', '[]')));

    insert into app.plays (id, room_id, user_id, at, song)
      select left(s ->> 'id', 40), v_room, (select id from app.profiles where id = app.uuid(s ->> 'u')), coalesce(app.ts(s -> 'at'), v_at), s -> 'song'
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
  return jsonb_build_object('ok', true, 'out', v_out, 'removed', coalesce(app.setting('removed'), '[]')::jsonb,
    'gone', (select coalesce(jsonb_agg(g.user_id), '[]') from (select user_id from app.gone where at > now() - case when p ->> 'start' = 'true' then interval '31 days' else interval '2 days' end order by at desc limit 2000) g));
end $$;

-- ---------- one year, then it's gone ----------

create function app.clean() returns void language plpgsql security definer set search_path = '' as $$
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
end $$;

-- ---------- the doors ----------

create function public.api(action text, args jsonb default '{}') returns jsonb language sql volatile set search_path = '' as $$ select app.api(action, args) $$;
create function public.record(key text, batch jsonb) returns jsonb language sql volatile set search_path = '' as $$ select app.record(key, batch) $$;
create function public.account(action text, args jsonb default '{}') returns jsonb language sql volatile set search_path = '' as $$ select app.account(action, args) $$;

revoke all on all functions in schema app from public, anon, authenticated;
revoke all on function public.api(text, jsonb), public.record(text, jsonb), public.account(text, jsonb) from public, anon, authenticated;

grant usage on schema app to anon, authenticated, service_role;
grant execute on function public.api(text, jsonb), app.api(text, jsonb) to anon, authenticated;
grant execute on function public.record(text, jsonb), app.record(text, jsonb) to anon;
grant execute on function public.account(text, jsonb), app.account(text, jsonb) to service_role;
