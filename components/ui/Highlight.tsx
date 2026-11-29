/**
 * Mot (ou groupe de mots) surligné dans un titre — un seul par titre (brief
 * design). Rendu "marqueur" : un dégradé couvrant seulement le bas de la
 * ligne (pas un fond plein avec padding vertical, qui empiétait sur la
 * ligne au-dessus dès que le titre wrappait sur plusieurs lignes) —
 * box-decoration-break: clone pour que chaque ligne garde son propre trait
 * si le span wrappe. Le parent doit garder une line-height >= 1.15 (déjà le
 * cas : tous les titres qui l'utilisent sont en `leading-snug`, 1.375) pour
 * laisser de la place au trait sans chevaucher la ligne suivante.
 */
export function Highlight({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="px-1 [-webkit-box-decoration-break:clone] [box-decoration-break:clone]"
      style={{ backgroundImage: 'linear-gradient(transparent 58%, #FFE066 58%)' }}
    >
      {children}
    </span>
  );
}
