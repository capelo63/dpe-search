'use client';

import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { newSearchQuerySchema, cleanNoisyNumber, type NewSearchQueryInput, type SearchQuery } from '@/types/dpe';
import { AGENCE_MAX, LIEN_ANNONCE_MAX, NOTES_MAX } from '@/lib/bornes';
import { wholeBigCity } from '@/lib/arrondissements';
import { LieuPicker, wholeCityOf, type Lieu } from '@/components/LieuPicker';
import { MAX_ADDRESSES } from '@/lib/group';
import { computeDpeLabels } from '@/lib/dpe-labels';
import { readAndClearRechercheDraft, writeRechercheDraft, type Doutes } from '@/lib/recherche-draft';
import { clearCapturePreview, getCapturePreview } from '@/lib/capture/session';
import { FIELDS as CAPTURE_FIELDS, type CaptureField, type Reliability } from '@/lib/capture/types';
import { Button } from '@/components/ui/Button';
import { ChoiceCard } from '@/components/ui/ChoiceCard';
import { Chip } from '@/components/ui/Chip';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Highlight } from '@/components/ui/Highlight';
import { Logo } from '@/components/ui/Logo';
import { COPY, districtLabel, dpeDateWarning } from '@/lib/copy';
import { erreursSaisie, messageAffichable } from '@/lib/erreurs-saisie';
import { WELCOME_FLAG } from '@/lib/welcome';
import { critereCout, useCoutRecherche, useQuota } from '@/lib/use-quota';
import { QuotaEpuise } from '@/components/QuotaEpuise';
import { useRechercheSansCompte, useRefusConnu } from '@/components/visiteur/contexte';
import { VerificationRecherche } from '@/components/visiteur/VerificationRecherche';
import { ResultatsVisiteur, type ResultatVisiteur } from '@/components/visiteur/ResultatsVisiteur';
import type { TurnstileStatus } from '@/lib/use-turnstile';
import { criteriaQuery, criteriaToAnswers, parseCriteria } from '@/lib/resume-criteria';

// Ordre des questions du parcours (brief refonte UI) — "typebien" (maison ou
// appartement) ouvre le parcours ; "lieu" (« Où est le bien ? ») regroupe code
// postal ou commune, avec « Toute la ville » pour Paris, Lyon et Marseille (une
// seule question). "details" est toujours la dernière étape, jamais sautée (c'est
// aussi l'écran de lancement de la recherche). Ancien nom de l'étape « lieu » :
// 'quartier' (liens existants), traité comme 'lieu'.
type StepId = 'recap' | 'edition' | 'typebien' | 'conso' | 'ges' | 'etage' | 'lieu' | 'surface' | 'details' | 'reprise' | 'resultats';
// 'surface' : facultative (« Je ne sais pas, passer »), posée seulement si elle est absente ; juste avant « Dernière étape ».
// 'etage' : jamais posée pour une maison.
const QUESTION_STEPS: StepId[] = ['typebien', 'conso', 'ges', 'etage', 'lieu', 'surface'];
const stepIndexOf = (id: StepId) => QUESTION_STEPS.indexOf(id);

/**
 * Réponse à « Maison ou appartement ? » : '' = pas encore répondu ; « peu importe » = aucun filtre de type.
 * « elargi-maison » : modification d'une recherche élargie depuis « maison » (tous les types, immeubles filtrés sur leur surface
 * totale) ; aucun choix proposé ne le donne, et tout choix explicite le remplace.
 */
type TypeBienAnswer = '' | 'maison' | 'appartement' | 'peu-importe' | 'elargi-maison';

type Answers = {
  conso: string;
  ges: string;
  etage: string;
  codesPostaux: string[];
  chercherToutMarseille: boolean;
  /** Libellés des codes postaux choisis (affichage seulement, jamais envoyés). */
  lieux: Record<string, string>;
  typeBien: TypeBienAnswer;
  surfaceApprox: string;
  surfaceTolerancePct: string;
  nbLotsMin: string;
  nbLotsMax: string;
  anneeConstruction: string;
  dateDpe: string;
  energieFinaleKwh: string;
  nbNiveaux: string;
  listingUrl: string;
  listingAgence: string;
  notes: string;
};

const EMPTY_ANSWERS: Answers = {
  conso: '',
  ges: '',
  etage: '',
  codesPostaux: [],
  chercherToutMarseille: false,
  lieux: {},
  typeBien: '',
  surfaceApprox: '',
  surfaceTolerancePct: '15',
  nbLotsMin: '',
  nbLotsMax: '',
  anneeConstruction: '',
  dateDpe: '',
  energieFinaleKwh: '',
  nbNiveaux: '',
  listingUrl: '',
  listingAgence: '',
  notes: '',
};

/** Libellé d'un code postal choisi : « 13004 Marseille 4e » (libellé connu), sinon le code seul. */
function placeText(cp: string, lieux: Record<string, string>): string {
  const label = lieux[cp] ?? districtLabel(cp);
  return label ? `${cp} ${label}` : cp;
}

/** Une maison n'a ni étage, ni niveaux d'immeuble, ni lots : ces questions et champs n'existent pas. */
const isHouse = (a: Pick<Answers, 'typeBien'>) => a.typeBien === 'maison' || a.typeBien === 'elargi-maison';

/**
 * Pré-remplissage "Modifier la recherche" (?queryId=xxx) : reconstruit l'état
 * du parcours depuis une query existante. Soumettre crée une nouvelle query
 * (jamais d'UPDATE), l'historique garde donc trace de chaque tentative — même
 * principe que l'ancien formulaire une-page.
 */
function answersFromQuery(query: SearchQuery, elargie = false): Answers {
  let surfaceApprox = '';
  let surfaceTolerancePct = '15';
  if (query.surfaceMin != null && query.surfaceMax != null) {
    const approx = (query.surfaceMin + query.surfaceMax) / 2;
    const tolerance = approx > 0 ? Math.round(((query.surfaceMax - approx) / approx) * 100) : 15;
    surfaceApprox = String(Math.round(approx));
    surfaceTolerancePct = String(tolerance);
  }
  return {
    conso: query.consoEpMin != null ? String(query.consoEpMin) : '',
    ges: query.emissionGesMin != null ? String(query.emissionGesMin) : '',
    etage: query.etageMin != null ? String(query.etageMin) : '',
    codesPostaux: query.chercherToutMarseille ? [] : query.codesPostaux ?? [query.codePostal],
    chercherToutMarseille: query.chercherToutMarseille,
    lieux: {},
    // Recherche d'avant le choix du type de bien : aucun filtre n'avait été appliqué.
    typeBien: query.typeBien ?? (elargie ? 'elargi-maison' : 'peu-importe'),
    surfaceApprox,
    surfaceTolerancePct,
    nbLotsMin: query.nbLotsMin != null ? String(query.nbLotsMin) : '',
    nbLotsMax: query.nbLotsMax != null ? String(query.nbLotsMax) : '',
    anneeConstruction: query.anneeConstruction != null ? String(query.anneeConstruction) : '',
    dateDpe: query.dateDpe ?? '',
    energieFinaleKwh: query.energieFinaleKwh != null ? String(query.energieFinaleKwh) : '',
    // Un seul champ « étages de l'immeuble » : une ancienne recherche qui n'avait que le plafond « niveaux max » le garde ici.
    nbNiveaux: query.nbNiveaux != null ? String(query.nbNiveaux) : query.nbNiveauMax != null ? String(query.nbNiveauMax) : '',
    listingUrl: query.listingUrl ?? '',
    listingAgence: query.listingAgence ?? '',
    notes: query.notes ?? '',
  };
}

function isAnswered(step: StepId, answers: Answers, etageInRecap = false): boolean {
  switch (step) {
    case 'typebien':
      return answers.typeBien !== '';
    case 'conso':
      return answers.conso.trim() !== '';
    case 'ges':
      // Question toujours posée (facultative, "Je ne sais pas, passer")
      // sauf si la valeur a déjà été détectée dans l'annonce collée : la
      // connaître affine la recherche, donc on ne la saute jamais au seul
      // prétexte que l'étage est connu (contrairement à l'étage, qui lui
      // peut être évité une fois le GES connu — règle asymétrique, voir
      // le step 'etage' juste en dessous).
      return answers.ges.trim() !== '';
    case 'etage':
      // Déjà affichée (et modifiable, facultative) sur le récap de la capture : pas de question en plus.
      return isHouse(answers) || etageInRecap || answers.etage.trim() !== '';
    case 'surface':
      return answers.surfaceApprox.trim() !== '';
    case 'lieu':
      return answers.chercherToutMarseille || answers.codesPostaux.length > 0;
    default:
      return false;
  }
}

/** Premier maillon de QUESTION_STEPS pas encore répondu après `from` (inclus). */
function firstUnansweredFrom(from: number, answers: Answers, etageInRecap = false): StepId {
  for (let i = from; i < QUESTION_STEPS.length; i++) {
    const step = QUESTION_STEPS[i];
    if (!isAnswered(step, answers, etageInRecap)) return step;
  }
  return 'details';
}

/**
 * Refus définitif pour aujourd'hui (recherche sans compte déjà utilisée, trop d'essais ou plafond du jour) : gardé en mémoire tant que la page n'est
 * pas rechargée, y compris après un passage par l'accueil. Rien n'est écrit dans le navigateur.
 */
let refusVisiteur: string | null = null;

export default function RecherchePage() {
  return (
    <Suspense>
      <RechercheWizard />
    </Suspense>
  );
}

function RechercheWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryIdParam = searchParams.get('queryId');
  // « Modifier la recherche » depuis une recherche élargie : l'origine voyage dans l'adresse (elle n'est pas enregistrée en base).
  const elargiParam = searchParams.get('elargi') === '1';
  const queryString = queryIdParam ? `&queryId=${queryIdParam}${elargiParam ? '&elargi=1' : ''}` : '';
  const rawStep = searchParams.get('step');
  // Ancien nom de l'étape « Où est le bien ? » : les liens enregistrés continuent de fonctionner.
  const stepParam = (rawStep === 'quartier' ? 'lieu' : rawStep) as StepId | null;

  const [answers, setAnswers] = useState<Answers>(EMPTY_ANSWERS);
  const [hasDraft, setHasDraft] = useState(false);
  // Reprise après connexion exigée au lancement : on repart de l'écran de lancement, réponses intactes.
  const [resumeDetails, setResumeDetails] = useState(false);
  // Retour de connexion (?connecte=1) avec une recherche en attente : elle est relancée automatiquement,
  // derrière un écran de transition (pas de formulaire). Échec → écran « Dernière étape » + « Relancer ».
  const [autoResume, setAutoResume] = useState(false);
  const [resumeFailed, setResumeFailed] = useState(false);
  const autoResumeRef = useRef(false);
  const draftReadRef = useRef(false);
  // Import par capture : fiabilité de chaque valeur lue + aperçu local (en mémoire).
  const [captureRel, setCaptureRel] = useState<Record<CaptureField, Reliability> | null>(null);
  const [captureCites, setCaptureCites] = useState<number[]>([]); // arrondissements cités par la page (≥ 2) : message dédié
  const [captureDoutes, setCaptureDoutes] = useState<Doutes | undefined>(undefined); // lectures discordantes : à vérifier
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [prefilling, setPrefilling] = useState(!!queryIdParam);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [initialized, setInitialized] = useState(false);
  // Quota du mois (compte connecté ; `null` pour un visiteur) : épuisé, il est annoncé dès l'arrivée, avant toute saisie.
  const quotaArrivee = useQuota();
  // Recherche sans compte (désactivée par défaut) : les résultats restent en mémoire, sur cette page.
  const sansCompte = useRechercheSansCompte();
  const [resultats, setResultats] = useState<ResultatVisiteur | null>(null);
  const [verification, setVerification] = useState<TurnstileStatus>('verifying');
  const [refus, setRefus] = useState(refusVisiteur);
  const refusConnu = useRefusConnu();
  // Message qui remplace le bouton de recherche : reçu pendant la visite, sinon annoncé par le serveur au chargement.
  const messageRefus = sansCompte ? refus ?? (refusConnu ? COPY.visiteur.refus[refusConnu] : null) : null;
  const jetonRef = useRef<(() => string | undefined) | null>(null);

  // Montage : soit pré-remplissage depuis ?queryId (modifier une recherche),
  // soit depuis le brouillon collé sur / (lib/recherche-draft.ts), soit
  // parcours neuf. Une seule fois — pas re-déclenché aux changements de step.
  useEffect(() => {
    if (queryIdParam) {
      let cancelled = false;
      fetch(`/api/queries/${queryIdParam}`)
        .then(async (res) => {
          const body = await res.json();
          if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
          return body as SearchQuery;
        })
        .then((query) => {
          if (!cancelled) setAnswers(answersFromQuery(query, elargiParam));
        })
        .catch((err: Error) => {
          if (!cancelled) setSubmitError(`Recherche introuvable : ${messageAffichable(err)}`);
        })
        .finally(() => {
          if (!cancelled) {
            setPrefilling(false);
            setInitialized(true);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    // Garde : en développement (StrictMode) l'effet s'exécute deux fois et le brouillon est effacé à la lecture.
    if (draftReadRef.current) return;
    draftReadRef.current = true;
    const draft = readAndClearRechercheDraft();
    const justConnected = searchParams.get('connecte') === '1';
    if (!draft && justConnected) {
      // Autre navigateur : pas de brouillon, mais les critères validés voyagent dans l'adresse de retour.
      const crit = parseCriteria(new URLSearchParams(searchParams.toString()));
      if (crit) {
        setAnswers((prev) => ({ ...prev, ...criteriaToAnswers(crit) }));
        setResumeDetails(true);
        autoResumeRef.current = true;
        setAutoResume(true);
        setInitialized(true);
        return;
      }
      // Connexion sans recherche en attente : retour à l'accueil, avec un message court.
      router.replace('/?connecte=1');
      return;
    }
    if (draft?.resume) {
      setAnswers((prev) => ({ ...prev, ...(draft.resume!.answers as Partial<Answers>) }));
      setResumeDetails(true);
      if (justConnected) {
        autoResumeRef.current = true;
        setAutoResume(true);
      }
      if (draft.capture) {
        setCaptureRel(draft.capture.reliability);
        setCaptureCites(draft.capture.arrondissementsCites ?? []);
        setCaptureDoutes(draft.capture.doutes);
      }
    } else if (draft) {
      setAnswers((prev) => ({
        ...prev,
        conso: draft.parsed.conso != null ? String(draft.parsed.conso) : '',
        ges: draft.parsed.ges != null ? String(draft.parsed.ges) : '',
        etage: draft.parsed.etage != null ? String(draft.parsed.etage) : '',
        codesPostaux: draft.parsed.codePostal ? [draft.parsed.codePostal] : [],
        // Type lu sur la capture : la question « Maison ou appartement ? » est préremplie, donc sautée.
        typeBien: draft.parsed.typeBien ?? '',
        surfaceApprox: draft.parsed.surface != null ? String(draft.parsed.surface) : '',
        dateDpe: draft.parsed.dateDpe ?? '',
        anneeConstruction: draft.parsed.anneeConstruction != null ? String(draft.parsed.anneeConstruction) : '',
        energieFinaleKwh: draft.parsed.energieFinaleKwh != null ? String(draft.parsed.energieFinaleKwh) : '',
        nbNiveaux: draft.parsed.nbNiveaux != null ? String(draft.parsed.nbNiveaux) : '',
      }));
      setHasDraft(draft.parsed.confidence > 0);
      if (draft.capture) {
        setCaptureRel(draft.capture.reliability);
        setCaptureCites(draft.capture.arrondissementsCites ?? []);
        setCaptureDoutes(draft.capture.doutes);
        setPreviewUrl(getCapturePreview());
      }
    }
    setInitialized(true);
  }, [queryIdParam]);

  // Étape courante : "recap" seulement en entrée directe (pas de ?step= dans
  // l'URL) quand un brouillon a été trouvé ; sinon ce que dit l'URL, sinon la
  // première question pas encore répondue. Le bouton retour du navigateur
  // change juste `step` dans l'URL -> ce composant reste monté, son état
  // (answers) ne bouge pas : la question précédente réapparaît pré-remplie.
  // « Modifier la recherche » (?queryId=) : écran d'édition avec tous les
  // critères préremplis, jamais la première question non répondue.
  const editing = Boolean(queryIdParam);
  const etageInRecap = captureRel != null;
  const initialStepFor = (): StepId => (editing ? 'edition' : autoResume ? 'reprise' : resumeDetails ? 'details' : hasDraft ? 'recap' : firstUnansweredFrom(0, answers, etageInRecap));
  // L'écran de départ est choisi UNE fois, sur les réponses du départ. Recalculé à chaque rendu, il changeait d'écran pendant la
  // saisie tant que l'adresse n'avait pas de ?step= (ou en avait un sans objet) : au premier chiffre, la question semblait répondue.
  const premiereEtapeRef = useRef<StepId | null>(null);
  if (initialized && premiereEtapeRef.current === null) premiereEtapeRef.current = initialStepFor();
  let parDefaut: StepId = premiereEtapeRef.current ?? initialStepFor();
  if (parDefaut === 'reprise' && !autoResume) parDefaut = 'details'; // reprise ratée
  let step: StepId = stepParam ?? parDefaut;
  // Rechargement sur l'écran de reprise (le brouillon est déjà consommé) : retour au parcours normal.
  if (step === 'reprise' && !autoResume) step = parDefaut;
  // Résultats d'un visiteur : rechargement ou adresse tapée à la main, il n'y a plus rien à montrer.
  if (step === 'resultats' && !resultats) step = parDefaut;

  // Inscrit l'étape de départ dans l'adresse (une seule fois). Les changements d'étape passent par l'historique du navigateur
  // (pris en charge par Next, useSearchParams suit aussitôt) et non par router.push : la page étant rendue par le serveur à chaque
  // requête, celui-ci ne changeait l'adresse qu'après un aller-retour, pendant lequel on pouvait déjà saisir.
  const initialStepPinned = useRef(false);
  useEffect(() => {
    if (stepParam || !initialized || initialStepPinned.current) return;
    initialStepPinned.current = true;
    const initialStep = initialStepFor();
    window.history.replaceState(null, '', `/recherche?step=${initialStep}${queryString}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepParam, initialized, hasDraft, answers, queryIdParam, router]);

  // Questions "réellement posées" (pour la barre de progression, pas pour la
  // navigation) : capturées une seule fois dès que les réponses initiales
  // sont connues (brouillon d'annonce ou ?queryId=), jamais recalculées
  // ensuite — sinon répondre à une question en ferait disparaître une autre
  // du compte en cours de route (même classe de bug que l'avance automatique
  // corrigée ci-dessus). Calculé pendant le rendu plutôt que dans un effet :
  // disponible dès le premier rendu utile, pas un rendu de retard.
  const preAnsweredStepsRef = useRef<Set<StepId> | null>(null);
  // Sur le récap de la capture, le lieu (ou le type) peut encore être saisi à la main : le compte n'est figé qu'en en sortant.
  if (initialized && step !== 'recap' && preAnsweredStepsRef.current === null) {
    preAnsweredStepsRef.current = new Set(QUESTION_STEPS.filter((s) => isAnswered(s, answers, etageInRecap)));
  }
  // Pour une maison, l'étage n'est jamais posé : il ne compte pas dans la barre de progression.
  const realQuestionSteps = QUESTION_STEPS.filter((s) => !preAnsweredStepsRef.current?.has(s) && !(s === 'etage' && isHouse(answers)));

  function goTo(nextStep: StepId) {
    window.history.pushState(null, '', `/recherche?step=${nextStep}${queryString}`);
    window.scrollTo(0, 0);
  }

  /** `override` : réponses à jour quand l'appel suit immédiatement un changement (le rendu n'a pas encore eu lieu). */
  function goNext(fromIndex: number, override?: Answers) {
    const next = firstUnansweredFrom(fromIndex + 1, override ?? answers, etageInRecap);
    goTo(next);
  }

  function goBack() {
    router.back();
  }

  function set<K extends keyof Answers>(key: K, value: Answers[K]) {
    setAnswers((prev) => ({ ...prev, [key]: value }));
  }

  // Calcul live des étiquettes DPE/GES (même logique que l'ancien formulaire,
  // lib/dpe-labels.ts) : pas d'UI de surcharge manuelle dans le parcours
  // grand public (simplification assumée, cf. description de la PR) — le
  // calcul automatique est toujours appliqué silencieusement à la soumission.
  const consoValue = cleanNoisyNumber(answers.conso);
  const gesValue = answers.ges ? cleanNoisyNumber(answers.ges) : undefined;
  const computedLabels =
    typeof consoValue === 'number'
      ? computeDpeLabels(consoValue, typeof gesValue === 'number' ? gesValue : undefined)
      : null;

  function handleFinalSubmit(e: FormEvent) {
    e.preventDefault();
    void runSearch();
  }

  /** Reprise automatique ratée : on quitte l'écran de transition pour « Dernière étape », message clair. */
  function failResume(message: string) {
    autoResumeRef.current = false;
    setAutoResume(false);
    setResumeFailed(true);
    setLoading(false);
    setSubmitError(`${COPY.reprise.failed}${message ? ` (${message})` : ''}`);
  }

  /** Garde toutes les réponses dans le brouillon, demande la connexion, puis la recherche reprend ici. */
  function demanderConnexion() {
    writeRechercheDraft({
      raw: '',
      parsed: {
        conso: answers.conso !== '' ? Number(answers.conso.replace(',', '.')) : undefined,
        ges: answers.ges !== '' ? Number(answers.ges.replace(',', '.')) : undefined,
        etage: answers.etage !== '' ? Number(answers.etage) : undefined,
        codePostal: answers.codesPostaux[0],
        surface: answers.surfaceApprox !== '' ? Number(answers.surfaceApprox.replace(',', '.')) : undefined,
        dateDpe: answers.dateDpe || undefined,
        anneeConstruction: answers.anneeConstruction !== '' ? Number(answers.anneeConstruction) : undefined,
        energieFinaleKwh: answers.energieFinaleKwh !== '' ? Number(answers.energieFinaleKwh.replace(',', '.')) : undefined,
        nbNiveaux: answers.nbNiveaux !== '' ? Number(answers.nbNiveaux) : undefined,
        confidence: 1,
      },
      capture: captureRel ? { reliability: captureRel, ...(captureDoutes ? { doutes: captureDoutes } : {}), ...(captureCites.length >= 2 ? { arrondissementsCites: captureCites } : {}) } : undefined,
      resume: { answers: { ...answers } },
    });
    // "connexion-requise" : clé connue de lib/login-messages.ts, jamais un texte libre.
    // Les critères (liste blanche, bornes) voyagent dans `next` : la recherche peut être reprise même si
    // le lien/code de connexion est utilisé dans un autre navigateur.
    const crit = criteriaQuery(answers);
    const message = sansCompte ? 'compte-relance' : 'connexion-requise';
    router.push(`/login?next=${encodeURIComponent(crit ? `/recherche?${crit}` : '/recherche')}&message=${message}`);
  }

  /** Recherche sans compte : rien n'est enregistré ; lien d'annonce, agence et notes ne sont pas envoyés. */
  async function chercherSansCompte(criteres: NewSearchQueryInput) {
    if (messageRefus) return; // un nouvel envoi serait refusé à coup sûr, et compterait comme un essai
    const jeton = jetonRef.current?.();
    if (!jeton) return setSubmitError(COPY.visiteur.enCours);
    setLoading(true);
    try {
      const { listingUrl: _url, listingAgence: _agence, notes: _notes, ...envoi } = criteres;
      const res = await fetch('/api/visiteur/recherche', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...envoi, jeton }),
      });
      // Désactivée entre-temps : parcours habituel.
      if (res.status === 404) return demanderConnexion();
      const body = await res.json();
      if (!res.ok) {
        if (body.code === 'visiteur_limite' || body.code === 'plafond_global') {
          refusVisiteur = String(body.error);
          return setRefus(refusVisiteur);
        }
        if (body.code === 'trop_rapide') throw new Error(COPY.quota.rechercheTropRapide(Number(body.reessayerDans) || 60));
        throw new Error(body.error ?? `Erreur ${res.status}`);
      }
      const { refusSuivant } = body as { refusSuivant?: keyof typeof COPY.visiteur.refus | null };
      if (refusSuivant) {
        refusVisiteur = COPY.visiteur.refus[refusSuivant];
        setRefus(refusVisiteur);
      }
      setResultats({ ...(body as ResultatVisiteur), elargie: criteres.typeElargi === true });
      goTo('resultats');
    } catch (err) {
      setSubmitError(messageAffichable(err));
    } finally {
      setLoading(false);
    }
  }

  async function runSearch() {
    setSubmitError(null);
    setFieldErrors({});

    const payload = {
      consoEp: answers.conso,
      emissionGes: answers.ges,
      // Maison : ni étage, ni niveaux, ni lots (jamais envoyés, même saisis avant de changer de type).
      etage: isHouse(answers) ? '' : answers.etage,
      codesPostaux: answers.codesPostaux,
      chercherToutMarseille: answers.chercherToutMarseille,
      typeBien: answers.typeBien === 'maison' || answers.typeBien === 'appartement' ? answers.typeBien : null,
      surfaceApprox: answers.surfaceApprox,
      surfaceTolerancePct: answers.surfaceTolerancePct,
      typeElargi: answers.typeBien === 'elargi-maison' ? true : undefined,
      nbLotsMin: isHouse(answers) ? '' : answers.nbLotsMin,
      nbLotsMax: isHouse(answers) ? '' : answers.nbLotsMax,
      anneeConstruction: answers.anneeConstruction,
      dateDpe: answers.dateDpe,
      energieFinaleKwh: answers.energieFinaleKwh,
      nbNiveaux: isHouse(answers) ? '' : answers.nbNiveaux,
      listingUrl: answers.listingUrl,
      listingAgence: answers.listingAgence,
      notes: answers.notes,
      etiquetteDpe: computedLabels?.etiquetteDpe || undefined,
      etiquetteGes: computedLabels?.etiquetteGes || undefined,
    };

    const parsed = newSearchQuerySchema.safeParse(payload, { errorMap: erreursSaisie });
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (typeof key === 'string' && !(key in errors)) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      // Une erreur peut porter sur une question déjà passée (ex. étage requis
      // car GES retiré depuis) : on retourne à la première étape concernée
      // plutôt que d'afficher une erreur invisible sur l'écran détails.
      const ERROR_KEY_TO_STEP: Record<string, StepId> = {
        consoEp: 'conso',
        emissionGes: 'ges',
        etage: 'etage',
        typeBien: 'typebien',
        codesPostaux: 'lieu',
      };
      const erroredQuestion = Object.keys(errors)
        .map((key) => ERROR_KEY_TO_STEP[key])
        .find((s): s is StepId => s != null);
      if (autoResumeRef.current) return failResume('');
      if (erroredQuestion && !editing) goTo(erroredQuestion);
      return;
    }

    if (sansCompte) return chercherSansCompte(parsed.data);

    setLoading(true);
    try {
      const res = await fetch('/api/queries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      // Visiteur sans session : le middleware redirige l'API vers /login (ou répond 401). On garde
      // toutes les réponses dans le brouillon et on demande la connexion, puis on reprend ici.
      if (res.status === 401 || (res.redirected && new URL(res.url).pathname === '/login')) {
        demanderConnexion();
        return;
      }
      const body = await res.json();
      if (!res.ok) {
        // Quota mensuel épuisé / trop de recherches d'affilée : messages dédiés (le serveur renvoie la date de renouvellement).
        if (body.code === 'quota_epuise') throw new Error(COPY.quota.epuisees(Number(body.limite) || 5, body.renouvellement ?? null));
        if (body.code === 'adresse_non_acceptee') throw new Error(COPY.adresseNonAcceptee);
        if (body.code === 'trop_rapide') throw new Error(COPY.quota.rechercheTropRapide(Number(body.reessayerDans) || 60));
        throw new Error(body.error ?? `Erreur ${res.status}`);
      }
      // totalAddresses : adresses avant la limite des 100 meilleures (affiché seulement si dépassée).
      const total = Number(body.totalAddresses);
      if (autoResumeRef.current) {
        // Bandeau de bienvenue : une seule fois, au premier affichage des résultats.
        try {
          window.sessionStorage.setItem(WELCOME_FLAG, '1');
        } catch {
          /* sessionStorage indisponible : pas de bandeau, rien de bloquant */
        }
      }
      const shortlistParams = new URLSearchParams();
      if (parsed.data.typeElargi) shortlistParams.set('elargi', '1');
      if (Number.isFinite(total) && total > MAX_ADDRESSES) shortlistParams.set('total', String(total));
      if (Array.isArray(body.degraded)) {
        const lost = [body.degraded.includes('energieFinale') && 'energie', body.degraded.includes('nbNiveaux') && 'niveaux', body.degraded.includes('portee') && 'portee'].filter(Boolean);
        if (lost.length) shortlistParams.set('degraded', lost.join(','));
      }
      // Liste ADEME tronquée (plafond de lignes) : le nombre total annoncé passe à la page de résultats, qui l'affiche.
      if (body.truncated && Number.isFinite(Number(body.truncated.total))) shortlistParams.set('truncated', String(Number(body.truncated.total)));
      const qs = shortlistParams.toString();
      router.push(`/shortlist/${body.queryId}${qs ? `?${qs}` : ''}`);
    } catch (err) {
      if (autoResumeRef.current) return failResume(messageAffichable(err));
      setSubmitError(messageAffichable(err));
      setLoading(false);
    }
  }

  // Reprise automatique : lancée une seule fois, dès que les réponses reprises sont en place.
  const resumeStarted = useRef(false);
  useEffect(() => {
    if (!autoResume || !initialized || resumeStarted.current) return;
    resumeStarted.current = true;
    void runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoResume, initialized]);

  const totalQuestions = realQuestionSteps.length;
  const stepIndex = realQuestionSteps.indexOf(step as (typeof QUESTION_STEPS)[number]);

  if (step === 'resultats' && resultats) {
    return (
      <main className="mx-auto max-w-6xl px-6 pb-16 pt-6">
        <p className="mb-6 text-center text-lg">
          <Logo />
        </p>
        <ResultatsVisiteur resultat={resultats} onCreerCompte={demanderConnexion} onModifier={goBack} limite={messageRefus != null} />
      </main>
    );
  }

  if (prefilling || !initialized) {
    return (
      <main className="mx-auto flex min-h-[60vh] max-w-[560px] items-center justify-center px-6 py-12">
        <p className="text-sm text-muted-foreground">Chargement de la recherche…</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-[560px] px-6 pb-32 pt-6">
      <div className="flex items-center gap-4">
        {step === 'reprise' ? (
          <div className="w-11 shrink-0" aria-hidden="true" />
        ) : (
        <button
          type="button"
          onClick={goBack}
          aria-label="Retour"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-border text-ink transition-colors hover:bg-secondary"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M12.5 16 6 10l6.5-6" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        )}
        <p className="flex-1 text-center text-lg">
          <Logo />
        </p>
        <div className="w-11 shrink-0" aria-hidden="true" />
      </div>

      {step !== 'recap' && step !== 'edition' && step !== 'details' && step !== 'reprise' && (
        <div className="mt-6">
          <ProgressBar step={stepIndex + 1} total={totalQuestions} />
        </div>
      )}

      {step === 'details' && (
        <div className="mt-6">
          <ProgressBar step={totalQuestions} total={totalQuestions} label="Dernière étape" />
        </div>
      )}

      {/* Visiteur déjà limité : annoncé avant la saisie (la dernière étape porte son propre message et le bouton). */}
      {messageRefus && step !== 'details' && step !== 'reprise' && (
        <p data-testid="visiteur-refus-annonce" className="mt-4 rounded-field bg-secondary px-4 py-3 text-sm font-bold text-ink">
          {messageRefus}
        </p>
      )}

      {/* « Modifier la recherche » a son propre message, selon que la relance est gratuite ou non. */}
      {quotaArrivee && quotaArrivee.restantes === 0 && step !== 'edition' && step !== 'reprise' && (
        <div className="mt-4">
          <QuotaEpuise testId="recherche-quota-epuise" limite={quotaArrivee.limite} renouvellement={quotaArrivee.renouvellement} />
        </div>
      )}

      <div className="mt-8">
        {step === 'recap' && (
          <RecapStep
            answers={answers}
            set={set}
            setMany={(patch) => setAnswers((prev) => ({ ...prev, ...patch }))}
            capture={captureRel ? { reliability: captureRel, previewUrl, arrondissementsCites: captureCites, doutes: captureDoutes } : undefined}
            onRedo={() => {
              clearCapturePreview();
              router.push('/');
            }}
            onContinue={() => goTo(firstUnansweredFrom(0, answers, etageInRecap))}
          />
        )}

        {step === 'typebien' && (
          <QuestionLayout
            title={<>{COPY.typeBien.titleBefore}<Highlight>{COPY.typeBien.titleHighlight}</Highlight>{COPY.typeBien.titleMiddle}<Highlight>{COPY.typeBien.titleHighlight2}</Highlight>{COPY.typeBien.titleAfter}</>}
            help={COPY.typeBien.help}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="group" aria-label="Type de bien">
              {(['maison', 'appartement'] as const).map((t) => (
                <Button
                  key={t}
                  type="button"
                  data-testid={`type-${t}`}
                  aria-pressed={answers.typeBien === t}
                  onClick={() => {
                    const next = { ...answers, typeBien: t };
                    setAnswers(next);
                    goNext(stepIndexOf('typebien'), next);
                  }}
                >
                  {COPY.typeBien[t]}
                </Button>
              ))}
            </div>
            <button
              type="button"
              data-testid="type-peu-importe"
              onClick={() => {
                const next: Answers = { ...answers, typeBien: 'peu-importe' };
                setAnswers(next);
                goNext(stepIndexOf('typebien'), next);
              }}
              className="mt-4 flex min-h-[44px] w-full items-center justify-center text-center text-sm font-bold text-muted-foreground hover:underline"
            >
              {COPY.typeBien.peuImporte}
            </button>
            {fieldErrors.typeBien && <p className="mt-2 text-sm text-destructive">{fieldErrors.typeBien}</p>}
          </QuestionLayout>
        )}

        {step === 'conso' && (
          <QuestionLayout
            title={<>Quelle est la <Highlight>consommation</Highlight> du logement ?</>}
            help="C'est le chiffre à côté de la lettre du diagnostic énergétique, en kWh/m²/an."
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (answers.conso.trim() !== '') goNext(stepIndexOf('conso'));
              }}
            >
              <input
                className="input text-lg"
                type="text"
                inputMode="decimal"
                placeholder="ex. 206"
                value={answers.conso}
                onChange={(e) => set('conso', e.target.value)}
                autoFocus
              />
              {fieldErrors.consoEp && <p className="mt-2 text-sm text-destructive">{fieldErrors.consoEp}</p>}
              <div className="mt-8">
                <Button type="submit" className="w-full" disabled={answers.conso.trim() === ''}>
                  Continuer
                </Button>
              </div>
            </form>
          </QuestionLayout>
        )}

        {step === 'ges' && (
          <QuestionLayout
            title={<>Et les <Highlight>émissions de gaz à effet de serre</Highlight> ?</>}
            help="En kg de CO₂ par m² et par an. Facultatif, mais ça affine beaucoup la recherche."
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                goNext(stepIndexOf('ges'));
              }}
            >
              <input
                className="input text-lg"
                type="text"
                inputMode="decimal"
                placeholder="ex. 8"
                value={answers.ges}
                onChange={(e) => set('ges', e.target.value)}
                autoFocus
              />
              {fieldErrors.emissionGes && <p className="mt-2 text-sm text-destructive">{fieldErrors.emissionGes}</p>}
              <div className="mt-8 space-y-3">
                <Button type="submit" className="w-full">
                  Continuer
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    set('ges', '');
                    goNext(stepIndexOf('ges'));
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center text-center text-sm font-bold text-muted-foreground hover:underline"
                >
                  Je ne sais pas, passer
                </button>
              </div>
            </form>
          </QuestionLayout>
        )}

        {step === 'etage' && (
          <QuestionLayout
            title={<>À quel <Highlight>étage</Highlight> est le logement ?</>}
            help="Facultatif : il sert d'indicateur, jamais à écarter une adresse. RDC = 0."
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                goNext(stepIndexOf('etage'));
              }}
            >
              <input
                className="input text-lg"
                type="text"
                inputMode="numeric"
                placeholder="ex. 3"
                value={answers.etage}
                onChange={(e) => set('etage', e.target.value)}
                autoFocus
              />
              {fieldErrors.etage && <p className="mt-2 text-sm text-destructive">{fieldErrors.etage}</p>}
              <div className="mt-8 space-y-3">
                <Button type="submit" className="w-full">
                  Continuer
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    set('etage', '');
                    goNext(stepIndexOf('etage'));
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center text-center text-sm font-bold text-muted-foreground hover:underline"
                >
                  Je ne sais pas, passer
                </button>
              </div>
            </form>
          </QuestionLayout>
        )}

        {step === 'lieu' && (
          <QuestionLayout
            title={<>{COPY.lieu.titleBefore}<Highlight>{COPY.lieu.titleHighlight}</Highlight>{COPY.lieu.titleAfter}</>}
            help={COPY.lieu.help}
          >
            <LieuPicker
              value={{ codesPostaux: answers.codesPostaux, chercherToutMarseille: answers.chercherToutMarseille, lieux: answers.lieux }}
              onChange={(lieu) => setAnswers((prev) => ({ ...prev, ...lieu }))}
              error={fieldErrors.codesPostaux}
            />
            <div className="mt-8">
              <Button
                type="button"
                className="w-full"
                disabled={!answers.chercherToutMarseille && answers.codesPostaux.length === 0}
                onClick={() => goNext(stepIndexOf('lieu'))}
              >
                Continuer
              </Button>
            </div>
          </QuestionLayout>
        )}

        {step === 'surface' && (
          <QuestionLayout
            title={<>Quelle <Highlight>surface</Highlight> fait le logement ?</>}
            help="En m², telle qu'elle figure dans l'annonce. Facultatif, mais la surface affine beaucoup le résultat."
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                goNext(stepIndexOf('surface'));
              }}
            >
              <input
                className="input text-lg"
                type="text"
                inputMode="decimal"
                placeholder="ex. 54"
                aria-label="Surface en m²"
                value={answers.surfaceApprox}
                onChange={(e) => set('surfaceApprox', e.target.value)}
                autoFocus
              />
              {fieldErrors.surfaceApprox && <p className="mt-2 text-sm text-destructive">{fieldErrors.surfaceApprox}</p>}
              <div className="mt-8 space-y-3">
                <Button type="submit" className="w-full">
                  Continuer
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    set('surfaceApprox', '');
                    goNext(stepIndexOf('surface'));
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center text-center text-sm font-bold text-muted-foreground hover:underline"
                >
                  Je ne sais pas, passer
                </button>
              </div>
            </form>
          </QuestionLayout>
        )}

        {step === 'edition' && (
          <EditStep
            answers={answers}
            set={set}
            setAnswers={setAnswers}
            fieldErrors={fieldErrors}
            submitError={submitError}
            loading={loading}
            onSubmit={handleFinalSubmit}
          />
        )}

        {step === 'reprise' && <ResumeStep answers={answers} />}

        {step === 'details' && (
          <DetailsStep
            resumeFailed={resumeFailed}
            answers={answers}
            set={set}
            computedLabels={computedLabels}
            fieldErrors={fieldErrors}
            submitError={submitError}
            loading={loading}
            onSubmit={handleFinalSubmit}
            attente={sansCompte && verification !== 'ready'}
            verificationEnCours={verification === 'verifying'}
            refus={
              messageRefus ? (
                <>
                  <p role="alert" data-testid="visiteur-refus" className="rounded-field bg-secondary px-4 py-3 text-sm font-bold text-ink">
                    {messageRefus}
                  </p>
                  <Button type="button" className="mt-4 w-full" onClick={demanderConnexion}>
                    {COPY.visiteur.creerCompte}
                  </Button>
                </>
              ) : null
            }
            apresFormulaire={
              sansCompte && !messageRefus && <VerificationRecherche jetonRef={jetonRef} onStatus={setVerification} />
            }
          />
        )}
      </div>
    </main>
  );
}

function QuestionLayout({
  title,
  help,
  children,
}: {
  title: React.ReactNode;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h1 className="text-2xl font-extrabold leading-snug text-ink sm:text-3xl">{title}</h1>
      {help && <p className="mt-3 text-sm text-muted-foreground">{help}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

type CaptureRecap = { reliability: Record<CaptureField, Reliability>; previewUrl: string | null; arrondissementsCites?: number[]; doutes?: Doutes };

function RecapStep({
  answers,
  set,
  setMany,
  capture,
  onRedo,
  onContinue,
}: {
  answers: Answers;
  set: <K extends keyof Answers>(key: K, value: Answers[K]) => void;
  setMany: (patch: Partial<Answers>) => void;
  capture?: CaptureRecap;
  onRedo: () => void;
  onContinue: () => void;
}) {
  if (capture) return <CaptureRecapView answers={answers} set={set} setMany={setMany} capture={capture} onRedo={onRedo} onContinue={onContinue} />;

  const pills: { label: string }[] = [];
  if (answers.conso) pills.push({ label: `${answers.conso} kWh/m²/an` });
  if (answers.ges) pills.push({ label: `${answers.ges} kg CO₂/m²/an` });
  if (answers.typeBien === 'maison' || answers.typeBien === 'appartement') pills.push({ label: COPY.typeBien.chip[answers.typeBien] });
  if (answers.etage && !isHouse(answers)) pills.push({ label: `Étage ${answers.etage}` });
  if (answers.chercherToutMarseille) pills.push({ label: 'Tout Marseille' });
  else if (wholeBigCity(answers.codesPostaux)) pills.push({ label: `Tout ${districtLabel(answers.codesPostaux[0])?.split(' ')[0]}` });
  else answers.codesPostaux.forEach((cp) => pills.push({ label: placeText(cp, answers.lieux) }));

  return (
    <div>
      <h1 className="text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
        On a compris ça, <Highlight>c&apos;est bon</Highlight> ?
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Vérifie ces valeurs avant de lancer la recherche. Tu pourras les corriger à l&apos;étape suivante
        si besoin.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        {pills.length > 0 ? (
          pills.map((p) => (
            <Chip key={p.label} variant="neutral">
              {p.label}
            </Chip>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">
            On n&apos;a rien trouvé d&apos;exploitable dans le texte collé — pas de souci, les questions
            suivantes s&apos;en chargent.
          </p>
        )}
      </div>
      <div className="mt-8">
        <Button type="button" className="w-full" onClick={onContinue}>
          Continuer
        </Button>
      </div>
    </div>
  );
}

/**
 * Récap d'un import par capture : même écran que le récap du texte collé
 * (même place dans le parcours, même bouton pour continuer), avec en plus
 * chaque valeur éditable, sa fiabilité, et l'aperçu LOCAL de la capture.
 * Rien ne part sans cette confirmation.
 */
function CaptureRecapView({
  answers,
  set,
  setMany,
  capture: captureProp,
  onRedo,
  onContinue,
}: {
  answers: Answers;
  set: <K extends keyof Answers>(key: K, value: Answers[K]) => void;
  setMany: (patch: Partial<Answers>) => void;
  capture: CaptureRecap;
  onRedo: () => void;
  onContinue: () => void;
}) {
  const quota = useQuota();
  const cout = useCoutRecherche(critereCout(answers));
  const gratuit = cout?.cout === 0;
  const [edited, setEdited] = useState<Set<string>>(new Set());
  const touch = (k: string) => setEdited((prev) => new Set(prev).add(k));
  const C = COPY.capture;
  // Un brouillon enregistré avant l'ajout d'un champ n'a pas sa fiabilité : champ « non lu » (jamais « lu » par défaut).
  const capture: CaptureRecap = {
    ...captureProp,
    reliability: { ...Object.fromEntries(CAPTURE_FIELDS.map((f) => [f, 'absent'])), ...captureProp.reliability } as Record<CaptureField, Reliability>,
  };

  function Badge({ id, field }: { id: string; field: CaptureField }) {
    if (edited.has(id)) return <Chip variant="outline">{C.badgeEdited}</Chip>;
    const r = capture.reliability[field];
    if (r === 'repli') return <Chip variant="highlight">{C.badgeCheck}</Chip>;
    if (r === 'absent') return <Chip variant="outline">{C.badgeUnread}</Chip>;
    return <Chip variant="neutral">{C.badgeRead}</Chip>;
  }

  // Bandeau « Je n'ai pas pu lire la consommation / le GES » affiché : il remplace la ligne « non lu — on te le demandera ensuite ».
  const figuresBanner = (capture.reliability.consoKwh === 'absent' && answers.conso.trim() === '') || (capture.reliability.gesKg === 'absent' && answers.ges.trim() === '');
  const row = (id: string, field: CaptureField, label: string, unit: string, value: string, onChange: (v: string) => void, inputMode: 'decimal' | 'numeric' | 'text' = 'decimal') => (
    <div key={id} className="flex flex-wrap items-center gap-3" data-testid={`recap-${id}`} data-reliability={capture.reliability[field]}>
      <label htmlFor={`recap-${id}`} className="w-40 text-sm font-bold text-ink">
        {label}
      </label>
      <input
        id={`recap-${id}`}
        className={`input ${id === 'date' ? 'w-44' : 'w-32'}`} // la date (jj/mm/aaaa + icône calendrier) a besoin de ~155 px
        type={id === 'date' ? 'date' : 'text'}
        inputMode={id === 'date' ? undefined : inputMode}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          touch(id);
        }}
      />
      {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
      <Badge id={id} field={field} />
      {(field === 'consoKwh' || field === 'gesKg') && capture.doutes?.[field] && !edited.has(id) && (
        <p data-testid={`recap-doute-${id}`} className="w-full rounded-field bg-highlight px-3 py-2 text-xs font-bold text-ink">
          {C.doubtfulFigure(capture.doutes[field]!)}
        </p>
      )}
      {capture.reliability[field] === 'absent' && !edited.has(id) && ((field === 'consoKwh' || field === 'gesKg') && !figuresBanner) && (
        <span className="text-xs text-muted-foreground">{C.unreadHint}</span>
      )}
    </div>
  );

  // Lieux incohérents sur la page (arrondissements 4e et 5e) : rien n'est proposé, le message le dit ; il disparaît dès qu'un lieu est choisi.
  const cites = capture.arrondissementsCites ?? [];
  const ambiguousArr = cites.length >= 2 && capture.reliability.codePostal === 'absent' && answers.codesPostaux.length === 0 && !answers.chercherToutMarseille && !edited.has('lieu');

  // Type de bien : lu (maison / appartement) ou non lu ; une maison masque l'étage et les étages de l'immeuble.
  const typeBienRow = (
    <div key="typebien" className="flex flex-wrap items-center gap-3" data-testid="recap-typebien" data-reliability={capture.reliability.typeBien}>
      <label htmlFor="recap-typebien" className="w-40 text-sm font-bold text-ink">
        {C.typeBienLabel}
      </label>
      <select
        id="recap-typebien"
        className="input w-44"
        value={answers.typeBien === 'maison' || answers.typeBien === 'appartement' ? answers.typeBien : ''}
        onChange={(e) => {
          set('typeBien', e.target.value as Answers['typeBien']);
          touch('typebien');
        }}
      >
        <option value="">{C.typeBienNone}</option>
        <option value="maison">{COPY.typeBien.chip.maison}</option>
        <option value="appartement">{COPY.typeBien.chip.appartement}</option>
      </select>
      <Badge id="typebien" field="typeBien" />
      {capture.reliability.typeBien === 'absent' && !edited.has('typebien') && <span className="text-xs text-muted-foreground">{C.unreadHint}</span>}
    </div>
  );

  // Lieu : même saisie assistée que le parcours (codes postaux, cinq au plus, « Toute la ville » pour Paris, Lyon, Marseille).
  const lieuRow = (
    <div key="lieu" data-testid="recap-lieu" data-reliability={capture.reliability.codePostal}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-40 text-sm font-bold text-ink">{C.lieuLabel}</span>
        <Badge id="lieu" field="codePostal" />
        {capture.reliability.codePostal === 'absent' && !edited.has('lieu') && !ambiguousArr && <span className="text-xs text-muted-foreground">{C.unreadHint}</span>}
      </div>
      <div className="mt-2">
        <LieuPicker
          autoFocus={false}
          value={{ codesPostaux: answers.codesPostaux, chercherToutMarseille: answers.chercherToutMarseille, lieux: answers.lieux }}
          onChange={(lieu) => {
            setMany(lieu);
            // Le chargement des libellés (« 13004 » → « Marseille 4e ») appelle aussi onChange : seul un changement de lieu compte comme une modification.
            const same = lieu.chercherToutMarseille === answers.chercherToutMarseille && lieu.codesPostaux.join(',') === answers.codesPostaux.join(',');
            if (!same) touch('lieu');
          }}
        />
      </div>
    </div>
  );

  // Champs facultatifs NON lus : regroupés sous « Pour affiner (facultatif) » (selon la lecture initiale,
  // pour ne pas déplacer un champ pendant la saisie).
  const optional: { id: string; field: CaptureField; node: () => React.ReactNode }[] = [
    { id: 'etage', field: 'etage', node: () => row('etage', 'etage', 'Étage', '(RDC = 0)', answers.etage, (v) => set('etage', v), 'numeric') },
    { id: 'surface', field: 'surface', node: () => row('surface', 'surface', 'Surface', 'm²', answers.surfaceApprox, (v) => set('surfaceApprox', v)) },
    { id: 'annee', field: 'anneeConstruction', node: () => row('annee', 'anneeConstruction', 'Année de construction', '', answers.anneeConstruction, (v) => set('anneeConstruction', v), 'numeric') },
    { id: 'date', field: 'dateDpe', node: () => row('date', 'dateDpe', 'Date du DPE', '', answers.dateDpe, (v) => set('dateDpe', v), 'text') },
    { id: 'niveaux', field: 'nbNiveaux', node: () => row('niveaux', 'nbNiveaux', C.nbNiveauxLabel, C.nbNiveauxExample, answers.nbNiveaux, (v) => set('nbNiveaux', v), 'numeric') },
    { id: 'energie', field: 'energieFinaleKwh', node: () => row('energie', 'energieFinaleKwh', C.energieFinaleLabel, C.energieFinaleExample, answers.energieFinaleKwh, (v) => set('energieFinaleKwh', v), 'numeric') },
  ];
  // Maison : l'étage et les niveaux n'existent pas ; on ne les affiche pas (même lus sur la page).
  const shown = optional.filter((o) => !(isHouse(answers) && (o.id === 'etage' || o.id === 'niveaux')));
  const readOptional = shown.filter((o) => capture.reliability[o.field] !== 'absent');
  const unreadOptional = shown.filter((o) => capture.reliability[o.field] === 'absent');
  const idOf: Record<CaptureField, string> = { consoKwh: 'conso', gesKg: 'ges', surface: 'surface', etage: 'etage', anneeConstruction: 'annee', dateDpe: 'date', arrondissement: 'lieu', codePostal: 'lieu', typeBien: 'typebien', energieFinaleKwh: 'energie', nbNiveaux: 'niveaux' };
  const missingConso = capture.reliability.consoKwh === 'absent' && answers.conso.trim() === '';
  const missingGes = capture.reliability.gesKg === 'absent' && answers.ges.trim() === '';
  // Arrondissement ambigu (la page en cite plusieurs) : message dédié, pas « valeur déduite de la position des chiffres ».
  const checkFields = (Object.keys(idOf) as CaptureField[]).filter((f) => capture.reliability[f] === 'repli' && !edited.has(idOf[f]) && !(f === 'consoKwh' && capture.doutes?.consoKwh) && !(f === 'gesKg' && capture.doutes?.gesKg) && /* message propre sous la case */ f !== 'arrondissement' && !(f === 'codePostal' && cites.length >= 2) && !(isHouse(answers) && (f === 'etage' || f === 'nbNiveaux'))).map((f) => C.fieldLabels[f]);
  const hasCheck = checkFields.length > 0;

  return (
    <div data-testid="capture-recap">
      <h1 className="text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
        {C.recapTitle}{' '}
        <span className="whitespace-nowrap">
          <Highlight>{C.recapTitleHighlight}</Highlight>
          {'\u00a0?'}
        </span>
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">{C.recapIntro}</p>

      {capture.previewUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={capture.previewUrl} alt={C.previewAlt} className="mt-5 max-h-32 rounded-card border border-border object-contain" />
      )}

      {(missingConso || missingGes) && (
        <p data-testid="recap-missing-figures" role="status" className="mt-4 rounded-field bg-highlight px-3 py-2 text-sm font-bold text-ink">
          {missingConso && missingGes ? C.missingFiguresBoth : missingConso ? C.missingFiguresConso : C.missingFiguresGes}
        </p>
      )}

      <div className="mt-6 space-y-3">
        {typeBienRow}
        {row('conso', 'consoKwh', 'Consommation', 'kWh/m²/an', answers.conso, (v) => set('conso', v))}
        {row('ges', 'gesKg', 'Émissions GES', 'kg CO₂/m²/an', answers.ges, (v) => set('ges', v))}
        {lieuRow}
        {ambiguousArr && (
          <p data-testid="recap-arrondissement-ambigu" className="rounded-field bg-highlight px-3 py-2 text-xs font-bold text-ink">
            {C.ambiguousArrondissement(cites)}
          </p>
        )}
        {readOptional.map((o) => o.node())}
      </div>

      {hasCheck && (
        <p data-testid="recap-check-help" className="mt-4 rounded-field bg-highlight px-3 py-2 text-xs font-bold text-ink">
          {C.checkHelp(checkFields)}
        </p>
      )}

      {unreadOptional.length > 0 && (
        <section className="mt-8" data-testid="recap-optional">
          <h2 className="text-sm font-extrabold uppercase tracking-wide text-primary">{C.refineTitle}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{C.refineHint}</p>
          <div className="mt-3 space-y-3">{unreadOptional.map((o) => o.node())}</div>
        </section>
      )}

      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        {quota && quota.restantes === 0 && !gratuit ? (
          <p data-testid="quota-epuise" role="status" className="rounded-field bg-secondary px-4 py-3 text-sm font-bold text-ink">
            {COPY.quota.epuisees(quota.limite, quota.renouvellement)}
          </p>
        ) : (
          <Button type="button" className="w-full sm:w-auto" onClick={onContinue}>
            {C.ok}
          </Button>
        )}
        <Button type="button" variant="secondary" className="w-full sm:w-auto" onClick={onRedo}>
          {C.redo}
        </Button>
      </div>
      {gratuit && cout ? (
        <p data-testid="quota-gratuit" className="mt-3 text-sm text-muted-foreground">
          {COPY.quota.modificationGratuite(cout.modificationsGratuitesRestantes)}
        </p>
      ) : (
        quota &&
        quota.restantes > 0 && (
          <p data-testid="quota-recap" className="mt-3 text-sm text-muted-foreground">
            {quota.restantes === 1 ? COPY.quota.recapDerniere : COPY.quota.recapUtilise(quota.restantes)}
          </p>
        )
      )}
    </div>
  );
}

/** Une ligne pour reconnaître sa recherche : diagnostic lu + zone. */
function resumeSummary(a: Answers): string {
  const parts: string[] = [];
  if (a.conso) parts.push(`${a.conso} kWh/m²/an`);
  if (a.ges) parts.push(`${a.ges} kg CO₂/m²/an`);
  if (a.typeBien === 'maison' || a.typeBien === 'appartement') parts.push(COPY.typeBien.chip[a.typeBien]);
  const whole = wholeCityOf(a);
  if (whole) parts.push(`Tout ${whole === 'marseille' ? 'Marseille' : whole === 'paris' ? 'Paris' : 'Lyon'}`);
  else if (a.codesPostaux.length) parts.push(a.codesPostaux.map((cp) => a.lieux[cp] ?? districtLabel(cp) ?? cp).join(', '));
  return parts.join(' · ');
}

/** Écran de transition après connexion : aucun champ, aucun bouton, hauteur stable. */
function ResumeStep({ answers }: { answers: Answers }) {
  return (
    <div data-testid="reprise-screen" className="min-h-[18rem]">
      <h1 className="text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
        {COPY.reprise.titleBefore}
        <Highlight>{COPY.reprise.titleHighlight}</Highlight>
        {COPY.reprise.titleAfter}
      </h1>
      <p className="mt-3 text-ink-secondary">{COPY.reprise.subtitle}</p>
      <p data-testid="reprise-recap" className="mt-6 rounded-field bg-secondary px-4 py-3 text-sm text-ink">
        <span className="font-bold">{COPY.reprise.recapLabel} :</span> {resumeSummary(answers)}
      </p>
      <div
        role="progressbar"
        aria-label={COPY.reprise.progressLabel}
        aria-valuetext={COPY.reprise.progressLabel}
        className="mt-6 h-2 overflow-hidden rounded-full bg-secondary"
      >
        <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
      </div>
      <p className="mt-2 text-sm font-bold text-ink">{COPY.reprise.progressLabel}</p>
      <div role="status" aria-live="polite" className="sr-only">
        {COPY.reprise.liveStart}
      </div>
    </div>
  );
}

function DetailsStep({
  answers,
  set,
  computedLabels,
  fieldErrors,
  submitError,
  loading,
  onSubmit,
  resumeFailed = false,
  attente = false,
  verificationEnCours = false,
  apresFormulaire = null,
  refus = null,
}: {
  resumeFailed?: boolean;
  /** Visiteur : la vérification anti-robots n'a pas encore donné de jeton. */
  attente?: boolean;
  verificationEnCours?: boolean;
  apresFormulaire?: React.ReactNode;
  /** Visiteur refusé pour aujourd'hui : prend la place du bouton de recherche. */
  refus?: React.ReactNode;
  answers: Answers;
  set: SetAnswer;
  computedLabels: ReturnType<typeof computeDpeLabels> | null;
  fieldErrors: Record<string, string>;
  submitError: string | null;
  loading: boolean;
  onSubmit: (e: FormEvent) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <form onSubmit={onSubmit}>
      <h1 className="text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
        <Highlight>Dernière étape</Highlight> avant les résultats
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Ajouter des détails sur l&apos;annonce est facultatif, mais ça aide à affiner le classement des
        adresses probables.
      </p>

      <div className="mt-4 rounded-field bg-secondary px-4 py-3 text-sm text-ink">
        {computedLabels ? (
          <p>
            Diagnostic estimé : <strong>{computedLabels.etiquetteDpe}</strong>
            {computedLabels.etiquetteGes &&
              ` (conso ${computedLabels.etiquetteConso} / GES ${computedLabels.etiquetteGes})`}
          </p>
        ) : (
          <p className="text-muted-foreground">Diagnostic estimé indisponible (conso manquante).</p>
        )}
      </div>

      <details className="mt-6 rounded-card border border-border bg-card p-5" open={expanded || Boolean(fieldErrors.surfaceApprox)} onToggle={(e) => setExpanded(e.currentTarget.open)}>
        <summary className="-my-3 cursor-pointer py-3 text-sm font-bold text-ink">Ajouter des détails sur l&apos;annonce</summary>

        <DetailsFields answers={answers} set={set} fieldErrors={fieldErrors} />
      </details>

      {submitError && <p className="mt-6 text-sm text-destructive">{submitError}</p>}

      <div className="mt-8">
        {refus ?? (
          <Button type="submit" className="w-full" disabled={loading || attente}>
            {loading ? 'Recherche en cours…' : attente && verificationEnCours ? COPY.visiteur.enCours : resumeFailed ? COPY.reprise.retry : 'Voir les résultats'}
          </Button>
        )}
        {apresFormulaire}
      </div>
    </form>
  );
}

type SetAnswer = <K extends keyof Answers>(key: K, value: Answers[K]) => void;

function DetailsFields({
  answers,
  set,
  fieldErrors,
}: {
  answers: Answers;
  set: SetAnswer;
  fieldErrors: Record<string, string>;
}) {
  return (
    <div className="mt-5 space-y-5">
      <div className="grid grid-cols-2 gap-4">
        <DetailField label="Surface habitable (m²)" error={fieldErrors.surfaceApprox}>
          <input
            className="input"
            type="text"
            inputMode="decimal"
            placeholder="ex. 86"
            value={answers.surfaceApprox}
            onChange={(e) => set('surfaceApprox', e.target.value)}
          />
        </DetailField>
        <DetailField label="Tolérance (%)" error={fieldErrors.surfaceTolerancePct}>
          <input
            className="input"
            type="text"
            inputMode="decimal"
            value={answers.surfaceTolerancePct}
            onChange={(e) => set('surfaceTolerancePct', e.target.value)}
          />
        </DetailField>
      </div>

      {!isHouse(answers) && (
      <div className="grid grid-cols-2 gap-4">
        <DetailField label="Nb de logements min" error={fieldErrors.nbLotsMin}>
          <input
            className="input"
            type="text"
            inputMode="numeric"
            placeholder="ex. 10"
            value={answers.nbLotsMin}
            onChange={(e) => set('nbLotsMin', e.target.value)}
          />
        </DetailField>
        <DetailField label="Nb de logements max" error={fieldErrors.nbLotsMax}>
          <input
            className="input"
            type="text"
            inputMode="numeric"
            placeholder="ex. 15"
            value={answers.nbLotsMax}
            onChange={(e) => set('nbLotsMax', e.target.value)}
          />
        </DetailField>
      </div>
      )}

      <DetailField label="Année de construction (±1 an)" error={fieldErrors.anneeConstruction}>
        <input
          className="input"
          type="text"
          inputMode="numeric"
          placeholder="ex. 1930"
          value={answers.anneeConstruction}
          onChange={(e) => set('anneeConstruction', e.target.value)}
        />
      </DetailField>

      <DetailField label="Date du DPE (facultatif)" error={fieldErrors.dateDpe}>
        <input
          className="input"
          type="date"
          value={answers.dateDpe}
          onChange={(e) => set('dateDpe', e.target.value)}
        />
      </DetailField>
      {!isHouse(answers) && (
      <DetailField label={COPY.capture.nbNiveauxDetailLabel} help={COPY.capture.nbNiveauxHelp} error={fieldErrors.nbNiveaux}>
        <input
          className="input"
          type="text"
          inputMode="numeric"
          placeholder="ex. 4"
          data-testid="detail-nb-niveaux"
          value={answers.nbNiveaux}
          onChange={(e) => set('nbNiveaux', e.target.value)}
        />
      </DetailField>
      )}
      <DetailField label={COPY.capture.energieFinaleDetailLabel} error={fieldErrors.energieFinaleKwh}>
        <input
          className="input"
          type="text"
          inputMode="decimal"
          placeholder="ex. 7415"
          data-testid="detail-energie-finale"
          value={answers.energieFinaleKwh}
          onChange={(e) => set('energieFinaleKwh', e.target.value)}
        />
      </DetailField>
      {dpeDateWarning(answers.dateDpe) && (
        <p data-testid="date-warning" role="status" className="-mt-3 text-xs text-destructive">
          {dpeDateWarning(answers.dateDpe)}
        </p>
      )}

      <DetailField label="Lien de l'annonce" error={fieldErrors.listingUrl}>
        <input
          className="input"
          type="text"
          placeholder="https://..."
          value={answers.listingUrl}
          maxLength={LIEN_ANNONCE_MAX}
          onChange={(e) => set('listingUrl', e.target.value)}
        />
      </DetailField>

      <DetailField label="Agence" error={fieldErrors.listingAgence}>
        <input
          className="input"
          type="text"
          value={answers.listingAgence}
          maxLength={AGENCE_MAX}
          onChange={(e) => set('listingAgence', e.target.value)}
        />
      </DetailField>

      <DetailField label="Notes" error={fieldErrors.notes}>
        <textarea
          className="input"
          rows={3}
          value={answers.notes}
          maxLength={NOTES_MAX}
          onChange={(e) => set('notes', e.target.value)}
        />
      </DetailField>
    </div>
  );
}

/**
 * Édition d'une recherche existante (« Modifier la recherche ») : tous les
 * critères sur un seul écran, préremplis et modifiables. Valider crée une
 * nouvelle recherche (POST /api/queries) ; l'ancienne reste dans l'historique.
 */
function EditStep({
  answers,
  set,
  setAnswers,
  fieldErrors,
  submitError,
  loading,
  onSubmit,
}: {
  answers: Answers;
  set: SetAnswer;
  setAnswers: React.Dispatch<React.SetStateAction<Answers>>;
  fieldErrors: Record<string, string>;
  submitError: string | null;
  loading: boolean;
  onSubmit: (e: FormEvent) => void;
}) {
  const quota = useQuota();
  const cout = useCoutRecherche(critereCout(answers));
  const gratuit = cout?.cout === 0;
  const epuise = !!quota && quota.restantes === 0 && !gratuit;
  return (
    <form onSubmit={onSubmit} data-testid="edit-search">
      <h1 className="text-2xl font-extrabold leading-snug text-ink sm:text-3xl">
        Modifier la <Highlight>recherche</Highlight>
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Change ce que tu veux : la recherche est relancée avec ces critères, l&apos;ancienne reste dans ton historique.
      </p>

      <div className="mt-6 space-y-5">
        <div className="grid grid-cols-2 gap-4">
          <DetailField label="Consommation (kWh/m²/an)" error={fieldErrors.consoEp}>
            <input
              className="input"
              type="text"
              inputMode="decimal"
              value={answers.conso}
              onChange={(e) => set('conso', e.target.value)}
            />
          </DetailField>
          <DetailField label="Émissions GES (kg CO₂/m²/an)" error={fieldErrors.emissionGes}>
            <input
              className="input"
              type="text"
              inputMode="decimal"
              value={answers.ges}
              onChange={(e) => set('ges', e.target.value)}
            />
          </DetailField>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink-secondary">Type de bien</legend>
          <div className="grid grid-cols-3 gap-3" data-testid="edit-type-bien">
            {(
              [
                ['maison', COPY.typeBien.maison],
                ['appartement', COPY.typeBien.appartement],
                ['peu-importe', COPY.typeBien.peuImporte],
              ] as const
            ).map(([t, label]) => (
              <ChoiceCard
                key={t}
                type="radio"
                name="type-bien"
                label={label}
                checked={answers.typeBien === t}
                onChange={() => set('typeBien', t)}
              />
            ))}
          </div>
          {answers.typeBien === 'elargi-maison' && (
            <p data-testid="edit-elargie" className="mt-2 text-sm text-muted-foreground">
              {COPY.empty.elargieModifier}
            </p>
          )}
          {fieldErrors.typeBien && <p className="mt-2 text-sm text-destructive">{fieldErrors.typeBien}</p>}
        </fieldset>

        {!isHouse(answers) && (
          <DetailField label="Étage (0 = rez-de-chaussée)" error={fieldErrors.etage}>
            <input
              className="input"
              type="text"
              inputMode="numeric"
              placeholder="ex. 3"
              value={answers.etage}
              onChange={(e) => set('etage', e.target.value)}
            />
          </DetailField>
        )}

        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink-secondary">{COPY.lieu.editLegend}</legend>
          <LieuPicker
            autoFocus={false}
            value={{ codesPostaux: answers.codesPostaux, chercherToutMarseille: answers.chercherToutMarseille, lieux: answers.lieux }}
            onChange={(lieu) => setAnswers((prev) => ({ ...prev, ...lieu }))}
            error={fieldErrors.codesPostaux}
          />
        </fieldset>

        <DetailsFields answers={answers} set={set} fieldErrors={fieldErrors} />
      </div>

      {submitError && <p className="mt-6 text-sm text-destructive">{submitError}</p>}

      <div className="mt-8">
        {epuise && quota ? (
          <p data-testid="quota-epuise" role="status" className="rounded-field bg-secondary px-4 py-3 text-sm font-bold text-ink">
            {COPY.quota.epuisees(quota.limite, quota.renouvellement)}
          </p>
        ) : (
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? 'Recherche en cours…' : 'Relancer la recherche'}
          </Button>
        )}
        {gratuit && cout ? (
          <p data-testid="quota-gratuit" className="mt-3 text-sm text-muted-foreground">
            {COPY.quota.modificationGratuite(cout.modificationsGratuitesRestantes)}
          </p>
        ) : (
          quota &&
          quota.restantes > 0 && (
            <p data-testid="quota-recap" className="mt-3 text-sm text-muted-foreground">
              {quota.restantes === 1 ? COPY.quota.recapDerniere : COPY.quota.recapUtilise(quota.restantes)}
            </p>
          )
        )}
      </div>
    </form>
  );
}

function DetailField({ label, error, help, children }: { label: string; error?: string; help?: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink-secondary">{label}</span>
      {children}
      {help && <span className="mt-1 block text-xs text-muted-foreground">{help}</span>}
      {error && <span className="mt-1 block text-xs text-destructive">{error}</span>}
    </label>
  );
}
