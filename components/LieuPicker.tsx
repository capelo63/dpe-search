'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { PlaceSuggestion } from '@/lib/communes'; // type seulement : la table des communes ne part jamais dans le navigateur
import { BIG_CITIES, wholeBigCity } from '@/lib/arrondissements';
import { MAX_CODES_POSTAUX } from '@/types/dpe';
import { COPY } from '@/lib/copy';
import { zoneOutreMer } from '@/lib/outre-mer';

export type Lieu = {
  codesPostaux: string[];
  /** « Toute la ville » de Marseille (ancien indicateur conservé : les 16 codes ne sont pas listés). */
  chercherToutMarseille: boolean;
  /** Libellés des codes postaux choisis (cache d'affichage : « 13004 » → « Marseille 4e »). */
  lieux: Record<string, string>;
};

const L = COPY.lieu;

/** « Toute la ville » sélectionnée : Marseille (indicateur), ou Paris / Lyon (tous leurs codes postaux). */
export function wholeCityOf(v: Pick<Lieu, 'codesPostaux' | 'chercherToutMarseille'>): 'marseille' | 'paris' | 'lyon' | null {
  return v.chercherToutMarseille ? 'marseille' : wholeBigCity(v.codesPostaux);
}

/**
 * Saisie assistée « code postal ou commune » : suggestions de la route serveur /api/communes (la table des communes reste
 * côté serveur), un chip par code postal choisi (cinq au plus), « Toute la ville » pour Paris, Lyon et Marseille.
 */
export function LieuPicker({ value, onChange, error, autoFocus = true }: { value: Lieu; onChange: (next: Lieu) => void; error?: string; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [active, setActive] = useState(-1);
  const [notice, setNotice] = useState<string | null>(null);
  const seq = useRef(0);
  const listId = useId();
  const whole = wholeCityOf(value);
  const full = !whole && value.codesPostaux.length >= MAX_CODES_POSTAUX;

  // Suggestions : une requête par pause de frappe ; une réponse tardive d'une saisie périmée est ignorée.
  useEffect(() => {
    const q = text.trim();
    if (q.length < 2 || whole || full) {
      setSuggestions([]);
      setStatus('idle');
      return;
    }
    setStatus('loading');
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      fetch(`/api/communes?q=${encodeURIComponent(q)}`)
        .then(async (res) => {
          if (!res.ok) throw new Error(String(res.status));
          return (await res.json()) as { suggestions: PlaceSuggestion[] };
        })
        .then((body) => {
          if (mine !== seq.current) return;
          setSuggestions(body.suggestions);
          setActive(-1);
          setStatus('done');
        })
        .catch(() => {
          if (mine === seq.current) setStatus('error');
        });
    }, 180);
    return () => clearTimeout(timer);
  }, [text, whole, full]);

  // Libellés des codes déjà choisis mais inconnus de l'interface (recherche rouverte, reprise après connexion).
  const missing = value.codesPostaux.filter((cp) => !value.lieux[cp]);
  const missingKey = missing.join(',');
  useEffect(() => {
    if (!missingKey || whole) return;
    let cancelled = false;
    fetch(`/api/communes?codes=${missingKey}`)
      .then(async (res) => (res.ok ? ((await res.json()) as { labels: Record<string, string> }) : null))
      .then((body) => {
        if (!cancelled && body) onChange({ ...value, lieux: { ...value.lieux, ...body.labels } });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey, whole]);

  function reset() {
    setText('');
    setSuggestions([]);
    setStatus('idle');
    setActive(-1);
  }

  function addCodes(codes: string[], labels: Record<string, string>) {
    const merged = [...value.codesPostaux];
    for (const cp of codes) if (!merged.includes(cp)) merged.push(cp);
    if (merged.length > MAX_CODES_POSTAUX) {
      setNotice(L.limit);
      return;
    }
    setNotice(null);
    onChange({ codesPostaux: merged, chercherToutMarseille: false, lieux: { ...value.lieux, ...labels } });
    reset();
  }

  function pick(s: PlaceSuggestion) {
    if (s.kind === 'cp') return addCodes([s.codePostal], { [s.codePostal]: s.label });
    setNotice(null);
    if (s.grande === 'marseille') {
      onChange({ codesPostaux: [], chercherToutMarseille: true, lieux: {} });
      return reset();
    }
    if (s.grande) {
      onChange({ codesPostaux: [...BIG_CITIES[s.grande].codes], chercherToutMarseille: false, lieux: {} });
      return reset();
    }
    // Autre commune à plusieurs codes postaux : chacun devient un chip (cinq au plus au total).
    addCodes(s.codesPostaux, Object.fromEntries(s.codesPostaux.map((cp) => [cp, s.label])));
  }

  function remove(cp: string) {
    setNotice(null);
    onChange({ ...value, codesPostaux: value.codesPostaux.filter((c) => c !== cp) });
  }

  function clearWhole() {
    setNotice(null);
    onChange({ codesPostaux: [], chercherToutMarseille: false, lieux: {} });
  }

  const typedCode = /^\d{5}$/.test(text.trim()) ? text.trim() : null;
  const options: PlaceSuggestion[] = suggestions;
  // Les suggestions ne répondent pas : un code postal complet reste utilisable tel quel (le serveur le vérifiera au lancement).
  const offerRawCode = status === 'error' && typedCode != null;

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' && options.length > 0) {
      e.preventDefault();
      setActive((i) => (i + 1) % options.length);
    } else if (e.key === 'ArrowUp' && options.length > 0) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? options.length - 1 : i - 1));
    } else if (e.key === 'Escape') {
      reset();
    } else if (e.key === 'Enter') {
      // Entrée ne valide jamais l'étape : elle choisit la suggestion en surbrillance, ou la seule proposée.
      e.preventDefault();
      if (active >= 0 && options[active]) pick(options[active]);
      else if (options.length === 1) pick(options[0]);
      else if (offerRawCode) addCodes([typedCode!], {});
    }
  }

  const chipClass = 'inline-flex min-h-[44px] items-center gap-2 rounded-full bg-secondary pl-4 pr-1 text-sm font-bold text-ink';
  const removeBtn = (label: string, onClick: () => void) => (
    <button
      type="button"
      aria-label={L.remove(label)}
      onClick={onClick}
      className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-border/60 hover:text-ink"
    >
      <span aria-hidden="true">×</span>
    </button>
  );
  const cityName = whole ? BIG_CITIES[whole].name : '';

  return (
    <div data-testid="lieu-picker">
      {(whole || value.codesPostaux.length > 0) && (
        <ul className="mb-3 flex flex-wrap gap-2" aria-label="Lieux choisis">
          {whole ? (
            <li data-testid="lieu-chip" className={chipClass}>
              <span>{L.wholeCityChip(cityName)}</span>
              {removeBtn(L.wholeCityChip(cityName), clearWhole)}
            </li>
          ) : (
            value.codesPostaux.map((cp) => {
              const label = value.lieux[cp] ? `${cp} ${value.lieux[cp]}` : cp;
              return (
                <li key={cp} data-testid="lieu-chip" className={chipClass}>
                  <span>{label}</span>
                  {removeBtn(label, () => remove(cp))}
                </li>
              );
            })
          )}
        </ul>
      )}

      {zoneOutreMer(value.codesPostaux) && (
        <p data-testid="outre-mer-encart" role="status" className="mb-3 rounded-field bg-secondary px-4 py-3 text-sm text-ink">
          {COPY.outreMer.encart}
        </p>
      )}

      <label htmlFor={`${listId}-input`} className="mb-1 block text-sm font-bold text-ink">
        {L.label}
      </label>
      <input
        id={`${listId}-input`}
        className="input text-lg"
        type="text"
        inputMode="text"
        autoComplete="off"
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        placeholder={L.placeholder}
        value={text}
        disabled={Boolean(whole) || full}
        onChange={(e) => {
          setText(e.target.value);
          setNotice(null);
        }}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
      />

      {whole && (
        <p data-testid="lieu-whole-hint" className="mt-2 text-xs text-muted-foreground">
          {L.wholeCityHint}
        </p>
      )}
      {full && (
        <p data-testid="lieu-limit" className="mt-2 text-xs text-muted-foreground">
          {L.limit}
        </p>
      )}
      {notice && !full && (
        <p role="status" className="mt-2 text-xs font-bold text-destructive">
          {notice}
        </p>
      )}

      {options.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={L.suggestionsLabel}
          data-testid="lieu-suggestions"
          className="mt-2 divide-y divide-border overflow-hidden rounded-field border-2 border-border bg-card"
        >
          {options.map((s, i) => (
            <li
              key={s.kind === 'ville' ? `ville-${s.label}` : `${s.codePostal}-${s.label}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              data-kind={s.kind}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
              className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-4 py-2 text-sm ${i === active ? 'bg-accent font-bold' : 'hover:bg-secondary'}`}
            >
              {s.kind === 'ville' ? (
                <>
                  <span className="font-bold">{L.wholeCity(s.label)}</span>
                  <span className="text-xs text-muted-foreground">{s.codesPostaux.length} codes postaux</span>
                </>
              ) : (
                <>
                  <span>{s.label}</span>
                  <span className="text-xs text-muted-foreground">{s.codePostal}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {status === 'done' && options.length === 0 && text.trim().length >= 2 && (
        <p data-testid="lieu-none" className="mt-2 text-sm text-muted-foreground">
          {L.none}
        </p>
      )}
      {status === 'error' && (
        <p data-testid="lieu-unavailable" role="status" className="mt-2 text-sm text-muted-foreground">
          {L.unavailable}
        </p>
      )}
      {offerRawCode && (
        <button
          type="button"
          onClick={() => addCodes([typedCode!], {})}
          className="mt-2 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline"
        >
          {L.addCode(typedCode!)}
        </button>
      )}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}
