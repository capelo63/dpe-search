-- Compteurs de la recherche sans compte (lib/quota-visiteur.ts) : purge au bout de 2 jours.
--
-- Purement additif : ne crée ni table ni colonne. Remplace seulement compteur_purger() (mêmes droits conservés) pour y ajouter les
-- portées « visiteur_* », et programme son exécution toutes les heures avec pg_cron. Sans cette programmation, la purge n'a lieu
-- qu'à l'occasion d'une réservation (une sur cinquante) : sans trafic, les empreintes resteraient plus longtemps que prévu.
-- Peut être rejouée sans effet supplémentaire.

create or replace function public.compteur_purger()
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.dpe_compteur where mis_a_jour < now() - interval '2 months';
  delete from public.dpe_compteur
   where portee in ('recherche_minute', 'affinage_heure', 'voir_heure', 'bdnb_alerte',
                    'visiteur_essai', 'visiteur_resultat', 'visiteur_global', 'visiteur_alerte')
     and mis_a_jour < now() - interval '2 days';
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    -- Tâche nommée : la reprogrammer remplace la précédente.
    perform cron.schedule('dpe-compteur-purge', '17 * * * *', 'select public.compteur_purger()');
  else
    raise notice 'pg_cron indisponible : la purge horaire des compteurs n''est pas programmée';
  end if;
end
$$;
