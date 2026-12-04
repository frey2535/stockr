-- Stockr production health gate. Apply after schema.sql and all required
-- production migrations. The application refuses readiness until these checks pass.
create or replace function stockr_production_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  required_tables text[] := array[
    'stockr_users',
    'stockr_companies',
    'stockr_memberships',
    'stockr_sessions',
    'stockr_locations',
    'stockr_materials',
    'stockr_inventory',
    'stockr_transactions',
    'stockr_purchase_orders',
    'stockr_purchase_order_lines',
    'stockr_access_codes',
    'stockr_projects',
    'stockr_tools',
    'stockr_operation_keys',
    'stockr_rate_limits',
    'stockr_storage_zones',
    'stockr_storage_bins',
    'stockr_inventory_reservations',
    'stockr_material_requests',
    'stockr_material_request_lines',
    'stockr_cycle_count_sessions',
    'stockr_cycle_count_lines',
    'stockr_password_resets'
  ];
  required_functions text[] := array[
    'stockr_replace_company_state',
    'stockr_rate_hit',
    'stockr_apply_inventory_action',
    'stockr_apply_inventory_action_once',
    'stockr_apply_inventory_batch_once',
    'stockr_create_purchase_order',
    'stockr_receive_purchase_order',
    'stockr_dashboard_summary',
    'stockr_create_inventory_reservation',
    'stockr_submit_cycle_count_once',
    'stockr_catalog_facets'
  ];
  missing_tables text[];
  missing_functions text[];
begin
  select coalesce(array_agg(name), array[]::text[])
    into missing_tables
    from unnest(required_tables) as name
   where to_regclass(format('public.%I', name)) is null;

  select coalesce(array_agg(name), array[]::text[])
    into missing_functions
    from unnest(required_functions) as name
   where not exists (
     select 1 from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = name
   );

  return jsonb_build_object(
    'ok', cardinality(missing_tables) = 0 and cardinality(missing_functions) = 0,
    'missing_tables', missing_tables,
    'missing_functions', missing_functions,
    'checked_at', clock_timestamp()
  );
end;
$$;

revoke all on function stockr_production_health() from public;
grant execute on function stockr_production_health() to service_role;

notify pgrst, 'reload schema';
