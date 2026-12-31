-- Retour arrière : retire la tâche horaire et rétablit compteur_purger() de 20261219_quotas.sql. L'extension pg_cron est laissée.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'dpe-compteur-purge';
  end if;
end
$$;

create or replace function public.compteur_purger()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.dpe_compteur where mis_a_jour < now() - interval '2 months';
  delete from public.dpe_compteur
   where portee in ('recherche_minute', 'affinage_heure', 'voir_heure', 'bdnb_alerte')
     and mis_a_jour < now() - interval '2 days';
$$;
