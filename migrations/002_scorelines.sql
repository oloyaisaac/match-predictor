-- Safe for existing installations and fresh installations made with 001.
alter table public.match_predictions add column if not exists scorelines jsonb;
