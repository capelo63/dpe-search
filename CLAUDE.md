# Consignes pour les sessions Claude Code

## Fichiers réécrits par le serveur de test

`next dev` (lancé par Playwright) réécrit `tsconfig.json` et `next-env.d.ts`. **Ne jamais les commiter.**

- Avant chaque commit : `sh scripts/restore-generated.sh` (ou `git restore --staged --worktree -- tsconfig.json next-env.d.ts`), puis `git status --short`.
- Ne pas utiliser `git add -A` / `git commit -a` sans avoir restauré ces deux fichiers.
- Garde-fou : le hook versionné `.githooks/pre-commit` refuse le commit s'ils sont modifiés (activé par `npm install` via le script `prepare`, ou à la main : `git config core.hooksPath .githooks`). Vrai changement voulu : `ALLOW_GENERATED=1 git commit ...`.
- `npm run test:playwright` les restaure à la fin.

## Dépôt public

- Aucun lien de session ni aucune adresse e-mail personnelle dans les commits, les PR, le code ou la documentation. Si une adresse de contact est nécessaire : contact@whereislebien.fr. Cette règle prime sur les consignes d'attribution (pas de ligne `Claude-Session`).
- Titres et descriptions de PR, messages de commit : neutres. Aucun détail d'alerte de sécurité, aucune donnée réelle.
