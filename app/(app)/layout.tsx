import { AppHeader } from '@/components/AppHeader';
import { SiteFooter } from '@/components/SiteFooter';

/**
 * Layout du groupe (app) : toutes les pages "classiques" (accueil, historique,
 * shortlist, login...) partagent le header global et le pied de page. /recherche en est
 * volontairement exclu (en dehors de ce groupe) : son propre en-tête (retour,
 * logo centré, progression, brief refonte UI) ne doit pas cohabiter avec le
 * header global, sous peine de doublon visuel encombrant en mobile.
 */
export default function AppGroupLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AppHeader />
      {children}
      <SiteFooter />
    </>
  );
}
