import type { ReactNode } from 'react';
import { LEGAL } from '@/lib/legal';
import { VISITEUR_ADRESSES_MAX, VISITEUR_ESSAIS_PAR_JOUR, VISITEUR_RECHERCHES_PAR_JOUR } from '@/lib/limites';
import { B, Mail, P, UL, type LegalSection } from './LegalPage';

// Textes juridiques repris tels quels du document source « Pages légales — Where is le bien ? ». Seuls les passages
// dont une valeur est inconnue (lib/legal.ts : `null` / offre payante inactive) sont omis ; aucun crochet n'est affiché.

const Contact = () => <Mail address={LEGAL.contact} />;
const Dt = ({ children }: { children: ReactNode }) => <li>{children}</li>;

// ----------------------------------------------------------------------------------------------- Mentions légales
export const MENTIONS = {
  title: 'Mentions légales',
  intro: (
    <P>
      Le site {LEGAL.siteHost} (« {LEGAL.siteName} ») est édité par {LEGAL.editeur}.
    </P>
  ),
  sections: [
    {
      id: 'editeur',
      title: 'Éditeur',
      body: (
        <>
          <UL>
            <Dt><B>Nom :</B> {LEGAL.editeur}</Dt>
            {LEGAL.nomCommercial && <Dt><B>Nom commercial :</B> {LEGAL.nomCommercial}</Dt>}
            <Dt><B>SIREN :</B> {LEGAL.siren} · <B>SIRET :</B> {LEGAL.siret} · <B>Code APE :</B> {LEGAL.ape}</Dt>
            <Dt><B>Inscription :</B> Registre national des entreprises (RNE) ; non inscrite au RCS</Dt>
            <Dt><B>Adresse :</B> {LEGAL.adresse}</Dt>
            <Dt><B>Contact :</B> <Contact /></Dt>
            <Dt><B>TVA :</B> {LEGAL.tva}</Dt>
          </UL>
          <P>Directrice de la publication : {LEGAL.editeurNom}.</P>
        </>
      ),
    },
    {
      id: 'hebergement',
      title: 'Hébergement et prestataires techniques',
      body: (
        <UL>
          <Dt><B>Application web :</B> Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, États-Unis.</Dt>
          <Dt>
            <B>Base de données et authentification :</B> Supabase Pte. Ltd., 65 Chulia Street #38-02/03, OCBC Centre, Singapour 049513 ;
            données hébergées dans la région de {LEGAL.supabaseRegion}.
          </Dt>
          <Dt><B>Envoi des e-mails de connexion :</B> Brevo (Sendinblue SAS), 17 rue Salneuve, 75017 Paris, France.</Dt>
          <Dt><B>Nom de domaine :</B> OVH SAS, 2 rue Kellermann, 59100 Roubaix, France.</Dt>
        </UL>
      ),
    },
    {
      id: 'independance',
      title: 'Indépendance du service',
      body: (
        <P>
          {LEGAL.siteName} est un service indépendant. Il n'est ni affilié ni approuvé par les sites d'annonces immobilières (Bien'ici,
          SeLoger, Le Figaro Immobilier, Leboncoin ou autres). Leurs noms ne sont cités que pour décrire les annonces que l'utilisateur
          consulte.
        </P>
      ),
    },
    {
      id: 'donnees',
      title: 'Données utilisées',
      body: (
        <>
          <UL>
            <Dt><B>Diagnostics de performance énergétique :</B> base des DPE de l'ADEME (données ouvertes, Licence Ouverte).</Dt>
            <Dt>
              <B>Caractéristiques des bâtiments :</B> Base de données nationale des bâtiments (BDNB) du CSTB (Licence Ouverte 2.0), citée
              ainsi : « Base de Données Nationale des Bâtiments (BDNB) - Millésime {LEGAL.bdnbMillesime} - CSTB ».
            </Dt>
            <Dt><B>Codes postaux et communes :</B> La Poste, Base officielle des codes postaux (Licence Ouverte 2.0).</Dt>
            <Dt><B>Fonds de carte :</B> © IGN, via la Géoplateforme.</Dt>
          </UL>
          <P>
            Les résultats sont des estimations calculées à partir de données publiques : ils ne constituent ni une preuve ni une
            identification certaine d'un bien.
          </P>
        </>
      ),
    },
    {
      id: 'propriete',
      title: 'Propriété intellectuelle',
      body: (
        <P>
          Le nom, le logo, le code, les textes et la présentation du site sont la propriété de l'éditeur, sauf mention contraire. Toute
          reproduction sans autorisation est interdite. Les données ouvertes restent soumises à leurs licences d'origine.
        </P>
      ),
    },
    {
      id: 'signalement',
      title: 'Signalement',
      body: <P>Pour signaler un contenu ou exercer un droit, écrire à <Contact />.</P>,
    },
  ] satisfies LegalSection[],
};

// ------------------------------------------------------------------------------------- Politique de confidentialité
// Tableau : en colonnes dès `sm`, empilé (une fiche par ligne, libellé devant chaque valeur) sur mobile. Rôles ARIA explicites :
// l'affichage en blocs ne doit pas faire perdre la sémantique de tableau.
const Th = ({ children }: { children: ReactNode }) => <th role="columnheader" className="border-b border-border px-3 py-2 text-left text-sm font-extrabold text-ink">{children}</th>;
const Td = ({ label, children }: { label: string; children: ReactNode }) => (
  <td
    role="cell"
    data-label={label}
    className="block px-3 py-1.5 text-sm leading-relaxed text-ink-secondary before:mb-0.5 before:block before:text-xs before:font-extrabold before:text-ink before:content-[attr(data-label)] sm:table-cell sm:border-b sm:border-border sm:py-3 sm:align-top sm:before:hidden"
  >
    {children}
  </td>
);
const Tr = ({ children }: { children: ReactNode }) => (
  <tr role="row" className="block border-b border-border py-2 sm:table-row sm:py-0">{children}</tr>
);

/** `sansCompte` : la recherche sans compte est ouverte ; sinon rien ne la mentionne. */
export const confidentialite = (sansCompte: boolean) => ({
  title: 'Politique de confidentialité',
  intro: (
    <>
      <P>
        {LEGAL.siteName} collecte le minimum de données nécessaire au fonctionnement du service. L'image d'une capture d'écran importée
        ne quitte jamais ton appareil.{LEGAL.datePublication ? ` Dernière mise à jour : ${LEGAL.datePublication}.` : ''}
      </P>
      <P>
        <B>Responsable du traitement :</B> {LEGAL.editeur} (coordonnées dans les mentions légales).
        Contact pour toute question sur tes données : <Contact />.
      </P>
    </>
  ),
  sections: [
    {
      id: 'donnees-collectees',
      title: 'Données collectées, finalités et bases légales',
      body: (
        <div className="mt-3">
          <table role="table" aria-label="Données collectées, finalités et bases légales" className="block w-full border-collapse sm:table">
            <thead className="hidden sm:table-header-group">
              <tr role="row"><Th>Données</Th><Th>Pourquoi</Th><Th>Base légale</Th></tr>
            </thead>
            <tbody className="block sm:table-row-group">
              <Tr>
                <Td label="Données">Adresse e-mail</Td>
                <Td label="Pourquoi">Créer ton compte et t'envoyer le lien de connexion</Td>
                <Td label="Base légale">Exécution du service demandé</Td>
              </Tr>
              <Tr>
                <Td label="Données">Critères de recherche (consommation, GES, étage, surface, année, date du DPE, arrondissement, niveaux, énergie finale) et résultats</Td>
                <Td label="Pourquoi">Calculer les résultats, afficher ton historique « Mes recherches »{LEGAL.quotaMensuel ? ', compter ton quota mensuel' : ''}</Td>
                <Td label="Base légale">Exécution du service demandé</Td>
              </Tr>
              <Tr>
                <Td label="Données">Adresses gardées ou écartées</Td>
                <Td label="Pourquoi">Conserver tes choix dans une recherche et afficher la liste de tes adresses gardées (« Mes biens »)</Td>
                <Td label="Base légale">Exécution du service demandé</Td>
              </Tr>
              <Tr>
                <Td label="Données">Lien de l'annonce, agence et notes que tu saisis avec une recherche (facultatifs)</Td>
                <Td label="Pourquoi">Les enregistrer avec la recherche : les retrouver quand tu la modifies, et repérer l'agence ou le lien dans « Mes recherches »</Td>
                <Td label="Base légale">Exécution du service demandé</Td>
              </Tr>
              <Tr>
                <Td label="Données">Données techniques (adresse IP, journaux de connexion)</Td>
                <Td label="Pourquoi">Sécurité du service, prévention des abus</Td>
                <Td label="Base légale">Intérêt légitime</Td>
              </Tr>
              {sansCompte && (
                <Tr>
                  <Td label="Données">Recherche sans compte : critères de recherche, empreinte de l'adresse IP, jeton anti-robots (détail plus bas)</Td>
                  <Td label="Pourquoi">Calculer les résultats et limiter le nombre de recherches sans compte</Td>
                  <Td label="Base légale">Exécution du service demandé ; intérêt légitime pour la limite et la protection contre les abus</Td>
                </Tr>
              )}
              {LEGAL.offrePayante && (
                <Tr>
                  <Td label="Données">Données de paiement</Td>
                  <Td label="Pourquoi">Gérer l'abonnement Chasseur ; les numéros de carte sont traités par le prestataire de paiement, jamais conservés ici</Td>
                  <Td label="Base légale">Exécution du contrat, obligations comptables</Td>
                </Tr>
              )}
            </tbody>
          </table>
          {LEGAL.quotaMensuel && (
            <P>
              Pour appliquer la limite de recherches gratuites, une empreinte pseudonymisée de ton adresse e-mail (après
              normalisation) est conservée avec le compteur, pendant environ deux mois.
            </P>
          )}
        </div>
      ),
    },
    {
      id: 'import-capture',
      title: 'Import par capture d\'écran',
      body: (
        <P>
          La lecture d'une capture d'annonce se fait sur ton appareil, dans ton navigateur. L'image n'est ni envoyée, ni stockée. Seuls
          des noms de communes lus sur la capture (du texte, jamais l'image) sont envoyés à notre serveur, pour vérifier à quelle commune
          correspond un code postal lu ; ils ne sont pas enregistrés par l'application. Comme toute requête, elle peut figurer dans les
          journaux techniques de l'hébergeur (voir « Durées de conservation »). Seules les valeurs que tu valides dans le récapitulatif
          (consommation, GES, surface, etc.) sont utilisées pour la recherche.
        </P>
      ),
    },
    ...(sansCompte
      ? [
          {
            id: 'recherche-sans-compte',
            title: 'Recherche sans compte',
            body: (
              <UL>
                <Dt><B>Ce qui est envoyé :</B> les critères de ta recherche et un jeton anti-robots. Le lien de l'annonce, l'agence et tes notes ne sont pas envoyés.</Dt>
                <Dt><B>Ce qui est gardé :</B> l'application n'enregistre ni la recherche ni ses résultats. Ils restent sur ta page et disparaissent si tu la recharges ou la quittes.</Dt>
                <Dt><B>Empreinte de ton adresse IP :</B> pour appliquer la limite par connexion, notre serveur calcule, avec une clé secrète, une empreinte (HMAC) de ton adresse IP (en IPv6, du préfixe de ton réseau). Il la calcule dès que la page de recherche s'affiche, pour lire les compteurs du jour sans rien enregistrer, puis au lancement d'une recherche : l'empreinte est alors enregistrée avec le nombre d'essais et de recherches. L'application n'enregistre pas ton adresse IP. Cette empreinte reste une donnée personnelle pseudonymisée.</Dt>
                <Dt><B>Conservation :</B> les compteurs et leur empreinte sont effacés au bout de 2 jours.</Dt>
                <Dt><B>Si tu crées un compte :</B> les critères sont repris (voir « Cookies et traceurs ») et la recherche relancée est enregistrée dans ton compte.</Dt>
              </UL>
            ),
          },
        ]
      : []),
    {
      id: 'formulaire-contact',
      title: 'Formulaire de contact',
      body: (
        <UL>
          <Dt><B>Données :</B> ton adresse e-mail et le contenu de ton message (le sujet choisi dans la liste). Aucun nom n'est demandé. Aucun message n'est enregistré dans la base de l'application : il part par e-mail.</Dt>
          <Dt><B>Finalité :</B> te répondre.</Dt>
          <Dt><B>Base légale :</B> notre intérêt légitime à répondre aux demandes qui nous sont adressées.</Dt>
          <Dt><B>Destinataires :</B> la boîte <Contact /> et notre prestataire d'envoi d'e-mails, Brevo.</Dt>
          <Dt><B>Conservation :</B> jusqu'à {LEGAL.contactRetentionMonths} mois après la dernière réponse.</Dt>
          <Dt><B>Protection contre les abus :</B> ton adresse IP sert uniquement à limiter le nombre d'envois par heure ; elle est gardée en mémoire du serveur pendant cette heure, jamais enregistrée. Un compteur anonyme (la seule date de chaque envoi) limite le nombre total d'envois par jour.</Dt>
          <Dt><B>Droits :</B> voir « Tes droits » ci-dessous.</Dt>
        </UL>
      ),
    },
    ...(LEGAL.antiRobots
      ? [
          {
            id: 'verification-anti-robots',
            title: sansCompte ? 'Vérification anti-robots' : 'Vérification anti-robots à la connexion',
            body: (
              <UL>
                <Dt><B>Service :</B> Cloudflare Turnstile, prestataire tiers, utilisé sur la page de connexion quand tu demandes un lien ou un code{sansCompte ? ', et à la dernière étape d\'une recherche sans compte' : ''}.</Dt>
                <Dt><B>Finalité :</B> uniquement la protection contre les abus (comptes créés{sansCompte ? ', recherches lancées' : ''} et e-mails envoyés en série par des programmes automatiques).</Dt>
                <Dt><B>Données traitées :</B> ton adresse IP et des signaux techniques de ton navigateur.{sansCompte ? ' Pour une recherche sans compte, notre serveur fait ensuite vérifier le jeton par Cloudflare, sans lui transmettre ton adresse IP.' : ''}</Dt>
                <Dt><B>Base légale :</B> notre intérêt légitime à protéger le service contre les abus.</Dt>
              </UL>
            ),
          },
        ]
      : []),
    {
      id: 'ce-que-nous-ne-faisons-pas',
      title: 'Ce que nous ne faisons pas',
      body: (
        <P>
          Nous ne vendons pas tes données, ne faisons pas de publicité ciblée et ne créons pas de profil commercial. Les adresses
          affichées proviennent de bases publiques ; nous ne cherchons pas à identifier de personnes.
        </P>
      ),
    },
    {
      id: 'destinataires',
      title: 'Destinataires et sous-traitants',
      body: (
        <>
          <UL>
            <Dt>Vercel Inc. (États-Unis) : hébergement de l'application.</Dt>
            <Dt>Supabase (base de données et authentification) : données hébergées dans la région de {LEGAL.supabaseRegion}.</Dt>
            <Dt>Brevo (France) : envoi des e-mails de connexion et des messages du formulaire de contact. Le service de messagerie peut compter les clics sur le lien de connexion.</Dt>
            <Dt>IGN (Géoplateforme, data.geopf.fr) : fond de carte. Il reçoit l'adresse IP de ton navigateur quand la carte se charge.</Dt>
            {LEGAL.antiRobots && <Dt>Cloudflare (Turnstile) : vérification anti-robots de la page de connexion{sansCompte ? ' et de la recherche sans compte' : ''}.</Dt>}
            {LEGAL.offrePayante && <Dt>Stripe : paiement des abonnements.</Dt>}
          </UL>
          <P>
            Pour trouver et situer les adresses, les services suivants reçoivent une partie de ce que tu cherches. Ton adresse e-mail et
            ton identifiant de compte ne leur sont pas transmis. Pour les trois premiers, l'envoi part de notre serveur : ton adresse IP
            ne leur est pas transmise.
          </P>
          <UL>
            <Dt><B>ADEME</B> (base des DPE, data.ademe.fr). Reçoit : les codes postaux ou les codes des communes, la consommation, les émissions de gaz à effet de serre, le type de bien et, selon la recherche, la surface approximative. Quand : à chaque recherche que tu lances.</Dt>
            <Dt><B>CSTB</B> (Base de Données Nationale des Bâtiments, api.bdnb.io). Reçoit : les identifiants des adresses et des bâtiments trouvés. Quand : seulement si tu cliques sur « Affiner avec les données du bâtiment » ou « Voir le bâtiment ».</Dt>
            <Dt><B>Base Adresse Nationale</B> (api-adresse.data.gouv.fr). Reçoit : un code postal. Quand : à l'affichage de résultats dont aucune adresse n'a de position connue, pour centrer la carte.</Dt>
            <Dt><B>Google</B> (Street View, société américaine). Reçoit : la position de l'adresse et l'adresse IP de ton navigateur. Quand : seulement si tu cliques sur « Street View » dans la bulle d'un repère de la carte.</Dt>
            <Dt><B>Pappers Immobilier</B> (immobilier.pappers.fr). Reçoit : la position de l'adresse et l'adresse IP de ton navigateur. Quand : seulement si tu cliques sur « Pappers » dans la bulle d'un repère de la carte.</Dt>
          </UL>
          <P>
            Les transferts hors Union européenne (notamment vers les États-Unis) s'appuient sur les mécanismes prévus par le RGPD : clauses
            contractuelles types ou cadre de protection des données UE–États-Unis.
          </P>
        </>
      ),
    },
    {
      id: 'conservation',
      title: 'Durées de conservation',
      body: (
        <UL>
          <Dt>Compte, recherches et choix : tant que le compte existe, puis effacement dans un délai d'un mois après la demande de suppression.</Dt>
          {LEGAL.suppressionInactivite && <Dt>Compte inactif : suppression après 24 mois sans connexion, après préavis par e-mail.</Dt>}
          <Dt>Journaux techniques : selon la durée proposée par l'hébergeur, au plus 12 mois.</Dt>
          <Dt>Messages du formulaire de contact : jusqu'à {LEGAL.contactRetentionMonths} mois après la dernière réponse.</Dt>
          {sansCompte && <Dt>Recherche sans compte : compteurs et empreinte d'adresse IP effacés au bout de 2 jours.</Dt>}
          {LEGAL.offrePayante && <Dt>Factures : 10 ans (obligation comptable).</Dt>}
        </UL>
      ),
    },
    {
      id: 'cookies',
      title: 'Cookies et traceurs',
      body: (
        <P>
          Le site utilise uniquement des cookies strictement nécessaires : la session de connexion. Ils ne nécessitent pas de
          consentement. Le brouillon de recherche est gardé dans le stockage de ton navigateur le temps de passer d'une page à l'autre,
          et effacé dès qu'il est relu. Les critères sont envoyés à notre serveur quand tu lances la recherche. Si la connexion t'est
          demandée à ce moment-là, ils sont aussi placés dans l'adresse de la page de connexion et dans le lien envoyé par e-mail, pour
          reprendre la recherche ; le lien de l'annonce, l'agence et tes notes n'y figurent pas. Aucun outil
          de mesure d'audience ni aucun cookie publicitaire n'est utilisé. Si un outil de mesure est ajouté plus tard, cette page et un
          bandeau de consentement seront mis à jour.
        </P>
      ),
    },
    {
      id: 'droits',
      title: 'Tes droits',
      body: (
        <P>
          Tu peux demander l'accès, la rectification, l'effacement, la limitation, la portabilité de tes données et t'opposer à certains
          traitements, en écrivant à <Contact />. Réponse sous un mois. La suppression du compte efface tes recherches. Tu peux aussi
          saisir la CNIL (cnil.fr) en cas de difficulté.
        </P>
      ),
    },
    {
      id: 'securite',
      title: 'Sécurité',
      body: (
        <P>
          Connexions chiffrées (HTTPS), accès aux données limité par compte (sécurité au niveau des lignes de la base), authentification
          par lien à usage unique sans mot de passe.
        </P>
      ),
    },
  ] satisfies LegalSection[],
});

// ------------------------------------------------------------------------------------------------------------- CGU
export const cgu = (sansCompte: boolean) => ({
  title: 'Conditions générales d\'utilisation',
  intro: (
    <P>
      {LEGAL.datePublication ? `Dernière mise à jour : ${LEGAL.datePublication}. ` : ''}En créant un compte ou en utilisant le service,
      tu acceptes ces conditions.
    </P>
  ),
  /**
   * Numérotation par le gabarit. La partie « Offres » (offre payante, rétractation) est OMISE tant que l'offre n'est pas lancée :
   * à l'ouverture de l'offre, ajouter ici la section avec le texte validé (formulation de la rétractation à faire valider).
   */
  sections: [
    {
      id: 'service',
      title: 'Le service',
      body: (
        <P>
          {LEGAL.siteName} aide à retrouver, parmi les adresses d'un quartier, celles dont le diagnostic de performance énergétique (DPE) et
          les caractéristiques correspondent à une annonce immobilière. Il rapproche les valeurs que tu saisis (consommation, émissions de
          GES, surface, étage, année, etc.) de bases publiques (ADEME, BDNB) et classe les adresses de la plus à la moins probable.
        </P>
      ),
    },
    ...(sansCompte
      ? [
          {
            id: 'recherche-sans-compte',
            title: 'Recherche sans compte',
            body: (
              <P>
                Tu peux essayer le service sans compte : {VISITEUR_RECHERCHES_PAR_JOUR} recherche par jour (heure de Paris) et par
                connexion à Internet, dans la limite de {VISITEUR_ESSAIS_PAR_JOUR} essais par jour. Une recherche sans résultat ou qui
                échoue pour une raison technique compte comme un essai, pas comme ta recherche du jour. Un foyer, un bureau ou un réseau
                mobile peuvent partager la même connexion. La recherche affiche au plus {VISITEUR_ADRESSES_MAX} adresses, sans les
                enregistrer, sans « Garder » ni « Écarter » et sans affinage avec les données du bâtiment. Une limite commune à tous les
                visiteurs peut la rendre indisponible un instant ou jusqu'au lendemain. Nous pouvons la fermer à tout moment.
              </P>
            ),
          },
        ]
      : []),
    {
      id: 'recherches-gratuites',
      title: 'Recherches gratuites',
      body: (
        <P>
          Chaque compte dispose de 5 recherches gratuites par mois civil (du 1er au dernier jour du mois, heure de Paris). Une recherche
          n'est décomptée que si elle trouve au moins une adresse : une recherche sans résultat ou qui échoue pour une raison technique ne
          l'est pas. Le quota se renouvelle le 1er de chaque mois ; une fois épuisé, tu peux toujours consulter ton historique, tes cartes
          et tes statuts. L'affinage avec les données du bâtiment est limité à 3 par recherche et à 10 par heure. Modifier les critères facultatifs d'une recherche (surface, étage, année de construction, etc.) ne compte pas comme une nouvelle recherche, dans la limite de 10 par recherche et par mois ; changer la zone, la consommation, les émissions ou le type de bien en lance une nouvelle.
        </P>
      ),
    },
    {
      id: 'outil-daide',
      title: 'Un outil d\'aide, pas une certitude',
      body: (
        <P>
          Les résultats sont des estimations. Une adresse classée « Très probable » n'est pas une identification garantie. Les bases
          publiques peuvent être incomplètes ou inexactes, et un DPE peut manquer. Tu es seul responsable de l'usage que tu fais des
          résultats et de leur vérification, par exemple par une visite organisée avec l'agence.
        </P>
      ),
    },
    {
      id: 'usage-autorise',
      title: 'Usage autorisé',
      body: (
        <>
          <P>Le service est destiné à un usage personnel de recherche d'un logement. Il est interdit de l'utiliser pour :</P>
          <UL>
            <Dt>harceler, surveiller ou localiser une personne, ou chercher à savoir où elle habite ;</Dt>
            <Dt>contourner la protection d'un vendeur, d'un bailleur ou d'une agence en vue de pratiques déloyales ;</Dt>
            <Dt>extraire massivement les résultats (automatisation, revente, constitution de bases de données).</Dt>
          </UL>
          <P>Nous pouvons suspendre un compte qui enfreint ces règles.</P>
        </>
      ),
    },
    {
      id: 'compte',
      title: 'Compte',
      body: (
        <P>
          L'inscription se fait par adresse e-mail et lien de connexion. Tu es responsable de l'accès à ta boîte e-mail. Tu peux demander
          la suppression de ton compte et de tes données en écrivant à <Contact /> ; nous y donnons suite dans un délai d'un mois.
        </P>
      ),
    },
    {
      id: 'import-capture',
      title: 'Import d\'une capture d\'écran',
      body: (
        <P>
          La fonction d'import lit une capture que tu fournis, sur ton appareil. Tu confirmes avoir le droit de l'utiliser pour ta
          recherche personnelle. L'image n'est pas conservée et n'est pas envoyée ; seuls des noms de communes lus (du texte) sont
          transmis à notre serveur pour vérification. Tu vérifies chaque valeur lue avant de lancer la recherche.
        </P>
      ),
    },
    {
      id: 'disponibilite',
      title: 'Disponibilité et modifications',
      body: (
        <P>
          Le service est fourni « en l'état », sans garantie de disponibilité continue. Il dépend de sources de données tierces qui peuvent
          changer ou s'interrompre. Nous pouvons faire évoluer le service et ces conditions ; en cas de changement important, tu en es
          informé par e-mail ou sur le site.
        </P>
      ),
    },
    {
      id: 'responsabilite',
      title: 'Responsabilité',
      body: (
        <P>
          Nous ne sommes pas responsables des décisions prises sur la base des résultats, ni des erreurs ou omissions des données
          publiques. Notre responsabilité est limitée aux dommages directs
          {LEGAL.offrePayante ? ' et, pour une offre payante, au montant payé sur les 12 derniers mois,' : ','}{' '}dans la mesure permise par la
          loi. Cela ne limite pas les droits du consommateur.
        </P>
      ),
    },
    {
      id: 'donnees-personnelles',
      title: 'Données personnelles',
      body: <P>Le traitement des données est décrit dans la politique de confidentialité.</P>,
    },
    {
      id: 'droit-applicable',
      title: 'Droit applicable et litiges',
      body: (
        <P>
          Droit français. Pour toute réclamation, écrire d'abord à <Contact />. Le consommateur peut
          {LEGAL.mediateur ? ` recourir gratuitement à un médiateur de la consommation (${LEGAL.mediateur.nom}, ${LEGAL.mediateur.coordonnees}) et` : ''}{' '}
          saisir les tribunaux compétents.
        </P>
      ),
    },
  ] satisfies LegalSection[],
});
