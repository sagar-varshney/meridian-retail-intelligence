-- Integration verification. Every fixture is rolled back.
begin;
select set_config('meridian.test.manager', gen_random_uuid()::text, true),
       set_config('meridian.test.analyst', gen_random_uuid()::text, true),
       set_config('meridian.test.outsider', gen_random_uuid()::text, true);

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data) values
  (current_setting('meridian.test.manager')::uuid, 'purchasing-manager@meridian-test.invalid', now(), '{}'),
  (current_setting('meridian.test.analyst')::uuid, 'purchasing-analyst@meridian-test.invalid', now(), '{}'),
  (current_setting('meridian.test.outsider')::uuid, 'purchasing-outsider@meridian-test.invalid', now(), '{}');

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('meridian.test.manager'))::text, true);
select public.meridian_bootstrap();
select set_config('meridian.test.workspace', (select workspace_id::text from public.meridian_members where user_id=auth.uid()), true);
select set_config('meridian.test.order', gen_random_uuid()::text, true);

do $$
declare
  workspace uuid := current_setting('meridian.test.workspace')::uuid;
  order_id uuid := current_setting('meridian.test.order')::uuid;
  draft jsonb := '{"supplier":"Sample","sample":true,"snapshotDate":"2026-10-28","expectedOn":"2026-11-01",
    "lines":[{"sku":"KETTLE-01","product":"Stovetop Kettle","quantity":42,"packSize":6}]}';
  first_receipt jsonb := jsonb_build_object('id', gen_random_uuid(), 'sku', 'KETTLE-01', 'units', 18, 'receivedOn', '2026-11-01');
  last_receipt jsonb := jsonb_build_object('id', gen_random_uuid(), 'sku', 'KETTLE-01', 'units', 24, 'receivedOn', '2026-11-02');
begin
  insert into public.meridian_members(workspace_id,email,name,role)
    values (workspace, 'purchasing-analyst@meridian-test.invalid', 'Test analyst', 'analyst');
  perform public.meridian_write_purchase_order(workspace, order_id, 'draft', draft);
  perform public.meridian_write_purchase_order(workspace, order_id, 'draft', draft);
  begin
    perform public.meridian_write_purchase_order(workspace, order_id, 'draft', draft || '{"supplier":"Different"}');
    raise exception 'Draft request was accepted with different data';
  exception when raise_exception then
    if sqlerrm <> 'This purchase order request was already used.' then raise; end if;
  end;
  perform public.meridian_write_purchase_order(workspace, order_id, 'place', '{"placedOn":"2026-10-28"}');
  perform public.meridian_write_purchase_order(workspace, order_id, 'receipt', first_receipt);
  perform public.meridian_write_purchase_order(workspace, order_id, 'receipt', first_receipt);
  if (select sum(units) from public.meridian_purchase_receipts) <> 18 then
    raise exception 'Receipt replay changed the quantity';
  end if;
  begin
    perform public.meridian_write_purchase_order(workspace, order_id, 'receipt', last_receipt || '{"units":25}');
    raise exception 'Over-receipt was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Receipt quantity must be within the remaining units for that SKU.' then raise; end if;
  end;
  perform public.meridian_write_purchase_order(workspace, order_id, 'receipt', last_receipt);
  if (select sum(units) from public.meridian_purchase_receipts) <> 42 then
    raise exception 'Full receipt does not reconcile to the order quantity';
  end if;
end;
$$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('meridian.test.analyst'))::text, true);
select public.meridian_bootstrap();
do $$begin
  if (select count(*) from public.meridian_purchase_lines) <> 1 then raise exception 'Analyst cannot read shared order'; end if;
  begin
    perform public.meridian_write_purchase_order(current_setting('meridian.test.workspace')::uuid, current_setting('meridian.test.order')::uuid, 'place', '{"placedOn":"2026-10-28"}');
    raise exception 'Analyst could change a purchase order';
  exception when insufficient_privilege then null;
  end;
end$$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('meridian.test.outsider'))::text, true);
select public.meridian_bootstrap();
do $$begin
  if exists (select 1 from public.meridian_purchase_orders)
      or exists (select 1 from public.meridian_purchase_lines)
      or exists (select 1 from public.meridian_purchase_receipts) then
    raise exception 'Purchase order data crossed workspace boundaries';
  end if;
end$$;
select 'PASS: purchase drafts, partial receipts, duplicate retries, receipt limits, and workspace isolation' as verification;
rollback;
