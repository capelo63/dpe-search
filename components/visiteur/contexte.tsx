'use client';

import { createContext, useContext } from 'react';

const Visiteur = createContext(false);

export function VisiteurProvider({ actif, children }: { actif: boolean; children: React.ReactNode }) {
  return <Visiteur.Provider value={actif}>{children}</Visiteur.Provider>;
}

/** `true` : visiteur sans compte, recherche sans compte proposée (décidé par le serveur, cf. lib/visiteur-actif.ts). */
export const useRechercheSansCompte = () => useContext(Visiteur);
