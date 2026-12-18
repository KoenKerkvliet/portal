-- Gedeelde cron-code voor de pg_cron-jobs die Edge Functions aanroepen.
-- Vereist: pg_cron, pg_net, pgcrypto en supabase_vault (staan al aan).
--
-- Waarom: de legacy API-sleutels (anon, service_role) staan uit. De oude jobs stuurden
-- de service_role-JWT als Bearer mee en kregen sindsdien op de gateway een 401
-- ("Legacy API keys are disabled"). cron.job_run_details meldt dan gewoon "succeeded",
-- want dat kijkt alleen of het HTTP-verzoek verstuurd is. Controleer dus altijd
-- net._http_response (zie onderaan).
--
-- Werking: de code zelf staat versleuteld in Vault ('cron_token'); de functies kennen
-- alleen de SHA-256 uit integration_config ('cron_token_sha256'), zie
-- supabase/functions/_shared/cronAuth.ts. Alle functies hieronder staan op
-- verify_jwt = false in config.toml. Opnieuw uitvoeren van stap 1 maakt een nieuwe code.
--
-- chat-digest gebruikt zijn eigen x-cron-secret (Vault 'cron_secret'), en
-- sync-emailit-audiences zijn eigen x-cron-token (zie sync-emailit-audiences-cron.sql).

-- 1. Code aanmaken: plat in Vault, hash in integration_config
do $$
declare
  t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from vault.secrets where name = 'cron_token';
  perform vault.create_secret(t, 'cron_token', 'Code waarmee pg_cron de Edge Functions aanroept');
  insert into public.integration_config (key, value)
  values ('cron_token_sha256', encode(extensions.digest(t, 'sha256'), 'hex'))
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

-- 2. Jobs (opnieuw) inplannen. cron.schedule met een bestaande naam overschrijft de job.
select cron.schedule('process-recurring-invoices', '5 * * * *', $$
  select net.http_post(
    url := 'https://gzrfnafjelhyveceebwj.supabase.co/functions/v1/process-recurring-invoices',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-token', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$$);

select cron.schedule('bunq-hourly-sync', '15 * * * *', $$
  select net.http_post(
    url := 'https://gzrfnafjelhyveceebwj.supabase.co/functions/v1/bunq-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-token', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_token')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$$);

select cron.schedule('daily-payment-reminders', '0 7 * * *', $$
  select net.http_post(
    url := 'https://gzrfnafjelhyveceebwj.supabase.co/functions/v1/send-payment-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-token', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_token')
    ),
    body := '{}'::jsonb
  );
$$);

select cron.schedule('weekly-unprocessed-reminder', '0 18 * * 5', $$
  select net.http_post(
    url := 'https://gzrfnafjelhyveceebwj.supabase.co/functions/v1/weekly-unprocessed-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-token', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_token')
    ),
    body := '{}'::jsonb
  );
$$);

-- chat-digest: alleen de (uitgeschakelde) anon-JWT eruit; het eigen x-cron-secret blijft.
select cron.schedule('wekelijkse-chat-digest', '0 6 * * 1', $$
  select net.http_post(
    url := 'https://gzrfnafjelhyveceebwj.supabase.co/functions/v1/chat-digest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret' limit 1)
    ),
    body := '{}'::jsonb
  );
$$);

-- Status: select status_code, content, created from net._http_response order by created desc limit 10;
