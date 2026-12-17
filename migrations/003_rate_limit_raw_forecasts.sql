-- Existing forecasts are intentionally not backfilled: old prices may already be calibrated.
alter table public.match_predictions add column if not exists raw_probabilities jsonb;

create table if not exists public.match_rate_limits (
  scope text not null,
  client_hash text not null,
  window_started timestamptz not null,
  hits integer not null,
  primary key (scope, client_hash)
);
alter table public.match_rate_limits enable row level security;
revoke all on public.match_rate_limits from public, anon, authenticated;

-- SECURITY DEFINER is restricted to service_role. Scope limits are fixed in the database,
-- not supplied by callers. Each IP gets a separate fixed 10-minute window per scope.
create or replace function public.match_rate_limit(p_scope text, p_key text)
returns integer language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_max integer; v_now timestamptz := clock_timestamp(); v_started timestamptz; v_hits integer;
begin
  v_max := case p_scope when 'prediction_read' then 120 when 'prediction_write' then 30 when 'ai' then 8 else null end;
  if v_max is null or p_key !~ '^[0-9a-f]{64}$' then raise exception 'Invalid rate limit request'; end if;
  insert into public.match_rate_limits(scope, client_hash, window_started, hits)
  values (p_scope, p_key, v_now, 1)
  on conflict (scope, client_hash) do update set
    window_started = case when match_rate_limits.window_started <= v_now - interval '10 minutes' then v_now else match_rate_limits.window_started end,
    hits = case when match_rate_limits.window_started <= v_now - interval '10 minutes' then 1 else match_rate_limits.hits + 1 end
  returning window_started, hits into v_started, v_hits;
  -- Opportunistic bounded cleanup. No raw IP addresses are stored.
  if random() < 0.01 then
    delete from public.match_rate_limits where ctid in
      (select ctid from public.match_rate_limits where window_started < v_now - interval '1 day' limit 100);
  end if;
  if v_hits > v_max then return least(600, greatest(1, ceil(extract(epoch from (v_started + interval '10 minutes' - v_now)))::integer)); end if;
  return 0;
end $$;
revoke all on function public.match_rate_limit(text, text) from public, anon, authenticated;
grant execute on function public.match_rate_limit(text, text) to service_role;
