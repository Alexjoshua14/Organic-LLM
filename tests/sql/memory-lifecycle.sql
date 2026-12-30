-- Disposable, fictional database. Exercise real Postgres role and transition enforcement.
do $test$
declare
  reader text;
  resource text;
  procedure_id regprocedure;
begin
  foreach reader in array array['anon','authenticated'] loop
    foreach resource in array array['memory_lifecycle_records','memory_lifecycle_owners',
      'memory_derivative_versions','memory_index_leases','memory_eval_runs'] loop
      assert not has_table_privilege(reader,resource,'select,insert,delete,update'), 'browser grants';
      assert (select relrowsecurity from pg_class where oid = resource::regclass), 'RLS disabled';
    end loop;
    for procedure_id in select oid from pg_proc where proname in
      ('commit_memory_change','read_memory_fence','stamp_memory_derivative','reserve_memory_index','memory_ready_to_purge') loop
      assert not has_function_privilege(reader,procedure_id,'execute'), 'browser RPC exposed';
    end loop;
  end loop;
end;
$test$;
set role service_role;
do $test$
declare
  a uuid := 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  b uuid := 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
  r jsonb;
  lease uuid;
  run uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  run_artifact jsonb;
begin
  assert read_memory_fence(gen_random_uuid()) is null;
  assert read_memory_fence(a) @> '{"generation":0,"enabled":true,"sequence":0}';
  begin
    perform commit_memory_change(a,0,'create','t',0,'plain','v');
    raise exception 'plaintext was accepted';
  exception when check_violation then null; end;
  r := commit_memory_change(a,0,'create','t',0,'enc:fake','v');
  assert r @> '{"generation":0,"sequence":1}';
  assert commit_memory_change(a,0,'create','t',0,'enc:retry','v2')->>'error' = 'conflict';
  assert stamp_memory_derivative(a,0,'profile',repeat('a',64));
  assert commit_memory_change(a,0,'correct','t',1,'enc:replacement','v2') @> '{"generation":1}';
  assert not exists (select from memory_derivative_versions where owner_id = a);
  assert not stamp_memory_derivative(a,0,'profile',repeat('b',64));
  assert commit_memory_change(a,0,'create','stale',0,'enc:stale','v')->>'error' = 'conflict';
  assert commit_memory_change(a,1,'archive','t',1,'enc:old','v')->>'error' = 'conflict';
  assert commit_memory_change(a,1,'archive','t',2,'enc:archive','v2') @> '{"generation":2}';
  assert commit_memory_change(a,2,'correct','t',3,'enc:overwrite','v')->>'error' = 'conflict';
  assert commit_memory_change(a,2,'consent',p_enabled=>false) @> '{"enabled":false,"generation":3}';
  assert commit_memory_change(a,3,'create','x',0,'enc:x','x')->>'error' = 'off';
  assert commit_memory_change(a,3,'restore','t',3,'enc:r','v2')->>'error' = 'off';
  assert not stamp_memory_derivative(a,3,'profile',repeat('a',64));
  assert commit_memory_change(a,3,'archive','legacy',0,'enc:l','legacy') @> '{"generation":4}';
  assert commit_memory_change(a,4,'consent',p_enabled=>true) @> '{"enabled":true,"generation":5}';
  assert commit_memory_change(a,2,'create','queued',0,'enc:q','v')->>'error' = 'conflict';
  assert commit_memory_change(a,5,'restore','t',3,'enc:r','v2') @> '{"generation":6}';
  lease := reserve_memory_index(a,6,'t',4);
  assert lease is not null;
  assert reserve_memory_index(a,6,'t',4) is null;
  assert commit_memory_change(a,6,'erase','t',4) @> '{"generation":7}';
  assert reserve_memory_index(a,7,'t',5) is null;
  assert not memory_ready_to_purge(a,'t',5);
  assert commit_memory_change(a,7,'finishErase','t',5)->>'error'='conflict';
  delete from memory_index_leases where owner_id=a and memory_id='t' and token=lease;
  assert memory_ready_to_purge(a,'t',5);
  assert exists (select from memory_lifecycle_records where owner_id=a and memory_id='t'
    and ciphertext is null and point_id is null and status='erasing');
  assert commit_memory_change(a,7,'restore','t',5,'enc:no','v')->>'error' = 'conflict';
  assert commit_memory_change(a,7,'finishErase','t',5) @> '{"generation":8}';
  assert commit_memory_change(a,8,'create','t',0,'enc:retry','v')->>'error' = 'conflict';
  assert commit_memory_change(a,8,'correct','t',6,'enc:retry','v')->>'error' = 'conflict';
  assert (read_memory_fence(a)->>'invalidated_at') is not null;
  assert read_memory_fence(b) @> '{"generation":0,"sequence":0}';
  assert commit_memory_change(b,0,'create','t',0,'enc:owner2','v') @> '{"sequence":1}';
  assert (select count(*) from memory_lifecycle_records where memory_id='t')=2;
  -- No direct client grants. Enforce the durable run lease and fiction constraints even on writes by the service.
  insert into memory_eval_runs(id,request_id,mode) values (run,request_id,'offline');
  begin
    insert into memory_eval_runs(request_id,mode) values (gen_random_uuid(),'offline');
    raise exception 'two evaluation leases for one mode';
  exception when unique_violation then null; end;
  begin
    update memory_eval_runs set status='completed',finished_at=now(),artifact='{"metadata":{"dataset":"real"}}' where id=run;
    raise exception 'nonfiction artifact was accepted';
  exception when check_violation then null; end;
  run_artifact := jsonb_build_object('id',run::text,'schemaVersion',1,'mode','offline',
    'status','completed','metadata',jsonb_build_object('dataset','fictional','simulated',true));
  update memory_eval_runs set status='completed',finished_at=now(),artifact=run_artifact where id=run;
  assert exists (select from memory_eval_runs where id=run and status='completed');
end;
$test$;
reset role;
select 'memory checks passed';
