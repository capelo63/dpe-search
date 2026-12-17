'use client';

import { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { ScoredCandidate } from '@/lib/scoring';
import { toTitleCase, streetOnly, hasStreetNumber } from '@/lib/format-address';
import { COPY } from '@/lib/copy';
import { initialMapCenter } from '@/lib/map-center';
import { hasMapPosition } from '@/lib/geo-france';
import { anneeAffichee } from '@/lib/annee-affichee';

// Tuiles IGN Plan v2, Géoplateforme, licence ouverte — aucune clé requise.
// ⚠️ Piège vérifié empiriquement (curl direct, tuiles réelles récupérées) :
// malgré le chemin /tms/1.0.0/, cet endpoint sert en réalité un schéma XYZ
// standard (pas de flip d'axe Y). Passer scheme: 'tms' sur la source raster
// pointe vers des Y qui n'existent pas dès qu'on dépasse le zoom ~8-9 (404
// systématique) — testé et confirmé : la carte reste vide avec 'tms'.
const IGN_TILES_URL = 'https://data.geopf.fr/tms/1.0.0/GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2/{z}/{x}/{y}.png';
const IGN_ATTRIBUTION = '© <a href="https://www.ign.fr/" target="_blank" rel="noreferrer">IGN</a>';

function popupHtml(c: ScoredCandidate, rank: number): string {
  const streetView =
    hasMapPosition(c)
      ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${c.latitude},${c.longitude}`
      : null;
  // URL de recherche Pappers Immobilier construite à partir de l'adresse —
  // pattern non vérifié par curl (contrairement à BAN/ADEME/BDNB), à confirmer.
  const approx = !hasStreetNumber(c.adresse);
  const adresse = toTitleCase(streetOnly(c.adresse)) + (approx ? ` ${COPY.results.noNumberSuffix}` : '');
  const pappers = `https://immobilier.pappers.fr/recherche?q=${encodeURIComponent(adresse)}`;

  return `
    <div style="font-family:inherit;font-size:13px;line-height:1.5;min-width:190px;color:#14213D">
      <div style="font-weight:800;margin-bottom:4px">${rank}. ${escapeHtml(adresse)}</div>
      ${approx ? `<div style="font-style:italic">${escapeHtml(COPY.results.approxPosition)}</div>` : ''}
      <div>DPE ${escapeHtml(c.consoEp?.toString() ?? '–')} kWh/m²/an · ${escapeHtml(c.emissionGes?.toString() ?? '–')} kgCO2/m²/an</div>
      <div>Nb niveaux : ${c.bdnbNbNiveau ?? '–'} · Nb lots : ${c.bdnbNbLots ?? '–'} · ${anneeAffichee(c)?.kind === 'periode' ? 'Période' : 'Année'} : ${escapeHtml(anneeAffichee(c)?.value ?? '–')}</div>
      <div style="margin-top:6px;display:flex;gap:10px">
        ${streetView ? `<a href="${streetView}" target="_blank" rel="noreferrer">Street View</a>` : ''}
        <a href="${pappers}" target="_blank" rel="noreferrer">Pappers</a>
      </div>
    </div>
  `;
}

function escapeHtml(s: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return s.replace(/[&<>"']/g, (c) => map[c]);
}

/**
 * Pin numéroté (ordre de la liste de résultats) : le n°1 (meilleur classé)
 * en accent et plus gros, les autres en blanc/encre. Un élément custom
 * (plutôt que le marker SVG par défaut de MapLibre) doit être enveloppé
 * nous-mêmes dans un conteneur extérieur : MapLibre pose son translate() de
 * positionnement directement SUR l'élément fourni, un transform CSS dessus
 * (survol, cf. .dpe-marker-highlighted) l'écraserait sinon — même piège que
 * l'ancien marker SVG, cf. app/globals.css.
 */
function createMarkerElement(rank: number, isTop: boolean, approx: boolean): HTMLDivElement {
  const outer = document.createElement('div');
  const pin = document.createElement('div');
  pin.className = [
    'dpe-pin flex items-center justify-center rounded-full font-extrabold',
    isTop
      ? 'h-9 w-9 bg-primary text-base text-white shadow-[0_2px_6px_rgba(20,33,61,0.35)]'
      : 'h-7 w-7 border-2 border-ink bg-white text-xs text-ink shadow-[0_2px_6px_rgba(20,33,61,0.25)]',
  ].join(' ');
  if (approx) {
    // Position approximative (adresse sans numéro : centre de la rue) : contour en pointillés + halo.
    pin.setAttribute('data-approx', 'true');
    pin.classList.add('border-2', 'border-dashed', 'ring-4', 'ring-primary/25');
  }
  pin.textContent = String(rank);
  outer.appendChild(pin);
  return outer;
}

export function CarteCandidats({
  candidates,
  selectedId,
  onMarkerClick,
  firstCodePostal,
  communeCenter,
}: {
  /** Déjà triés par probabilité décroissante — le rang affiché = position + 1. */
  candidates: ScoredCandidate[];
  selectedId: string | null;
  onMarkerClick: (id: string) => void;
  /** Premier code postal de la recherche : centre de départ de la carte (avant le cadrage sur les repères). */
  firstCodePostal?: string | null;
  /** Centre de la commune [lng, lat] (serveur) : utilisé seulement si aucun candidat n'est localisable. */
  communeCenter?: [number, number] | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const fittedRef = useRef(false);
  const onMarkerClickRef = useRef(onMarkerClick);
  onMarkerClickRef.current = onMarkerClick;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const start = initialMapCenter(candidates, firstCodePostal, communeCenter);
    mapRef.current = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          ign: {
            type: 'raster',
            tiles: [IGN_TILES_URL],
            tileSize: 256,
            attribution: IGN_ATTRIBUTION,
          },
        },
        layers: [{ id: 'ign', type: 'raster', source: 'ign' }],
      },
      center: start.center, // écrasé par le fitBounds au 1er rendu des repères
      zoom: start.zoom,
    });
    mapRef.current.addControl(new maplibregl.NavigationControl(), 'top-right');

    // État de la caméra exposé en attributs (lecture par les tests et le diagnostic) : centre [lng, lat] et zoom.
    const el = containerRef.current;
    const sync = () => {
      const m = mapRef.current;
      if (!m) return;
      const c = m.getCenter();
      el.dataset.center = `${c.lng.toFixed(4)},${c.lat.toFixed(4)}`;
      el.dataset.zoom = m.getZoom().toFixed(2);
    };
    mapRef.current.on('moveend', sync);
    sync();

    const map = mapRef.current;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    function render() {
      if (!map) return;
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();

      const withCoords = candidates
        .map((c, index) => ({ c, rank: index + 1 }))
        // Position absente, nulle, non finie ou hors de France (adresse non géocodée : point du golfe de Guinée) :
        // ni repère, ni cadrage. Le candidat reste dans la liste (« Position non disponible sur la carte »).
        .filter((e): e is { c: ScoredCandidate & { latitude: number; longitude: number }; rank: number } => hasMapPosition(e.c));

      for (const { c, rank } of withCoords) {
        const element = createMarkerElement(rank, rank === 1, !hasStreetNumber(c.adresse));
        const marker = new maplibregl.Marker({ element })
          .setLngLat([c.longitude, c.latitude])
          .setPopup(new maplibregl.Popup({ offset: 24 }).setHTML(popupHtml(c, rank)))
          .addTo(map);

        element.style.cursor = 'pointer';
        element.addEventListener('click', () => onMarkerClickRef.current(c.id));

        markersRef.current.set(c.id, marker);
      }

      if (!fittedRef.current && withCoords.length > 0) {
        // map.resize() avant fitBounds : le conteneur peut avoir changé de
        // taille après l'initialisation de la carte (ex. bascule liste/carte
        // mobile, chargement de police) sans que MapLibre ne recalcule tout
        // seul à temps pour ce premier cadrage.
        map.resize();
        const bounds = new maplibregl.LngLatBounds();
        withCoords.forEach(({ c }) => bounds.extend([c.longitude, c.latitude]));
        map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 0 });
        fittedRef.current = true;
      }
    }

    // Les marqueurs (éléments DOM) et le cadrage de la caméra ne dépendent pas du chargement du style ni des tuiles :
    // on n'attend PAS l'événement « load » (il attend les tuiles IGN du réseau — 1 à 4 s selon la latence, ce qui rendait
    // l'affichage des repères, et le test des marqueurs, tributaires du réseau).
    render();
  }, [candidates]);

  // "Voir sur la carte" (ResultCard) -> centre la caméra sur le marker et
  // ouvre sa popup, en plus de la surbrillance visuelle ci-dessous.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedId) return;
    const marker = markersRef.current.get(selectedId);
    if (!marker) return;
    const lngLat = marker.getLngLat();
    map.easeTo({ center: lngLat, zoom: Math.max(map.getZoom(), 15), duration: 500 });
    if (!marker.getPopup()?.isOpen()) marker.togglePopup();
  }, [selectedId]);

  useEffect(() => {
    markersRef.current.forEach((marker, id) => {
      marker.getElement().classList.toggle('dpe-marker-highlighted', id === selectedId);
    });
  }, [selectedId]);

  return <div ref={containerRef} data-testid="map" className="h-[500px] w-full rounded-card border border-border lg:h-[640px]" />;
}
