alter table stockr_companies add column if not exists play_last_checked_at timestamptz;

-- A Google Play subscription purchase token may belong to only one Stockr
-- company. Prevent a valid token from being replayed to claim paid access in
-- multiple independent workspaces.
do $$
begin
  if exists (
    select 1
      from stockr_companies
     where nullif(trim(play_purchase_token), '') is not null
     group by btrim(play_purchase_token)
    having count(*) > 1
  ) then
    raise exception 'Duplicate Google Play purchase tokens exist across Stockr companies. Resolve ownership before applying this migration.';
  end if;
end;
$$;

create unique index if not exists stockr_play_purchase_token_unique_idx
  on stockr_companies (btrim(play_purchase_token))
  where nullif(btrim(play_purchase_token), '') is not null;

notify pgrst, 'reload schema';
