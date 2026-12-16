-- Run only in a disposable database with the game migrations installed.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  player uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  lease uuid;
  head uuid;
  original uuid;
  doc jsonb := '{"format":"ro-survivors-save","version":1,"data":{
    "ro-survivors.characters.v1":[{"id":"alpha","slot":0,"level":31,"jobLevel":95}],
    "ro-survivors.account.v1":{"kafra":46567,"cards":{"4001":2},"jewels":{"g.agi.2":1},
      "inventory":[{"uid":"starter","itemId":1101,"cards":[],"refine":4}]}}}';
  candidate jsonb;
  path text[] := '{data,ro-survivors.account.v1}';
  change jsonb;
  invite uuid;
  replacement jsonb;
  replaced uuid;
begin
  insert into auth.users(id) values(player),(peer);
  insert into public.ro_player_profiles(owner_id,handle) values(player,'fixture1'),(peer,'fixture2');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',player,'session_id',gen_random_uuid())::text,true);
  set local role authenticated;
  assert not has_schema_privilege('authenticated','ro_guard','usage');
  lease := (public.ro_cloud_claim(device)->>'lease_id')::uuid;
  begin
    perform public.ro_cloud_commit(lease,null,jsonb_set(doc,path||'{kafra}'::text[],'10000001'));
    raise exception 'Unbounded import';
  exception when sqlstate 'PT422' then null;
  end;
  original := (public.ro_cloud_commit(lease,null,doc)->>'revision')::uuid;
  head := original;
  for change in select * from jsonb_array_elements('[
      {"kafra":-1},{"kafra":1.5},{"kafra":"4"},{"kafra":9999999},{"dust":1000000},
      {"cards":{"9999999":1}},{"cards":{"4001":9000}},{"materials":{"984":-10}},
      {"inventory":[{"uid":"a","itemId":999999,"cards":[]}]},
      {"inventory":[{"uid":"starter","itemId":1105,"cards":[]}]},
      {"inventory":[{"uid":"a","itemId":1101,"cards":[],"refine":11}]},
      {"inventory":[{"uid":"a","itemId":1101,"cards":[999999]}]},
      {"inventory":[{"uid":"a","itemId":1101,"cards":[]},{"uid":"a","itemId":1101,"cards":[]}]}
    ]') loop
    candidate := jsonb_set(doc,path,(doc#>path)||change);
    begin
      perform public.ro_cloud_commit(lease,head,candidate,null,true);
      raise exception 'Invalid manual backup accepted: %',change;
    exception when sqlstate 'PT422' then null;
    end;
  end loop;
  begin
    perform public.ro_cloud_commit(lease,head,jsonb_set(doc,'{data,ro-survivors.characters.v1,0,level}','100'));
    raise exception 'Invalid level';
  exception when sqlstate 'PT422' then null;
  end;
  begin
    perform public.ro_cloud_commit(lease,head,jsonb_set(doc,'{data,ro-survivors.run.v1.alpha}',
      '{"runLoot":[{"id":1101,"quality":999}],"runCards":[4001]}'));
    raise exception 'Invalid pending drops';
  exception when sqlstate 'PT422' then null;
  end;
  assert (select revision=original and save=doc from public.ro_cloud_saves);
  assert not exists(select from public.ro_cloud_history);
  candidate := jsonb_set(doc,path||'{kafra}'::text[],'146567');
  head := (public.ro_cloud_commit(lease,head,candidate,null,true)->>'revision')::uuid;
  assert head<>original;
  begin
    perform public.ro_cloud_commit(lease,head,jsonb_set(candidate,path||'{kafra}'::text[],'246567'));
    raise exception 'Split gains exceeded budget';
  exception when sqlstate 'PT422' then null;
  end;
  head := (public.ro_cloud_commit(lease,head,null,original)->>'revision')::uuid;
  assert (select save=doc from public.ro_cloud_saves);
  perform public.ro_cloud_commit(lease,head,null,(select revision from public.ro_cloud_history where save=candidate));
  assert (select save=candidate from public.ro_cloud_saves);
  select revision into head from public.ro_cloud_saves;
  candidate := jsonb_set(candidate,'{data,ro-survivors.run.v1.alpha}',
      '{"runLoot":[{"id":1101,"quality":4}],"runCards":[4001]}');
  assert public.ro_cloud_commit(lease,head,candidate)->>'revision' is not null;
  -- An imported file can represent years of progress. Only the explicit
  -- full-save RPC accepts it without spending game reward budgets.
  assert not has_function_privilege('anon','public.ro_cloud_replace(uuid,uuid,jsonb)','execute');
  select revision into head from public.ro_cloud_saves;
  replacement := jsonb_set(doc,'{data,ro-survivors.characters.v1}',(
    select jsonb_agg(jsonb_build_object('id','hero'||i,'slot',i,'level',22,'jobLevel',30))
    from generate_series(0,7) i));
  replacement := jsonb_set(replacement,path||'{kafra}'::text[],'900000');
  for change in select * from jsonb_array_elements('[
    {"kafra":10000001},{"cards":{"9999999":1}},
    {"inventory":[{"uid":"a","itemId":1101,"cards":[]},{"uid":"a","itemId":1101,"cards":[]}]}
  ]') loop
    begin
      perform public.ro_cloud_replace(lease,head,jsonb_set(replacement,path,change));
      raise exception 'Invalid full save was accepted';
    exception when sqlstate 'PT422' then null;
    end;
  end loop;
  begin
    perform public.ro_cloud_commit(lease,head,replacement);
    raise exception 'Auto sync accepted an excessive gain';
  exception when sqlstate 'PT422' then null;
  end;
  assert public.ro_cloud_replace(gen_random_uuid(),head,replacement)='{"locked":true}'::jsonb;
  assert public.ro_cloud_replace(lease,original,replacement)='{"conflict":true}'::jsonb;
  assert (select revision=head and save=candidate from public.ro_cloud_saves);
  assert not exists(select from public.ro_cloud_history where revision=head);
  replaced := (public.ro_cloud_replace(lease,head,replacement)->>'revision')::uuid;
  assert replaced<>head;
  assert (select revision=replaced and save=replacement from public.ro_cloud_saves);
  assert exists(select from public.ro_cloud_history where revision=head and save=candidate);
  begin
    perform public.ro_cloud_commit(lease,replaced,jsonb_set(replacement,path||'{kafra}'::text[],'1000000'));
    raise exception 'Confirmation leaked to another save or reset the currency budget';
  exception when sqlstate 'PT422' then null;
  end;
  assert public.ro_cloud_commit(lease,replaced,null,head)->>'revision' is not null;
  assert (select save=candidate from public.ro_cloud_saves);
  for i in 1..10 loop
    assert public.ro_request_friend('fixture2')='outgoing';
    invite := (public.ro_friend_snapshot()->'contacts'->0->>'request_id')::uuid;
    assert public.ro_change_friend(invite,'cancel');
  end loop;
  begin
    perform public.ro_request_friend('fixture2');
    raise exception 'Invitation budget exceeded';
  exception when sqlstate 'PT429' then null;
  end;
  reset role;
  assert not exists(select from ro_guard.replacements where owner_id=player);
end;
$$;
rollback;
