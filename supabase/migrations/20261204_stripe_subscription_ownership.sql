-- Persist the active Stripe customer/subscription for each company so
-- portal changes, cancellations and out-of-order webhook events are scoped.
alter table stockr_companies add column if not exists stripe_customer_id text;
alter table stockr_companies add column if not exists stripe_subscription_id text;

do $$
begin
  if exists (
    select 1
      from stockr_companies
     where nullif(trim(stripe_subscription_id), '') is not null
     group by btrim(stripe_subscription_id)
    having count(*) > 1
  ) then
    raise exception 'Duplicate Stripe subscription IDs exist across Stockr companies. Resolve ownership before applying this migration.';
  end if;
end;
$$;

create unique index if not exists stockr_stripe_subscription_unique_idx
  on stockr_companies (btrim(stripe_subscription_id))
  where nullif(btrim(stripe_subscription_id), '') is not null;

notify pgrst, 'reload schema';
