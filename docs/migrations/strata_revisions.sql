-- Apply as the table owner. Keep SELECT under the existing owner RLS policies.
begin;
set local lock_timeout = '3s';
alter table public.strata_pages
  add column revision bigint not null default 0 check (revision between 0 and 9007199254740991),
  add column last_write_id uuid;

-- Only these functions may mutate a document from the API. A direct legacy
-- upsert cannot supply a base revision and must fail even on an older worker.
revoke insert, update, delete, truncate, trigger on public.strata_pages, public.strata_sections
  from public, anon, authenticated, service_role;

create function public.create_strata_document(p_title text, p_defaults jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := public.current_profile_id();
  doc public.strata_pages;
begin
  if owner is null then raise insufficient_privilege; end if;
  insert into public.strata_pages(owner_id, title) values(owner, p_title) returning * into doc;
  insert into public.strata_sections(page_id, section_key, content)
    select doc.id, d.section_key, d.content
    from jsonb_to_recordset(p_defaults) as d(section_key text, content text);
  if (select count(*) from public.strata_sections where page_id = doc.id) <> 5 then
    raise exception 'Invalid initial sections';
  end if;
  return to_jsonb(doc);
end;
$$;

create function public.save_strata_document(
  p_page uuid, p_base bigint, p_write uuid, p_title text, p_sections jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  doc public.strata_pages;
begin
  if p_base is null or p_base < 0 or p_write is null then
    raise exception 'Missing revision or write ID';
  end if;
  select * into doc from public.strata_pages
    where id = p_page and owner_id = public.current_profile_id() for update;
  if not found then raise insufficient_privilege; end if;
  if doc.revision <> p_base then
    -- A lost response can be retried only for the same immediate successor.
    if doc.revision = p_base + 1 and doc.last_write_id = p_write then
      return jsonb_build_object('revision',doc.revision,'conflict',false);
    end if;
    return jsonb_build_object('revision',doc.revision,'conflict',true);
  end if;
  update public.strata_pages set revision = revision + 1,
    title = coalesce(p_title, title), last_write_id = p_write
    where id = p_page and revision = p_base returning * into strict doc;
  insert into public.strata_sections(page_id, section_key, content, content_json)
    select p_page, s.section_key, s.content, s.content_json
    from jsonb_to_recordset(p_sections) as s(section_key text, content text, content_json jsonb)
    on conflict(page_id,section_key) do update
      set content = excluded.content, content_json = excluded.content_json;
  return jsonb_build_object('revision',doc.revision,'conflict',false);
end;
$$;
revoke all on function public.create_strata_document(text,jsonb),
  public.save_strata_document(uuid,bigint,uuid,text,jsonb) from public, anon, service_role;
grant execute on function public.create_strata_document(text,jsonb),
  public.save_strata_document(uuid,bigint,uuid,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
