begin;
do $$
declare i integer; v integer;
begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='match_predictions' and column_name='scorelines') then raise exception 'missing scorelines'; end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='match_predictions' and column_name='raw_probabilities') then raise exception 'missing raw probabilities'; end if;
  if has_function_privilege('anon','public.match_rate_limit(text,text)','execute') then raise exception 'anon can use rate limiter'; end if;
  if not has_function_privilege('service_role','public.match_rate_limit(text,text)','execute') then raise exception 'service role cannot use rate limiter'; end if;
  for i in 1..9 loop
    v := public.match_rate_limit('ai',repeat('a',64));
    if (i <= 8 and v <> 0) or (i = 9 and v <= 0) then raise exception 'unexpected limit at %: %', i, v; end if;
  end loop;
end $$;
rollback;
