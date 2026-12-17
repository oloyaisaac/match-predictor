-- Fresh installations only. Never expose the service-role key to the browser.
create table public.match_predictions (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  home_team text not null, away_team text not null, match_date date, league text,
  inputs jsonb not null, scorelines jsonb,
  expected_home numeric(4,2) not null, expected_away numeric(4,2) not null,
  p_home numeric(4,1) not null, p_draw numeric(4,1) not null, p_away numeric(4,1) not null,
  p_1x numeric(4,1) not null, p_x2 numeric(4,1) not null, p_12 numeric(4,1) not null,
  p_over25 numeric(4,1) not null, p_under25 numeric(4,1) not null, p_btts numeric(4,1) not null,
  home_score smallint, away_score smallint, settled_at timestamptz,
  owner_hash text not null, fingerprint text not null,
  constraint match_predictions_owner_fingerprint_key unique (owner_hash, fingerprint)
);
alter table public.match_predictions enable row level security;
revoke all on public.match_predictions from anon, authenticated;
