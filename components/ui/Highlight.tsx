/** Mot (ou groupe de mots) surligné dans un titre — un seul par titre (brief design). */
export function Highlight({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="rounded-md bg-highlight px-1.5 py-0.5 [-webkit-box-decoration-break:clone] [box-decoration-break:clone] sm:px-2"
    >
      {children}
    </span>
  );
}
