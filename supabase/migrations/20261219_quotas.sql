-- Quotas et limites de débit partagés entre instances.
--
-- Purement additif : une nouvelle table et de nouvelles fonctions ; rien de ce qui existe n'est modifié. Preview et production
-- partagent la même base : le code actuel continue de fonctionner une fois cette migration jouée avant le déploiement.
--
-- `dpe_compteur` est écrite UNIQUEMENT côté serveur (clé « service role »), jamais depuis le navigateur : aucune policy,
-- aucun droit pour public / anon / authenticated. Surtout, aucun compteur n'est stocké sur une table que l'utilisateur peut
-- modifier (il a UPDATE/DELETE sur ses recherches) : il ne pourrait pas remettre son quota à zéro.
--
-- Exemples de lignes (portee, cle, periode) :
--   (recherche_mois,      <user_id>,  2026-12)               recherches décomptées du mois civil (Europe/Paris)
--   (recherche_minute,    <user_id>,  2026-12-19T17:22)      limite de débit des recherches
--   (affinage_recherche,  <query_id>, all)                   affinages d'une recherche
--   (affinage_heure,      <user_id>,  2026-12-19T17)         affinages par heure et par compte
--   (bdnb_global,         all,        2026-12)               requêtes BDNB du mois, tous utilisateurs confondus

create table if not exists public.dpe_compteur (
  portee      text        not null,
  cle         text        not null,
  periode     text        not null,
  valeur      integer     not null default 0 check (valeur >= 0),
  mis_a_jour  timestamptz not null default now(),
  primary key (portee, cle, periode)
);

alter table public.dpe_compteur enable row level security;
-- Aucune policy : la RLS refuse tout aux rôles qui n'ont pas BYPASSRLS (anon, authenticated).
revoke all on table public.dpe_compteur from public, anon, authenticated;
grant select, insert, update, delete on table public.dpe_compteur to service_role;

-- Période d'un instant, calculée par la base (fuseau Europe/Paris), jamais par l'horloge du client ou de Node.
-- Granularités : mois (2026-12), jour (2026-12-19), heure (2026-12-19T17), minute (2026-12-19T17:22), tout (all).
create or replace function public.compteur_periode(p_granularite text, p_at timestamptz default now())
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case p_granularite
    when 'mois'   then to_char(p_at at time zone 'Europe/Paris', 'YYYY-MM')
    when 'jour'   then to_char(p_at at time zone 'Europe/Paris', 'YYYY-MM-DD')
    when 'heure'  then to_char(p_at at time zone 'Europe/Paris', 'YYYY-MM-DD"T"HH24')
    when 'minute' then to_char(p_at at time zone 'Europe/Paris', 'YYYY-MM-DD"T"HH24:MI')
    when 'tout'   then 'all'
    else null
  end;
$$;

-- Fin de la période (instant du renouvellement) : 1er du mois suivant à 00:00 Paris pour « mois », etc. ; null pour « tout ».
create or replace function public.compteur_fin_periode(p_granularite text, p_at timestamptz default now())
returns timestamptz
language sql
stable
set search_path = public, pg_temp
as $$
  select case p_granularite
    when 'mois'   then (date_trunc('month',  p_at at time zone 'Europe/Paris') + interval '1 month')  at time zone 'Europe/Paris'
    when 'jour'   then (date_trunc('day',    p_at at time zone 'Europe/Paris') + interval '1 day')    at time zone 'Europe/Paris'
    when 'heure'  then (date_trunc('hour',   p_at at time zone 'Europe/Paris') + interval '1 hour')   at time zone 'Europe/Paris'
    when 'minute' then (date_trunc('minute', p_at at time zone 'Europe/Paris') + interval '1 minute') at time zone 'Europe/Paris'
    else null
  end;
$$;

-- Purge : lignes de plus de 2 mois, et lignes de minute / d'heure / de jour de plus de 2 jours.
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

-- Réservation atomique : incrémente de p_delta SEULEMENT si valeur + p_delta <= p_limite. Une seule instruction
-- (insert ... on conflict do update ... where) : deux envois simultanés ne peuvent pas dépasser la limite.
-- Renvoie : ok, valeur (après réservation, ou valeur actuelle si refus), periode (à repasser à liberer_compteur),
-- renouvellement (fin de la période), reessayer_dans (secondes jusqu'au renouvellement).
create or replace function public.reserver_compteur(
  p_portee text, p_cle text, p_granularite text, p_limite integer, p_delta integer default 1
)
returns table (ok boolean, valeur integer, periode text, renouvellement timestamptz, reessayer_dans integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_periode text := public.compteur_periode(p_granularite);
  v_fin     timestamptz := public.compteur_fin_periode(p_granularite);
  v_valeur  integer;
  v_ok      boolean;
  v_attente integer := case when public.compteur_fin_periode(p_granularite) is null then null
                            else greatest(1, ceil(extract(epoch from (public.compteur_fin_periode(p_granularite) - now())))::integer) end;
begin
  if v_periode is null then raise exception 'granularité inconnue : %', p_granularite; end if;
  if p_delta < 1 or p_limite < 0 then raise exception 'paramètres invalides'; end if;

  -- Purge opportuniste, une fois sur cinquante environ.
  if random() < 0.02 then perform public.compteur_purger(); end if;

  insert into public.dpe_compteur as c (portee, cle, periode, valeur, mis_a_jour)
  select p_portee, p_cle, v_periode, p_delta, now()
   where p_delta <= p_limite
  on conflict on constraint dpe_compteur_pkey do update
     set valeur = c.valeur + p_delta, mis_a_jour = now()
   where c.valeur + p_delta <= p_limite
  returning c.valeur into v_valeur;

  v_ok := found;
  if not v_ok then
    select c.valeur into v_valeur from public.dpe_compteur c
     where c.portee = p_portee and c.cle = p_cle and c.periode = v_periode;
  end if;

  return query select v_ok, coalesce(v_valeur, 0), v_periode, v_fin, v_attente;
end;
$$;

-- Remboursement : décrémente sans passer sous 0. `p_periode` est celle renvoyée par reserver_compteur (un remboursement
-- tardif, à cheval sur deux mois, retourne au compteur de la période d'origine).
create or replace function public.liberer_compteur(p_portee text, p_cle text, p_periode text, p_delta integer default 1)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_valeur integer;
begin
  if p_delta < 1 then raise exception 'paramètres invalides'; end if;
  update public.dpe_compteur c
     set valeur = greatest(c.valeur - p_delta, 0), mis_a_jour = now()
   where c.portee = p_portee and c.cle = p_cle and c.periode = p_periode
  returning c.valeur into v_valeur;
  return coalesce(v_valeur, 0);
end;
$$;

-- Lecture sans réservation (affichage du quota restant).
create or replace function public.lire_compteur(p_portee text, p_cle text, p_granularite text)
returns table (valeur integer, periode text, renouvellement timestamptz, reessayer_dans integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_periode text := public.compteur_periode(p_granularite);
  v_fin     timestamptz := public.compteur_fin_periode(p_granularite);
  v_valeur  integer;
begin
  if v_periode is null then raise exception 'granularité inconnue : %', p_granularite; end if;
  select c.valeur into v_valeur from public.dpe_compteur c
   where c.portee = p_portee and c.cle = p_cle and c.periode = v_periode;
  return query select coalesce(v_valeur, 0), v_periode, v_fin,
                      case when v_fin is null then null else greatest(1, ceil(extract(epoch from (v_fin - now())))::integer) end;
end;
$$;

-- Droits : les fonctions sont exécutables par service_role UNIQUEMENT (par défaut, PostgreSQL les ouvre à public).
revoke all on function public.compteur_periode(text, timestamptz)                     from public, anon, authenticated;
revoke all on function public.compteur_fin_periode(text, timestamptz)                 from public, anon, authenticated;
revoke all on function public.compteur_purger()                                       from public, anon, authenticated;
revoke all on function public.reserver_compteur(text, text, text, integer, integer)   from public, anon, authenticated;
revoke all on function public.liberer_compteur(text, text, text, integer)             from public, anon, authenticated;
revoke all on function public.lire_compteur(text, text, text)                         from public, anon, authenticated;

grant execute on function public.compteur_periode(text, timestamptz)                   to service_role;
grant execute on function public.compteur_fin_periode(text, timestamptz)               to service_role;
grant execute on function public.compteur_purger()                                     to service_role;
grant execute on function public.reserver_compteur(text, text, text, integer, integer) to service_role;
grant execute on function public.liberer_compteur(text, text, text, integer)           to service_role;
grant execute on function public.lire_compteur(text, text, text)                       to service_role;
