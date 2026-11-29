import { AppHeader } from '@/components/AppHeader';

/**
 * Layout du groupe (app) : toutes les pages "classiques" (accueil, historique,
 * shortlist, login, footer...) partagent le header global. /recherche en est
 * volontairement exclu (en dehors de ce groupe) : son propre en-tête (retour,
 * logo centré, progression, brief refonte UI) ne doit pas cohabiter avec le
 * header global, sous peine de doublon visuel encombrant en mobile.
 */
export default function AppGroupLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AppHeader />
      {children}
    </>
  );
}
