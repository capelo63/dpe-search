// Aperçu local de la capture : un URL d'objet gardé EN MÉMOIRE uniquement
// (jamais sessionStorage/localStorage : l'image ne doit être stockée nulle
// part). Il survit à une navigation interne (router.push) mais pas à un
// rechargement ni à une redirection de connexion — l'aperçu est alors
// simplement absent du récap, les valeurs lues, elles, sont conservées.
let current: string | null = null;

export function setCapturePreview(blob: Blob): string {
  clearCapturePreview();
  current = URL.createObjectURL(blob);
  return current;
}

export function getCapturePreview(): string | null {
  return current;
}

export function clearCapturePreview(): void {
  if (current) URL.revokeObjectURL(current);
  current = null;
}
