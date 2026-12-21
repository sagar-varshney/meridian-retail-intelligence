begin;

create table if not exists public.meridian_purchase_orders (
  id uuid primary key,
  workspace_id uuid not null references public.meridian_workspaces(id) on delete cascade,
  supplier text not null check (length(btrim(supplier)) between 1 and 120),
  snapshot_date date not null,
  expected_on date not null check (expected_on >= snapshot_date),
  placed_on date check (placed_on between snapshot_date and expected_on),
  sample boolean not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists meridian_purchase_orders_workspace on public.meridian_purchase_orders(workspace_id, created_at desc);

create table if not exists public.meridian_purchase_lines (
  order_id uuid references public.meridian_purchase_orders(id) on delete cascade,
  sku text check (length(btrim(sku)) between 1 and 80),
  product text not null check (length(btrim(product)) between 1 and 120),
  pack_size int not null check (pack_size between 1 and 1000000),
  quantity int not null check (quantity between 1 and 100000000 and quantity % pack_size = 0),
  primary key (order_id, sku)
);

create table if not exists public.meridian_purchase_receipts (
  id uuid primary key,
  order_id uuid not null references public.meridian_purchase_orders(id) on delete cascade,
  sku text not null,
  units int not null check (units between 1 and 100000000),
  received_on date not null,
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (order_id, sku) references public.meridian_purchase_lines(order_id, sku) on delete cascade
);
create index if not exists meridian_purchase_receipts_order on public.meridian_purchase_receipts(order_id, sku);

alter table public.meridian_purchase_orders enable row level security;
alter table public.meridian_purchase_lines enable row level security;
alter table public.meridian_purchase_receipts enable row level security;
revoke all on public.meridian_purchase_orders, public.meridian_purchase_lines, public.meridian_purchase_receipts from public, anon, authenticated;
grant select on public.meridian_purchase_orders, public.meridian_purchase_lines, public.meridian_purchase_receipts to authenticated;

drop policy if exists purchase_order_read on public.meridian_purchase_orders;
create policy purchase_order_read on public.meridian_purchase_orders for select to authenticated
  using (meridian_private.member_role(workspace_id) is not null);
drop policy if exists purchase_line_read on public.meridian_purchase_lines;
create policy purchase_line_read on public.meridian_purchase_lines for select to authenticated
  using (exists (select 1 from public.meridian_purchase_orders o where o.id = order_id));
drop policy if exists purchase_receipt_read on public.meridian_purchase_receipts;
create policy purchase_receipt_read on public.meridian_purchase_receipts for select to authenticated
  using (exists (select 1 from public.meridian_purchase_orders o where o.id = order_id));

create or replace function meridian_private.write_purchase_order(wid uuid, oid uuid, operation text, payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  po public.meridian_purchase_orders%rowtype;
  receipt public.meridian_purchase_receipts%rowtype;
  line_sku text;
  date_recorded date;
  received_units int;
  ordered_units int;
  already_received bigint;
  inserted_id uuid;
begin
  if meridian_private.member_role(wid) is distinct from 'manager' then
    raise exception using errcode = '42501', message = 'Only workspace managers can change purchase orders.';
  end if;

  if operation = 'draft' then
    if jsonb_typeof(payload->'lines') is distinct from 'array'
        or jsonb_array_length(payload->'lines') not between 1 and 100 then
      raise exception using errcode = 'P0001', message = 'Choose between 1 and 100 approved order lines.';
    end if;
    insert into public.meridian_purchase_orders(id, workspace_id, supplier, snapshot_date, expected_on, sample, created_by)
    values (oid, wid, btrim(payload->>'supplier'), (payload->>'snapshotDate')::date, (payload->>'expectedOn')::date,
      (payload->>'sample')::boolean, auth.uid())
    on conflict (id) do nothing returning id into inserted_id;
    if inserted_id is not null then
      insert into public.meridian_purchase_lines(order_id, sku, product, quantity, pack_size)
      select oid, btrim(sku), btrim(product), quantity, "packSize"
      from jsonb_to_recordset(payload->'lines') as l(sku text, product text, quantity int, "packSize" int);
    elsif not exists (
      select 1 from public.meridian_purchase_orders o
      where o.id = oid and o.workspace_id = wid and o.supplier = btrim(payload->>'supplier')
        and o.snapshot_date = (payload->>'snapshotDate')::date and o.expected_on = (payload->>'expectedOn')::date
        and o.sample = (payload->>'sample')::boolean
        and (select count(*) from public.meridian_purchase_lines where order_id = oid) = jsonb_array_length(payload->'lines')
        and not exists (
          select btrim(sku), btrim(product), quantity, "packSize"
          from jsonb_to_recordset(payload->'lines') as l(sku text, product text, quantity int, "packSize" int)
          except
          select sku, product, quantity, pack_size from public.meridian_purchase_lines where order_id = oid
        )
    ) then
      raise exception using errcode = 'P0001', message = 'This purchase order request was already used.';
    end if;
    return;
  end if;

  select * into po from public.meridian_purchase_orders
  where id = oid and workspace_id = wid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'Purchase order was not found in this workspace.';
  end if;

  if operation = 'place' then
    date_recorded := (payload->>'placedOn')::date;
    if po.placed_on is not null then
      if po.placed_on is distinct from date_recorded then
        raise exception using errcode = 'P0001', message = 'This order has already been marked ordered.';
      end if;
      return;
    end if;
    if date_recorded is null or date_recorded < po.snapshot_date or date_recorded > po.expected_on
        or (not po.sample and date_recorded > current_date) then
      raise exception using errcode = 'P0001', message = 'Choose an order date between the snapshot and expected delivery, up to today.';
    end if;
    update public.meridian_purchase_orders set placed_on = date_recorded where id = oid;
    return;
  end if;

  if operation <> 'receipt' or operation is null then
    raise exception using errcode = 'P0001', message = 'Unknown purchase order operation.';
  end if;
  line_sku := payload->>'sku';
  received_units := (payload->>'units')::int;
  date_recorded := (payload->>'receivedOn')::date;
  select * into receipt from public.meridian_purchase_receipts where id = (payload->>'id')::uuid;
  if found then
    if receipt.order_id = oid and receipt.sku = line_sku and receipt.units = received_units
        and receipt.received_on = date_recorded then return; end if;
    raise exception using errcode = 'P0001', message = 'This receipt request was already used.';
  end if;
  if po.placed_on is null or date_recorded is null or date_recorded < po.placed_on
      or (not po.sample and date_recorded > current_date) then
    raise exception using errcode = 'P0001', message = 'Choose a receipt date on or after the order was placed, up to today.';
  end if;

  select quantity into ordered_units from public.meridian_purchase_lines where order_id = oid and sku = line_sku;
  select coalesce(sum(units), 0) into already_received from public.meridian_purchase_receipts
    where order_id = oid and sku = line_sku;
  if ordered_units is null or received_units is null or received_units < 1 or received_units > ordered_units - already_received then
    raise exception using errcode = 'P0001', message = 'Receipt quantity must be within the remaining units for that SKU.';
  end if;
  insert into public.meridian_purchase_receipts(id, order_id, sku, units, received_on, recorded_by)
  values ((payload->>'id')::uuid, oid, line_sku, received_units, date_recorded, auth.uid());
end;
$$;
revoke all on function meridian_private.write_purchase_order(uuid, uuid, text, jsonb) from public, anon;
grant execute on function meridian_private.write_purchase_order(uuid, uuid, text, jsonb) to authenticated;

create or replace function public.meridian_write_purchase_order(wid uuid, oid uuid, operation text, payload jsonb)
returns void language sql security invoker set search_path = '' as $$
  select meridian_private.write_purchase_order(wid, oid, operation, payload);
$$;
revoke all on function public.meridian_write_purchase_order(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.meridian_write_purchase_order(uuid, uuid, text, jsonb) to authenticated;

commit;
