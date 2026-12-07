/**
 * Interrupteur « connexion par code » (NEXT_PUBLIC_AUTH_CODE_ENABLED=true pour l'activer ; désactivé par défaut).
 * Activé : la page /login propose le champ de code à 6 chiffres (verifyOtp) en plus du lien. À n'activer
 * qu'une fois le modèle d'e-mail Supabase mis à jour avec {{ .Token }} (docs/auth-setup.md §4) : sinon
 * l'e-mail ne contient pas de code. Variable NEXT_PUBLIC_* : lue à la compilation, redéployer après changement.
 */
export const AUTH_CODE_ENABLED = process.env.NEXT_PUBLIC_AUTH_CODE_ENABLED === 'true';
