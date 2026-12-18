-- Plafond global du formulaire de contact (30 envois par 24 h) : une ligne par envoi RÉUSSI, avec sa date et rien
-- d'autre (ni message, ni adresse e-mail, ni IP). Le plafond protège le quota Brevo, partagé avec les e-mails de
-- connexion. À jouer manuellement dans le SQL Editor Supabase, une fois, avant d'activer le formulaire en production.
--
-- Accès : AUCUN accès public. RLS activée sans aucune policy, et tous les droits retirés à anon et authenticated.
-- Seule la clé « service role » (variable serveur SUPABASE_SERVICE_ROLE_KEY, jamais exposée au navigateur) peut lire
-- et écrire, depuis lib/contact-quota.ts. Elle contourne la RLS par conception.

create table if not exists public.dpe_contact_envoi (
  envoye_le timestamptz not null default now()
);

create index if not exists dpe_contact_envoi_envoye_le_idx on public.dpe_contact_envoi (envoye_le);

alter table public.dpe_contact_envoi enable row level security;

-- Aucune policy : avec la RLS activée, anon et authenticated ne voient ni n'écrivent rien. On retire aussi les droits
-- (ceinture et bretelles : une policy ajoutée par erreur plus tard n'ouvrirait pas la table sans un nouveau grant).
revoke all on table public.dpe_contact_envoi from anon, authenticated;

-- La clé « service role » contourne la RLS mais PAS les droits SQL de la table : sans ce grant, PostgREST répond
-- HTTP 403, code 42501 (« permission denied for table dpe_contact_envoi »). Droits minimaux : lire (compter) et insérer.
grant select, insert on table public.dpe_contact_envoi to service_role;
