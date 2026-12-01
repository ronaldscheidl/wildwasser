-- Pegel alle 15 Minuten. Vercel-Cron im Hobby-Tarif kann nur täglich.
-- pg_cron und pg_net sind im Projekt schon vorhanden.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

insert into public.ww_job_secret (id, secret)
values (1, gen_random_uuid()::text || gen_random_uuid()::text)
on conflict (id) do nothing;

do $$
declare
  existing bigint;
begin
  select jobid into existing from cron.job where jobname = 'ww-pegel-15min';
  if existing is not null then
    perform cron.unschedule(existing);
  end if;
end $$;

select cron.schedule(
  'ww-pegel-15min',
  '*/15 * * * *',
  $cron$
  select net.http_post(
    url := 'https://jzsbjlhueqfeocwqqksk.supabase.co/functions/v1/ww-pegel',
    body := '{}'::jsonb,
    params := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-ww-cron', (select secret from public.ww_job_secret where id = 1)
    ),
    timeout_milliseconds := 120000
  );
  $cron$
);
