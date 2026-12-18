-- Allow reorder tasks in the original workspace and claim existing preview invitations.
begin;

alter policy action_insert on public.meridian_actions with check (
  meridian_private.member_role(workspace_id) is not null and (
    dataset_id in ('uci-retail-ii', 'reorder-planner') or exists (
      select 1 from public.meridian_datasets d
      where d.id::text = dataset_id and d.workspace_id = meridian_actions.workspace_id
    )
  )
);

alter policy action_update on public.meridian_actions with check (
  meridian_private.member_role(workspace_id) is not null and (
    dataset_id in ('uci-retail-ii', 'reorder-planner') or exists (
      select 1 from public.meridian_datasets d
      where d.id::text = dataset_id and d.workspace_id = meridian_actions.workspace_id
    )
  )
);

create or replace function meridian_private.claim_membership() returns void
language sql security definer set search_path = '' as $$
  update public.meridian_members m
  set user_id = u.id, name = coalesce(nullif(u.raw_user_meta_data->>'display_name', ''), u.email)
  from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
    and m.email = lower(u.email) and m.user_id is null
$$;
revoke all on function meridian_private.claim_membership() from public, anon;
grant execute on function meridian_private.claim_membership() to authenticated;

create or replace function meridian_v2_private.claim_membership() returns void
language sql security definer set search_path = '' as $$
  update public.meridian_v2_members m
  set user_id = u.id, name = coalesce(nullif(u.raw_user_meta_data->>'display_name', ''), u.email)
  from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
    and m.email = lower(u.email) and m.user_id is null
$$;
revoke all on function meridian_v2_private.claim_membership() from public, anon;
grant execute on function meridian_v2_private.claim_membership() to authenticated;

create or replace function public.meridian_unified_bootstrap() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  perform meridian_v2_private.claim_membership();
  if not exists (select 1 from public.meridian_v2_members where user_id = auth.uid()) then
    perform public.meridian_bootstrap();
  else
    perform meridian_private.claim_membership();
  end if;
end
$$;
revoke all on function public.meridian_unified_bootstrap() from public, anon;
grant execute on function public.meridian_unified_bootstrap() to authenticated;

commit;
