-- Staging-only tenant-isolation smoke test for Stockr.
-- Run against a disposable/staging Stockr Supabase project after applying
-- schema.sql and every required migration. All fixture rows are rolled back.
begin;

insert into stockr_companies (id, name, slug, plan, plan_status)
values
  ('stockr_tenant_test_a', 'Stockr Tenant Test A', 'stockr-tenant-test-a', 'starter', 'active'),
  ('stockr_tenant_test_b', 'Stockr Tenant Test B', 'stockr-tenant-test-b', 'starter', 'active');

insert into stockr_locations (id, company_id, name, type)
values
  ('stockr_tenant_test_loc_a', 'stockr_tenant_test_a', 'Test A Location', 'warehouse'),
  ('stockr_tenant_test_loc_b', 'stockr_tenant_test_b', 'Test B Location', 'warehouse');

insert into stockr_materials (id, company_id, name, unit)
values
  ('stockr_tenant_test_mat_a', 'stockr_tenant_test_a', 'Test A Material', 'each'),
  ('stockr_tenant_test_mat_b', 'stockr_tenant_test_b', 'Test B Material', 'each');

do $$
begin
  begin
    perform stockr_apply_inventory_action(
      'stockr_tenant_test_a',
      'stockr_tenant_test_cross_material',
      'receive',
      'stockr_tenant_test_mat_b',
      1,
      null,
      'stockr_tenant_test_loc_a',
      '',
      'tenant isolation test',
      'staging test'
    );
    raise exception 'TENANT_TEST_FAILURE: cross-company material was accepted';
  exception when others then
    if sqlerrm like 'TENANT_TEST_FAILURE:%' then raise; end if;
    if sqlerrm not like '%Material does not belong to this company%' then raise; end if;
  end;

  begin
    perform stockr_apply_inventory_action(
      'stockr_tenant_test_a',
      'stockr_tenant_test_cross_location',
      'receive',
      'stockr_tenant_test_mat_a',
      1,
      null,
      'stockr_tenant_test_loc_b',
      '',
      'tenant isolation test',
      'staging test'
    );
    raise exception 'TENANT_TEST_FAILURE: cross-company location was accepted';
  exception when others then
    if sqlerrm like 'TENANT_TEST_FAILURE:%' then raise; end if;
    if sqlerrm not like '%Destination location does not belong to this company%' then raise; end if;
  end;
end;
$$;

-- Verify that anonymous access cannot read either fixture company. A denied
-- SQL privilege is also an acceptable secure outcome.
set local role anon;
do $$
begin
  begin
    if exists (
      select 1 from stockr_companies
      where id in ('stockr_tenant_test_a', 'stockr_tenant_test_b')
    ) then
      raise exception 'TENANT_TEST_FAILURE: anonymous role read tenant companies';
    end if;
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
reset role;

rollback;
