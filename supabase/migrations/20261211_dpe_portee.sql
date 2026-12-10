-- Portée du DPE ADEME : « immeuble » (diagnostic de l'immeuble entier) ou « logement ».
-- Colonne facultative : l'application fonctionne sans (le type de DPE n'est alors pas conservé : un DPE d'immeuble est
-- traité comme un logement et un bandeau le signale).
alter table dpe_candidate
  add column if not exists ademe_portee text
  check (ademe_portee is null or ademe_portee in ('immeuble', 'logement'));
