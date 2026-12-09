-- Atomic, checked company workspace deletion.
-- The application must cancel paid subscriptions before calling this function.
-- Every tenant row is deleted in one PostgreSQL transaction. Any error aborts
-- the entire operation; the service-role-only RPC is the only deletion path.

create or replace function stockr_delete_company_workspace(
  p_company_id text,
  p_actor_user_id text
)
returns void
language plpgsql
security definer
set search_path = public
as $
declare
  affected_user_ids text[] := array[]::text[];
begin
  if nullif(trim(p_company_id), '') is null or nullif(trim(p_actor_user_id), '') is null then
    raise exception 'Company and actor are required.';
  end if;

  perform 1
    from stockr_memberships
   where company_id = p_company_id
     and user_id = p_actor_user_id
     and role = 'owner'
   for update;

  if not found then
    raise exception 'Only an owner of this company can delete its workspace.';
  end if;

  select coalesce(array_agg(user_id), array[]::text[])
    into affected_user_ids
    from stockr_memberships
   where company_id = p_company_id;

  -- Child records first. All predicates are explicitly company-scoped.
  delete from stockr_cycle_count_lines where company_id = p_company_id;
  delete from stockr_cycle_count_sessions where company_id = p_company_id;
  delete from stockr_material_request_lines where company_id = p_company_id;
  delete from stockr_material_requests where company_id = p_company_id;
  delete from stockr_inventory_reservations where company_id = p_company_id;
  delete from stockr_rfq_jobs where company_id = p_company_id;
  delete from stockr_price_observations where company_id = p_company_id;
  delete from stockr_supplier_offers where company_id = p_company_id;
  delete from stockr_sourcing_rules where company_id = p_company_id;
  delete from stockr_catalog_imports where company_id = p_company_id;
  delete from stockr_purchase_order_lines where company_id = p_company_id;
  delete from stockr_purchase_orders where company_id = p_company_id;
  delete from stockr_transactions where company_id = p_company_id;
  delete from stockr_operation_keys where company_id = p_company_id;
  delete from stockr_inventory where company_id = p_company_id;
  delete from stockr_tools where company_id = p_company_id;
  delete from stockr_projects where company_id = p_company_id;
  delete from stockr_access_codes where company_id = p_company_id;
  delete from stockr_materials where company_id = p_company_id;
  delete from stockr_locations where company_id = p_company_id;
  delete from stockr_suppliers where company_id = p_company_id;
  delete from stockr_sessions where company_id = p_company_id;
  delete from stockr_memberships where company_id = p_company_id;

  delete from stockr_companies where id = p_company_id;
  if not found then
    raise exception 'Company workspace was not found.';
  end if;

  -- Preserve users who belong to other companies. Remove credentials and
  -- sessions only for users whose final membership was deleted with this tenant.
  delete from stockr_sessions s
   where s.user_id = any(affected_user_ids)
     and not exists (select 1 from stockr_memberships m where m.user_id = s.user_id);

  delete from stockr_password_resets r
   where r.user_id = any(affected_user_ids)
     and not exists (select 1 from stockr_memberships m where m.user_id = r.user_id);

  delete from stockr_users u
   where u.id = any(affected_user_ids)
     and not exists (select 1 from stockr_memberships m where m.user_id = u.id);
end;
$$;

revoke all on function stockr_delete_company_workspace(text, text) from public;
grant execute on function stockr_delete_company_workspace(text, text) to service_role;
notify pgrst, 'reload schema';
