-- Stockr production health gate. Apply after schema.sql and all required
-- production migrations. Readiness remains blocked until every critical object
-- exists and row-level security is enabled on every tenant-owned table.
create or replace function stockr_production_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  required_tables text[] := array[
    'stockr_users','stockr_companies','stockr_memberships','stockr_sessions',
    'stockr_locations','stockr_materials','stockr_inventory','stockr_transactions',
    'stockr_purchase_orders','stockr_purchase_order_lines','stockr_access_codes',
    'stockr_projects','stockr_tools','stockr_operation_keys','stockr_rate_limits',
    'stockr_storage_zones','stockr_storage_bins','stockr_inventory_reservations',
    'stockr_material_requests','stockr_material_request_lines',
    'stockr_cycle_count_sessions','stockr_cycle_count_lines','stockr_password_resets',
    'stockr_catalog_imports','stockr_price_observations','stockr_rfq_jobs',
    'stockr_suppliers','stockr_supplier_offers','stockr_sourcing_rules'
  ];
  required_functions text[] := array[
    'stockr_replace_company_state','stockr_rate_hit','stockr_bump_inventory',
    'stockr_apply_inventory_action','stockr_apply_inventory_action_once',
    'stockr_apply_inventory_batch_once','stockr_create_purchase_order',
    'stockr_receive_purchase_order','stockr_receive_purchase_order_once',
    'stockr_dashboard_summary','stockr_create_inventory_reservation',
    'stockr_submit_cycle_count_once','stockr_set_cycle_count_line',
    'stockr_catalog_facets','stockr_reports_summary','stockr_import_catalog_batch',
    'stockr_consume_password_reset'
  ];
  missing_tables text[];
  missing_functions text[];
  missing_rls_tables text[];
  insecure_functions text[];
  unsafe_policies text[];
  missing_indexes text[];
  missing_columns text[];
begin
  select coalesce(array_agg(t.name), array[]::text[])
    into missing_tables
    from unnest(required_tables) as t(name)
   where to_regclass(format('public.%I', t.name)) is null;

  select coalesce(array_agg(t.name), array[]::text[])
    into missing_functions
    from unnest(required_functions) as t(name)
   where not exists (
     select 1 from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = t.name
   );

  select coalesce(array_agg(t.name), array[]::text[])
    into missing_rls_tables
    from unnest(required_tables) as t(name)
    join pg_class c on c.oid = to_regclass(format('public.%I', t.name))
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relrowsecurity = false;

  select coalesce(array_agg(t.name), array[]::text[])
    into insecure_functions
    from unnest(required_functions) as t(name)
   where not exists (
     select 1
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = t.name
        and p.prosecdef
        and has_function_privilege('service_role', p.oid, 'EXECUTE')
        and not exists (
          select 1
            from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
   );

  select coalesce(array_agg(distinct t.name), array[]::text[])
    into unsafe_policies
    from unnest(required_tables) as t(name)
    join pg_class c on c.oid = to_regclass(format('public.%I', t.name))
    join pg_policy pol on pol.polrelid = c.oid
   where (
       0 = any(pol.polroles)
       or (select oid from pg_roles where rolname = 'anon') = any(pol.polroles)
       or (select oid from pg_roles where rolname = 'authenticated') = any(pol.polroles)
     )
     and (
       coalesce(pg_get_expr(pol.polqual, pol.polrelid), 'false') <> 'false'
       or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), 'false') <> 'false'
     );

  select coalesce(array_agg(t.name), array[]::text[])
    into missing_columns
    from unnest(array[
      'play_product_id','play_purchase_token','play_expires_at','play_last_checked_at',
      'stripe_customer_id','stripe_subscription_id'
    ]) as t(name)
   where not exists (
     select 1 from information_schema.columns col
      where col.table_schema = 'public'
        and col.table_name = 'stockr_companies'
        and col.column_name = t.name
   );

  select coalesce(array_agg(t.name), array[]::text[])
    into missing_indexes
    from unnest(array[
      'stockr_play_purchase_token_unique_idx',
      'stockr_stripe_subscription_unique_idx'
    ]) as t(name)
   where to_regclass(format('public.%I', t.name)) is null;

  return jsonb_build_object(
    'ok',
      cardinality(missing_tables) = 0
      and cardinality(missing_functions) = 0
      and cardinality(missing_rls_tables) = 0
      and cardinality(insecure_functions) = 0
      and cardinality(unsafe_policies) = 0
      and cardinality(missing_indexes) = 0
      and cardinality(missing_columns) = 0,
    'missing_tables', missing_tables,
    'missing_functions', missing_functions,
    'missing_rls_tables', missing_rls_tables,
    'insecure_functions', insecure_functions,
    'unsafe_policies', unsafe_policies,
    'missing_indexes', missing_indexes,
    'missing_columns', missing_columns,
    'checked_at', now()
  );
end;
$$;

revoke all on function stockr_production_health() from public;
grant execute on function stockr_production_health() to service_role;
notify pgrst, 'reload schema';
