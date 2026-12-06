'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { parseAnnonce } from '@/lib/parse-annonce';
import { writeRechercheDraft } from '@/lib/recherche-draft';
import { readCapture } from '@/lib/capture';
import { CaptureError } from '@/lib/capture/file-check';
import { setCapturePreview } from '@/lib/capture/session';
import { extractedToDraft } from '@/lib/capture/to-draft';
import { hasDiagnosticFigures } from '@/lib/capture/types';
import { CaptureHelp } from '@/components/CaptureHelp';
import { Button } from '@/components/ui/Button';
import { Highlight } from '@/components/ui/Highlight';
import { COPY } from '@/lib/copy';

// Chargé seulement en mode diagnostic (?ocr-debug=1).
const CaptureDebug = dynamic(() => import('@/components/CaptureDebug').then((m) => m.CaptureDebug), { ssr: false });

type CaptureState = { kind: 'idle' } | { kind: 'reading' } | { kind: 'nofigures' } | { kind: 'error'; message: string };

const PLACEHOLDER_ANNONCE = `Bel appartement traversant au 2e étage d'une résidence calme.
DPE : conso 296 kWh/m²/an, émissions 54 kg CO2/m²/an.
Surface 72 m², Marseille 8e.`;

/**
 * "/" est public, tout comme le parcours /recherche : un visiteur déconnecté peut déposer une
 * capture ou coller une annonce, voir le récap et répondre aux questions. Le brouillon
 * (sessionStorage, lib/recherche-draft.ts) fait le pont ; la connexion n'est demandée qu'au
 * lancement de la recherche (cf. handleFinalSubmit dans app/recherche).
 */
export function HomeHero(_props: { isAuthenticated?: boolean }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [showText, setShowText] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [capture, setCapture] = useState<CaptureState>({ kind: 'idle' });
  const [dragging, setDragging] = useState(false);
  const [debug, setDebug] = useState(false);
  const [debugFile, setDebugFile] = useState<Blob | null>(null);
  const busy = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDebug(new URLSearchParams(window.location.search).get('ocr-debug') === '1');
  }, []);

  const handleImage = useCallback(
    async (file: Blob) => {
      if (busy.current) return;
      busy.current = true;
      setCapture({ kind: 'reading' });
      try {
        if (debug) {
          setDebugFile(file);
          setCapture({ kind: 'idle' });
          return;
        }
        const extracted = await readCapture(file);
        if (!hasDiagnosticFigures(extracted)) {
          setCapture({ kind: 'nofigures' });
          return;
        }
        setCapturePreview(file); // aperçu local, en mémoire seulement
        writeRechercheDraft(extractedToDraft(extracted));
        router.push('/recherche'); // public : la connexion n'est demandée qu'au lancement de la recherche
      } catch (e) {
        const code = e instanceof CaptureError ? e.code : 'lecture';
        const message =
          code === 'format' ? COPY.capture.errorFormat : code === 'taille' ? COPY.capture.errorSize : code === 'delai' ? COPY.capture.errorTimeout : COPY.capture.errorRead;
        setCapture({ kind: 'error', message });
      } finally {
        busy.current = false;
      }
    },
    [debug, router]
  );

  // Collage d'une image (Ctrl/Cmd+V) : on n'intercepte que si le presse-papiers contient une image,
  // le collage de texte dans le champ annonce reste intact.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (!file) return;
      e.preventDefault();
      void handleImage(file);
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleImage]);

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleImage(file);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseAnnonce(text);
    writeRechercheDraft({ raw: text, parsed });
    router.push('/recherche');
  }

  return (
    <section className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
      <div>
        <p className="text-sm font-extrabold uppercase tracking-wide text-primary">
          {COPY.home.eyebrow}
        </p>
        <h1 className="mt-3 text-4xl font-extrabold leading-snug text-ink sm:text-5xl">
          <span lang="en">
            {COPY.home.h1Before}
            <Highlight>{COPY.home.h1Highlight}</Highlight>
            {COPY.home.h1After}
          </span>
        </h1>
        <p lang="en" className="mt-3 text-2xl font-extrabold text-ink">
          {COPY.home.answer}
        </p>
        <p className="mt-5 text-lg text-ink-secondary">{COPY.home.explainer}</p>
      </div>

      <div className="rounded-card border border-border bg-card p-6 shadow-hero sm:p-8">
        <div
          data-testid="capture-dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-card border-2 border-dashed p-6 text-center ${dragging ? 'border-primary bg-secondary' : 'border-border'}`}
        >
          <h2 className="text-lg font-extrabold text-ink">{COPY.capture.dropTitle}</h2>
          <p className="mt-2 text-sm text-ink-secondary">{COPY.capture.dropHint}</p>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            data-testid="capture-file"
            aria-label={COPY.capture.pick}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleImage(f);
            }}
          />
          <div className="mt-4">
            <Button type="button" className="w-full" onClick={() => fileInput.current?.click()} disabled={capture.kind === 'reading'}>
              {COPY.capture.pick}
            </Button>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{COPY.capture.privacy}</p>
          <div role="status" aria-live="polite" className="mt-3 text-sm">
            {capture.kind === 'reading' && <p className="font-bold text-ink">{COPY.capture.reading}</p>}
            {capture.kind === 'error' && <p className="text-destructive">{capture.message}</p>}
          </div>
          {capture.kind === 'nofigures' && (
            <div className="mt-2 text-left" data-testid="capture-nofigures">
              <p className="text-sm text-ink">{COPY.capture.noFigures}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <Button type="button" onClick={() => fileInput.current?.click()}>
                  {COPY.capture.redo}
                </Button>
                <Link href="/recherche" className="inline-flex items-center text-sm font-bold text-muted-foreground hover:underline">
                  {COPY.capture.manual}
                </Link>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="mt-4 text-sm font-bold text-primary hover:underline"
          aria-expanded={showHelp}
          onClick={() => setShowHelp((v) => !v)}
        >
          {COPY.capture.helpToggle}
        </button>
        {showHelp && <CaptureHelp />}

        <div className="mt-4 border-t border-border pt-4">
          {!showText ? (
            <button type="button" className="text-sm font-bold text-muted-foreground hover:underline" onClick={() => setShowText(true)}>
              {COPY.capture.textLink}
            </button>
          ) : (
            <form onSubmit={handleSubmit}>
              <label htmlFor="annonce" className="mb-2 block text-sm font-bold text-ink">
                Colle ici le texte de l&apos;annonce
              </label>
              <textarea
                id="annonce"
                className="input min-h-[150px] resize-y"
                rows={6}
                placeholder={PLACEHOLDER_ANNONCE}
                value={text}
                onChange={(e) => setText(e.target.value)}
                autoFocus
              />
              <div className="mt-4">
                <Button type="submit" className="w-full">
                  {COPY.home.cta}
                </Button>
              </div>
            </form>
          )}
        </div>
        <Link
          href="/recherche"
          className="mt-4 block text-center text-sm font-bold text-muted-foreground hover:underline"
        >
          {COPY.capture.manualLink}
        </Link>
        {debug && debugFile && <CaptureDebug file={debugFile} />}
      </div>
    </section>
  );
}
