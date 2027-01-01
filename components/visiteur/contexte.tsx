'use client';

import { createContext, useContext } from 'react';
import type { RefusDuJour } from '@/lib/quota-visiteur';

const Visiteur = createContext<{ actif: boolean; refus: RefusDuJour | null }>({ actif: false, refus: null });

export function VisiteurProvider({ actif, refus, children }: { actif: boolean; refus: RefusDuJour | null; children: React.ReactNode }) {
  return <Visiteur.Provider value={{ actif, refus }}>{children}</Visiteur.Provider>;
}

/** `true` : visiteur sans compte, recherche sans compte proposée (décidé par le serveur, cf. lib/visiteur-actif.ts). */
export const useRechercheSansCompte = () => useContext(Visiteur).actif;

/** Refus du jour déjà connu au chargement de la page (`null` : la recherche peut être lancée). */
export const useRefusConnu = () => useContext(Visiteur).refus;
