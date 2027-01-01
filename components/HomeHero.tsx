'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { writeRechercheDraft } from '@/lib/recherche-draft';
import { readCapture } from '@/lib/capture';
import { CaptureError } from '@/lib/capture/file-check';
import { setCapturePreview } from '@/lib/capture/session';
import { extractedToDraft } from '@/lib/capture/to-draft';
import { hasAnyField } from '@/lib/capture/types';
import { CaptureHelp } from '@/components/CaptureHelp';
import { QuotaEpuise } from '@/components/QuotaEpuise';
import { Button } from '@/components/ui/Button';
import { Highlight } from '@/components/ui/Highlight';
import { COPY } from '@/lib/copy';

// Chargé seulement en mode diagnostic (?ocr-debug=1).
const CaptureDebug = dynamic(() => import('@/components/CaptureDebug').then((m) => m.CaptureDebug), { ssr: false });

/** Pause entre l'aperçu et le début de l'analyse : on laisse voir ce qui a été reçu. */
export const PREVIEW_PAUSE_MS = 400;

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' } // image reçue, pas encore décodée
  | { kind: 'ready' } // décodée : courte pause avant l'analyse
  | { kind: 'analyzing'; stage: 'lecture' | 'verification' }
  | { kind: 'done' }
  | { kind: 'nofigures' }
  | { kind: 'error'; message: string; saisie?: boolean };

function imageFromClipboard(e: { clipboardData: DataTransfer | null }): File | null {
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
  return item?.getAsFile() ?? null;
}

/**
 * "/" est public, tout comme le parcours /recherche : un visiteur déconnecté peut déposer une
 * capture, voir le récap et répondre aux questions. Le brouillon (sessionStorage,
 * lib/recherche-draft.ts) fait le pont ; la connexion n'est demandée qu'au lancement de la
 * recherche (cf. handleFinalSubmit dans app/recherche).
 *
 * Interaction « champ de collage » : zone → aperçu (miniature locale) → pause → analyse
 * automatique → récap. « Changer d'image » annule proprement la lecture à tout moment.
 */
/** Attente maximale de la vérification du quota avant de lire une image : au-delà, on lit (le serveur reste seul juge). */
const ATTENTE_QUOTA_MS = 2000;

type Epuisement = { limite: number; renouvellement: string | null };

export function HomeHero({ isAuthenticated = false, quotaEpuise = null, essai = false }: { isAuthenticated?: boolean; quotaEpuise?: Epuisement | null; /** Visiteur, essai sans compte ouvert. */ essai?: boolean }) {
  // Quota épuisé (compte connecté) : la zone de dépôt est grisée et inactive, le message prend sa place. Calculé par le serveur au
  // chargement, puis revérifié dans le navigateur : un accueil resté ouvert ou revu par « retour » peut être périmé.
  const [verifie, setVerifie] = useState<Epuisement | null | undefined>(undefined);
  const epuisement = verifie === undefined ? quotaEpuise : verifie;
  const inactif = epuisement !== null;
  const verification = useRef<Promise<boolean>>(Promise.resolve(false));
  const serveurEpuise = useRef(quotaEpuise !== null);
  serveurEpuise.current = quotaEpuise !== null;
  const router = useRouter();
  const [showHelp, setShowHelp] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [thumb, setThumb] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [noClipboardImage, setNoClipboardImage] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [debug, setDebug] = useState(false);
  const [justConnected, setJustConnected] = useState(false);
  const [debugFile, setDebugFile] = useState<Blob | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);

  // Tout ce qui doit survivre aux rendus : image courante, jeton de travail, annulation, minuteur.
  const job = useRef(0);
  const fileRef = useRef<Blob | null>(null);
  const urlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setDebug(q.get('ocr-debug') === '1');
    // Retour de connexion sans recherche en attente : message court, puis l'URL est nettoyée (pas de réaffichage au rechargement).
    if (q.get('connecte') === '1') {
      setJustConnected(true);
      window.history.replaceState(null, '', '/');
    }
  }, []);

  /** Relit le quota (compte connecté seulement). `true` : épuisé. Lecture impossible : `false`, rien ne change. */
  const verifierQuota = useCallback(async (): Promise<boolean> => {
    if (!isAuthenticated) return false;
    try {
      const r = await fetch('/api/quota', { cache: 'no-store', signal: AbortSignal.timeout(ATTENTE_QUOTA_MS) });
      const q = r.ok ? (await r.json())?.recherches : null;
      if (!q || typeof q.restantes !== 'number') return false;
      const epuise = q.restantes === 0;
      setVerifie(epuise ? { limite: q.limite, renouvellement: q.renouvellement } : null);
      // Le reste de la page (« Il te reste … ») vient du serveur : on la rafraîchit si elle dit le contraire.
      if (epuise !== serveurEpuise.current) router.refresh();
      return epuise;
    } catch {
      return false;
    }
  }, [isAuthenticated, router]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const relire = () => {
      if (document.visibilityState === 'visible') verification.current = verifierQuota();
    };
    relire();
    document.addEventListener('visibilitychange', relire);
    window.addEventListener('focus', relire);
    return () => {
      document.removeEventListener('visibilitychange', relire);
      window.removeEventListener('focus', relire);
    };
  }, [isAuthenticated, verifierQuota]);

  /** Annule tout travail en cours : minuteur, lecture OCR (worker terminé), résultats tardifs ignorés. */
  const cancelWork = useCallback(() => {
    job.current += 1;
    if (pauseTimer.current) clearTimeout(pauseTimer.current);
    pauseTimer.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const releaseUrl = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }, []);

  // Démontage : annule la lecture et libère l'URL d'aperçu.
  useEffect(
    () => () => {
      cancelWork();
      releaseUrl();
    },
    [cancelWork, releaseUrl]
  );

  const analyze = useCallback(
    async (file: Blob, myJob: number) => {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setPhase({ kind: 'analyzing', stage: 'lecture' });
      setAnnounce(COPY.capture.liveReading);
      try {
        const extracted = await readCapture(file, {
          signal: ctrl.signal,
          onStage: (stage) => {
            if (job.current === myJob) setPhase({ kind: 'analyzing', stage });
          },
        });
        if (job.current !== myJob) return; // image changée entre-temps : résultat ignoré
        if (!hasAnyField(extracted)) {
          setPhase({ kind: 'nofigures' });
          setAnnounce(COPY.capture.noFigures);
          return;
        }
        setPhase({ kind: 'done' });
        setAnnounce(COPY.capture.liveDone);
        setCapturePreview(file); // aperçu du récap : URL distincte, en mémoire seulement
        writeRechercheDraft(extractedToDraft(extracted));
        router.push('/recherche'); // public : la connexion n'est demandée qu'au lancement de la recherche
      } catch (e) {
        if (job.current !== myJob) return;
        const code = e instanceof CaptureError ? e.code : 'lecture';
        if (code === 'annule') return;
        const message =
          code === 'format' ? COPY.capture.errorFormat : code === 'taille' ? COPY.capture.errorSize : code === 'delai' ? COPY.capture.errorTimeout : code === 'protege' ? COPY.capture.errorProtected : COPY.capture.errorRead;
        setPhase({ kind: 'error', message, saisie: code === 'protege' });
        setAnnounce(`${COPY.capture.liveError} ${message}`);
      }
    },
    [router]
  );

  /** Réception d'une image (collage, dépôt ou fichier) : aperçu d'abord, analyse ensuite. */
  const receive = useCallback(
    (file: Blob) => {
      cancelWork();
      releaseUrl();
      setNoClipboardImage(false);
      fileRef.current = file;
      verification.current = verifierQuota(); // en parallèle de l'aperçu : aucune lecture si le quota vient de s'épuiser
      urlRef.current = URL.createObjectURL(file);
      setThumb(urlRef.current);
      setPhase({ kind: 'loading' });
      setAnnounce(COPY.capture.liveReceived);
    },
    [cancelWork, releaseUrl, verifierQuota]
  );

  /** La miniature est décodée (ou illisible : l'analyse produira alors l'erreur de format) : pause, puis analyse. */
  const onThumbSettled = useCallback(() => {
    const file = fileRef.current;
    if (!file) return;
    setPhase((p) => (p.kind === 'loading' ? { kind: 'ready' } : p));
    const myJob = job.current;
    if (pauseTimer.current) clearTimeout(pauseTimer.current);
    pauseTimer.current = setTimeout(async () => {
      pauseTimer.current = null;
      if (job.current !== myJob) return;
      if (await verification.current) return; // quota épuisé : l'image n'est pas lue
      if (job.current !== myJob) return;
      if (debug) {
        setDebugFile(file);
        setPhase({ kind: 'idle' });
        return;
      }
      void analyze(file, myJob);
    }, PREVIEW_PAUSE_MS);
  }, [analyze, debug]);

  function changeImage() {
    cancelWork();
    releaseUrl();
    fileRef.current = null;
    setThumb(null);
    setPhase({ kind: 'idle' });
    setAnnounce(COPY.capture.liveCancelled);
    setDebugFile(null);
    requestAnimationFrame(() => zoneRef.current?.focus());
  }

  // Quota épuisé alors qu'une image est en cours : lecture annulée, aperçu retiré.
  useEffect(() => {
    if (!inactif) return;
    cancelWork();
    releaseUrl();
    fileRef.current = null;
    setThumb(null);
    setDebugFile(null);
    setPhase({ kind: 'idle' });
  }, [inactif, cancelWork, releaseUrl]);

  // Collage hors de la zone (Ctrl/Cmd+V n'importe où sur la page) : on n'intercepte que les images.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (inactif || e.defaultPrevented) return; // déjà traité par la zone
      const file = imageFromClipboard(e);
      if (!file) return;
      e.preventDefault();
      receive(file);
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [receive, inactif]);

  function onZonePaste(e: ReactClipboardEvent) {
    const file = imageFromClipboard(e.nativeEvent);
    e.preventDefault();
    if (file) receive(file);
    else setNoClipboardImage(true); // message discret, la zone reste utilisable
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) receive(file);
  }

  function onZoneKey(e: KeyboardEvent) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.current?.click();
    }
  }

  const hasImage = phase.kind !== 'idle' && thumb;
  const analyzing = phase.kind === 'analyzing';
  const progress = phase.kind === 'analyzing' ? (phase.stage === 'lecture' ? 35 : 75) : phase.kind === 'done' ? 100 : 0;
  const statusText =
    phase.kind === 'loading' || phase.kind === 'ready'
      ? COPY.capture.loading
      : phase.kind === 'analyzing'
        ? phase.stage === 'lecture'
          ? COPY.capture.reading
          : COPY.capture.verifying
        : phase.kind === 'done'
          ? COPY.capture.liveDone
          : null;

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
        {justConnected && (
          <p role="status" data-testid="home-connected" className="mb-4 rounded-field bg-secondary px-4 py-3 text-sm font-bold text-ink">
            {COPY.reprise.homeConnected}
          </p>
        )}
        <h2 className="text-lg font-extrabold text-ink">{COPY.capture.dropTitle}</h2>

        {!inactif && (
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          data-testid="capture-file"
          aria-label={COPY.capture.zoneFileLink}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) receive(f);
          }}
        />
        )}

        {epuisement ? (
          <>
            <div
              data-testid="capture-dropzone"
              role="group"
              aria-disabled="true"
              aria-label={COPY.capture.zoneLabel}
              className="mt-4 flex h-40 cursor-not-allowed select-none flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-border bg-secondary/40 px-4 text-center opacity-50"
            >
              <p className="text-base font-bold text-ink">{COPY.capture.zoneText}</p>
            </div>
            <QuotaEpuise testId="home-quota-epuise" limite={epuisement.limite} renouvellement={epuisement.renouvellement} />
          </>
        ) : !hasImage ? (
          <>
            <div
              ref={zoneRef}
              data-testid="capture-dropzone"
              role="group"
              tabIndex={0}
              aria-label={COPY.capture.zoneLabel}
              onPaste={onZonePaste}
              onKeyDown={onZoneKey}
              onClick={(e) => {
                // Clic hors bouton : focus sur la zone (pour Ctrl+V), sans ouvrir le sélecteur.
                if (!(e.target as HTMLElement).closest('button')) zoneRef.current?.focus();
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`mt-4 flex h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-card border-2 px-4 text-center outline-none transition-colors hover:border-solid hover:border-primary hover:bg-secondary/60 focus-visible:border-solid focus-visible:border-primary focus-visible:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                dragging ? 'border-solid border-primary bg-secondary/60' : 'border-dashed border-border'
              }`}
            >
              <p className="text-base font-bold text-ink [@media(pointer:coarse)]:hidden">{COPY.capture.zoneText}</p>
              <button
                type="button"
                data-testid="capture-pick"
                onClick={() => fileInput.current?.click()}
                className="inline-flex min-h-[44px] items-center text-sm text-muted-foreground underline underline-offset-2 hover:text-ink [@media(pointer:coarse)]:hidden"
              >
                {COPY.capture.zoneFileLink}
              </button>
              <Button type="button" className="hidden w-full [@media(pointer:coarse)]:inline-flex" onClick={() => fileInput.current?.click()}>
                {COPY.capture.zoneMobileButton}
              </Button>
            </div>
            <div className="mt-2 min-h-[1.25rem] text-sm">
              {noClipboardImage && (
                <p data-testid="capture-noclipboard" className="text-muted-foreground">
                  {COPY.capture.noClipboardImage}
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="mt-4" data-testid="capture-preview-block">
            {/* Hauteur fixe : pas de saut de mise en page entre chargement, analyse et résultat. */}
            <div className="flex h-60 items-center justify-center rounded-card border border-border bg-secondary/40 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={thumb}
                src={thumb}
                alt={COPY.capture.thumbAlt}
                data-testid="capture-thumb"
                onLoad={onThumbSettled}
                onError={onThumbSettled}
                className="max-h-60 max-w-full object-contain"
              />
            </div>
            <div
              role="progressbar"
              aria-label={COPY.capture.reading}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-valuetext={statusText ?? undefined}
              className={`mt-3 h-2 overflow-hidden rounded-full bg-secondary ${analyzing || phase.kind === 'done' ? '' : 'invisible'}`}
            >
              <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${progress}%` }} />
            </div>
            <div className="mt-2 min-h-[3.25rem] text-sm">
              {statusText && <p className="font-bold text-ink">{statusText}</p>}
              {phase.kind === 'error' && <p className="text-destructive">{phase.message}</p>}
              {phase.kind === 'error' && phase.saisie && (
                <Button href="/recherche" className="my-2" data-testid="capture-saisie">
                  {COPY.capture.manualLink}
                </Button>
              )}
              {phase.kind === 'nofigures' && (
                <p className="text-ink" data-testid="capture-nofigures">
                  {COPY.capture.noFigures}
                </p>
              )}
            </div>
            {phase.kind !== 'done' && (
              <Button type="button" variant="secondary" data-testid="capture-change" onClick={changeImage}>
                {COPY.capture.change}
              </Button>
            )}
          </div>
        )}

        {/* Annonces vocales des changements d'état (image reçue, analyse, fin, erreur). */}
        <div role="status" aria-live="polite" className="sr-only" data-testid="capture-live">
          {announce}
        </div>

        {!inactif && <p className="mt-3 text-xs text-muted-foreground">{COPY.capture.privacy}</p>}
        <p data-testid="home-sans-publicite" className="mt-2 text-xs font-bold text-ink">
          {COPY.home.sansPublicite}
        </p>
        {essai && (
          <p data-testid="home-essai" className="mt-2 text-xs text-muted-foreground">
            {COPY.essai.accueil}
          </p>
        )}

        <button
          type="button"
          className="mt-2 inline-flex min-h-[44px] items-center text-sm font-bold text-primary hover:underline"
          aria-expanded={showHelp}
          onClick={() => setShowHelp((v) => !v)}
        >
          {COPY.capture.helpToggle}
        </button>
        {showHelp && <CaptureHelp />}

        {!inactif && (
        <Link
          href="/recherche"
          className="mt-1 flex min-h-[44px] items-center justify-center text-center text-sm font-bold text-muted-foreground hover:underline"
        >
          {COPY.capture.manualLink}
        </Link>
        )}
        {debug && debugFile && <CaptureDebug file={debugFile} />}
      </div>
    </section>
  );
}
