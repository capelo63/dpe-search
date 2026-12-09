/**
 * Adresse de contact (NEXT_PUBLIC_CONTACT_EMAIL, à définir dans Vercel ; lue à la compilation).
 * Non définie ou invalide : le pied de page renvoie vers la page /contact, sans lien mailto.
 */
const RAW = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() ?? '';
export const CONTACT_EMAIL = /^[^\s@<>"',;:]+@[^\s@<>"',;:]+\.[^\s@<>"',;:]+$/.test(RAW) ? RAW : null;

/** Lien du « Contact » : mailto si l'adresse est configurée, sinon la page /contact. */
export const CONTACT_HREF = CONTACT_EMAIL ? `mailto:${CONTACT_EMAIL}` : '/contact';
