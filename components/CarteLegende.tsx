'use client';

import { useEffect, useState } from 'react';
import { COPY } from '@/lib/copy';

// Pastilles de la légende : mêmes classes que les marqueurs réels
// (createMarkerElement dans CarteCandidats.tsx), en plus petit.
const PIN_BASE = 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold';

/**
 * Légende de la carte des résultats. Repliable : ouverte d'office sur grand écran,
 * repliée sur mobile (le bouton garde une cible tactile de 44 px).
 */
export function CarteLegende() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(window.matchMedia('(min-width: 1024px)').matches);
  }, []);
  const L = COPY.results.mapLegend;

  return (
    <div className="mt-3 rounded-card border border-border bg-card text-xs text-muted-foreground" data-testid="map-legend">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="map-legend-list"
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-[44px] w-full items-center justify-between px-3 text-left font-bold text-ink"
      >
        {L.toggle}
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      <ul id="map-legend-list" hidden={!open} className="space-y-2 px-3 pb-3">
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className={`${PIN_BASE} bg-primary text-white`}>1</span>
          {L.top}
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className={`${PIN_BASE} border-2 border-ink bg-white text-ink`}>2</span>
          {L.exact}
        </li>
        <li className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`${PIN_BASE} border-2 border-dashed border-ink bg-white text-ink ring-4 ring-primary/25`}
          >
            3
          </span>
          {L.approx}
        </li>
        <li className="pl-8">{L.rank}</li>
      </ul>
    </div>
  );
}
