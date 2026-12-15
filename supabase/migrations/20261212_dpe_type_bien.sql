-- Type de bien recherché (maison / appartement), facultatif : filtre `type_batiment` de l'ADEME.
-- NULL = peu importe (anciennes recherches comprises). Colonne facultative : l'application fonctionne sans
-- (QUERY_OPTIONAL_COLUMNS : la recherche aboutit, seul le choix n'est pas mémorisé).
alter table dpe_search_query
  add column if not exists type_bien text
  check (type_bien is null or type_bien in ('maison', 'appartement'));
