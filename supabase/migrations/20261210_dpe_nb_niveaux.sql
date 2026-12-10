-- Nombre TOTAL de niveaux de l'immeuble annoncé (« Étage 5/6 » -> 6), facultatif.
-- Distinct de nb_niveau_max (plafond historique). Colonne facultative : l'application fonctionne sans
-- (le critère est alors « non vérifié » et un bandeau le signale).
alter table dpe_search_query
  add column if not exists nb_niveaux integer
  check (nb_niveaux is null or (nb_niveaux between 1 and 60));
