begin;

create table if not exists public.meridian_inventory_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.meridian_workspaces(id) on delete cascade,
  as_of date not null,
  sample boolean not null,
  sku_count integer not null check (sku_count between 1 and 40000),
  source_digest text not null check (source_digest ~ '^[0-9a-f]{64}$'),
  sales_csv text not null check (octet_length(sales_csv) between 1 and 3000000),
  inventory_csv text not null check (octet_length(inventory_csv) between 1 and 3000000),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id),
  unique (workspace_id, sample, source_digest)
);
create index if not exists meridian_inventory_snapshots_history
  on public.meridian_inventory_snapshots (workspace_id, as_of desc, created_at desc, id);

alter table public.meridian_inventory_snapshots enable row level security;
revoke all on public.meridian_inventory_snapshots from public, anon, authenticated;
grant select, insert on public.meridian_inventory_snapshots to authenticated;

drop policy if exists inventory_snapshot_read on public.meridian_inventory_snapshots;
create policy inventory_snapshot_read on public.meridian_inventory_snapshots for select to authenticated
  using (meridian_private.member_role(workspace_id) is not null);
drop policy if exists inventory_snapshot_insert on public.meridian_inventory_snapshots;
create policy inventory_snapshot_insert on public.meridian_inventory_snapshots for insert to authenticated
  with check (meridian_private.member_role(workspace_id) = 'manager' and created_by = (select auth.uid()));

commit;
