-- Additive. Apply before rollout. This migration never contacts Qdrant or backfills old rows.
-- Service role only. The application resolves owner_id from an authenticated profile.
begin;

create table if not exists public.memory_lifecycle_owners (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default true,
  generation bigint not null default 0 check (generation >= 0),
  invalidated_at timestamptz,
  sequence bigint not null default 0 check (sequence >= generation)
);

create table if not exists public.memory_lifecycle_records (
  owner_id uuid not null references public.memory_lifecycle_owners(owner_id) on delete cascade,
  memory_id text not null check (length(memory_id) between 1 and 256),
  revision bigint not null check (revision > 0),
  changed_at bigint not null,
  status text not null check (status in ('active','archived','erasing','erased')),
  -- Owner-, id- and revision-bound encrypted envelope, including recoverable history.
  ciphertext text,
  -- The only accepted vector for this revision. No plaintext of new facts in Qdrant.
  point_id text,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, memory_id),
  check (
    (status in ('erasing','erased') and ciphertext is null and point_id is null)
    or (status in ('active','archived') and ciphertext is not null and ciphertext like 'enc:%' and point_id is not null)
  )
);

-- This lease spans only the vector upsert, which cannot share the SQL transaction.
-- A revocation can commit immediately but verification waits for in-flight writes.
-- Keep ids only. A dead worker's lease expires before a subsequent purge retry.
create table if not exists public.memory_index_leases (
  owner_id uuid not null references public.memory_lifecycle_owners(owner_id) on delete cascade,
  memory_id text not null,
  token uuid not null default gen_random_uuid(),
  expires_at timestamptz not null default (clock_timestamp() + interval '10 minutes'),
  primary key(owner_id,memory_id)
);
alter table public.memory_index_leases enable row level security;
revoke all on public.memory_index_leases from public, anon, authenticated;
grant select, insert, delete on public.memory_index_leases to service_role;

-- A stamp belongs to one exact version of a generated summary or portrait.
create table if not exists public.memory_derivative_versions (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  surface text not null,
  generation bigint not null,
  fingerprint text not null,
  primary key (owner_id, surface)
);

alter table public.memory_lifecycle_owners enable row level security;
alter table public.memory_lifecycle_records enable row level security;
alter table public.memory_derivative_versions enable row level security;

revoke all on public.memory_lifecycle_owners, public.memory_lifecycle_records,
  public.memory_derivative_versions from public, anon, authenticated;
grant select, insert, update on public.memory_lifecycle_owners, public.memory_lifecycle_records,
  public.memory_derivative_versions to service_role;
grant delete on public.memory_derivative_versions to service_role;

-- An unauthorized reader must not mistake an RLS-filtered empty result for an enabled account.
create or replace function public.read_memory_fence(p_owner uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('enabled',coalesce(o.enabled,true),
    'generation',coalesce(o.generation,0),'sequence',coalesce(o.sequence,0), 'invalidated_at', o.invalidated_at)
  from public.profiles p left join public.memory_lifecycle_owners o on p.id = o.owner_id
  where p.id = p_owner;
$$;
revoke all on function public.read_memory_fence(uuid) from public, anon, authenticated;
grant execute on function public.read_memory_fence(uuid) to service_role;

create or replace function public.reserve_memory_index(
  p_owner uuid, p_generation bigint, p_id text, p_revision bigint
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  ctl public.memory_lifecycle_owners%rowtype;
  prior public.memory_lifecycle_records%rowtype;
  lease uuid;
begin
  insert into public.memory_lifecycle_owners (owner_id) values (p_owner) on conflict do nothing;
  select * into strict ctl from public.memory_lifecycle_owners where owner_id = p_owner for update;
  if not ctl.enabled or ctl.generation is distinct from p_generation then return null; end if;
  select * into prior from public.memory_lifecycle_records where owner_id=p_owner and memory_id=p_id;
  if coalesce(prior.status,'active') <> 'active' or
     coalesce(prior.revision,0) is distinct from p_revision then return null; end if;
  delete from public.memory_index_leases
    where owner_id=p_owner and memory_id=p_id and expires_at<=clock_timestamp();
  insert into public.memory_index_leases(owner_id,memory_id) values (p_owner,p_id)
    on conflict do nothing returning token into lease;
  return lease;
end;
$$;
revoke all on function public.reserve_memory_index(uuid,bigint,text,bigint) from public, anon, authenticated;
grant execute on function public.reserve_memory_index(uuid,bigint,text,bigint) to service_role;

-- No new index lease can be granted once erasing. Require this check BEFORE purging.
create or replace function public.memory_ready_to_purge(p_owner uuid, p_id text, p_revision bigint)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists(select from public.memory_lifecycle_records where owner_id=p_owner
     and memory_id=p_id and revision=p_revision and status='erasing')
    and not exists(select from public.memory_index_leases where owner_id=p_owner
     and memory_id=p_id and expires_at > statement_timestamp());
$$;
revoke all on function public.memory_ready_to_purge(uuid,text,bigint) from public, anon, authenticated;
grant execute on function public.memory_ready_to_purge(uuid,text,bigint) to service_role;

-- Lock the owner first, including for creation. A stale write, correction, purge retry or
-- consent request never races past an archive, consent change or tombstone. Revision zero
-- is reserved for either an owner-checked legacy point or a new application-generated id.
create or replace function public.commit_memory_change(
  p_owner uuid, p_generation bigint, p_action text,
  p_id text default null, p_revision bigint default null, p_ciphertext text default null,
  p_point text default null, p_enabled boolean default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  ctl public.memory_lifecycle_owners%rowtype;
  prior public.memory_lifecycle_records%rowtype;
  next_status text;
begin
  insert into public.memory_lifecycle_owners (owner_id) values (p_owner) on conflict do nothing;
  select * into strict ctl from public.memory_lifecycle_owners where owner_id = p_owner for update;
  if ctl.generation is distinct from p_generation then return '{"error":"conflict"}'::jsonb; end if;
  if not ctl.enabled and p_action not in ('consent','archive','erase','finishErase') then
    return '{"error":"off"}'::jsonb;
  end if;

  if p_action = 'consent' then
    if p_enabled is null then raise exception 'missing consent'; end if;
    if ctl.enabled = p_enabled then return to_jsonb(ctl); end if;
    ctl.enabled := p_enabled;
  else
    select * into prior from public.memory_lifecycle_records where owner_id = p_owner and memory_id = p_id;
    if coalesce(prior.revision,0) is distinct from p_revision or
       coalesce(prior.status, 'active') = 'erased' then return '{"error":"conflict"}'::jsonb; end if;

    next_status := case
      when p_action = 'create' and p_revision = 0 then 'active'
      when p_action = 'correct' and coalesce(prior.status,'active') = 'active' then 'active'
      when p_action = 'archive' and coalesce(prior.status,'active') = 'active' then 'archived'
      when p_action = 'restore' and prior.status = 'archived' then 'active'
      when p_action = 'erase' and coalesce(prior.status,'active') in ('active','archived') then 'erasing'
      when p_action = 'finishErase' and prior.status = 'erasing'
        and public.memory_ready_to_purge(p_owner,p_id,p_revision) then 'erased'
    end;
    if next_status is null then return '{"error":"conflict"}'::jsonb; end if;
    if next_status = 'erased' then
      delete from public.memory_index_leases where owner_id=p_owner and memory_id=p_id;
    end if;

    insert into public.memory_lifecycle_records
      (owner_id, memory_id, revision, changed_at, status, ciphertext, point_id)
    values (p_owner, p_id, p_revision + 1, ctl.sequence + 1, next_status, p_ciphertext, p_point)
    on conflict (owner_id, memory_id) do update set
      revision = excluded.revision, changed_at = excluded.changed_at, status = excluded.status,
      ciphertext = excluded.ciphertext, point_id = excluded.point_id, updated_at = clock_timestamp();
  end if;

  if p_action <> 'create' then
    ctl.generation := ctl.generation + 1;
    ctl.invalidated_at := clock_timestamp();
    delete from public.memory_derivative_versions where owner_id = p_owner;
  end if;
  update public.memory_lifecycle_owners set enabled = ctl.enabled, generation = ctl.generation,
    invalidated_at = ctl.invalidated_at, sequence = ctl.sequence + 1 where owner_id = p_owner returning * into ctl;
  return to_jsonb(ctl);
end;
$$;

revoke all on function public.commit_memory_change(uuid,bigint,text,text,bigint,text,text,boolean)
  from public, anon, authenticated;
grant execute on function public.commit_memory_change(uuid,bigint,text,text,bigint,text,text,boolean)
  to service_role;

-- Bind a derived view to its exact input generation. A delayed job cannot validate a
-- different summary, even after a concurrent correction or an off/on cycle.
create or replace function public.stamp_memory_derivative(
  p_owner uuid, p_generation bigint, p_surface text, p_fingerprint text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  ctl public.memory_lifecycle_owners%rowtype;
begin
  insert into public.memory_lifecycle_owners (owner_id) values (p_owner) on conflict do nothing;
  select * into strict ctl from public.memory_lifecycle_owners where owner_id = p_owner for update;
  if not ctl.enabled or ctl.generation is distinct from p_generation then return false; end if;
  if p_fingerprint !~ '^[0-9a-f]{64}$' or length(p_surface) not between 1 and 520 then
    raise exception 'invalid derivative';
  end if;
  insert into public.memory_derivative_versions(owner_id, surface, generation, fingerprint)
  values (p_owner, p_surface, p_generation, p_fingerprint)
  on conflict (owner_id, surface) do update set generation=excluded.generation, fingerprint=excluded.fingerprint;
  return true;
end;
$$;
revoke all on function public.stamp_memory_derivative(uuid,bigint,text,text)
  from public, anon, authenticated;
grant execute on function public.stamp_memory_derivative(uuid,bigint,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
