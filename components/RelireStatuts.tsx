'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { pagePeutEtrePerimee } from '@/lib/statuts-en-cours';

/** Relit la page du serveur à son ouverture quand un statut a été enregistré dans l'onglet (lecture de la base seule). */
export function RelireStatuts() {
  const router = useRouter();
  useEffect(() => {
    if (pagePeutEtrePerimee()) router.refresh();
  }, [router]);
  return null;
}
