// Aide « Comment faire ? » : 3 étapes + schéma dessiné ici (aucun logo ni
// interface de site réel : des rectangles génériques).
import { COPY } from '@/lib/copy';

export function CaptureHelp() {
  return (
    <div className="mt-3 rounded-card border border-border bg-secondary/40 p-4 text-sm text-ink-secondary" data-testid="capture-help">
      <svg viewBox="0 0 360 96" role="img" aria-label="Schéma : annonce avec étiquettes énergie, capture d'écran, dépôt de l'image" className="mx-auto h-auto w-full max-w-sm">
        {/* 1 — une page d'annonce avec deux étiquettes chiffrées */}
        <rect x="6" y="8" width="96" height="72" rx="6" fill="#fff" stroke="#9aa3ad" />
        <rect x="14" y="16" width="40" height="6" rx="3" fill="#d5dae0" />
        <rect x="14" y="30" width="38" height="22" rx="3" fill="#fde68a" stroke="#9aa3ad" />
        <text x="33" y="46" fontSize="13" fontWeight="700" textAnchor="middle" fill="#1f2933">172</text>
        <rect x="56" y="30" width="38" height="22" rx="3" fill="#bfdbfe" stroke="#9aa3ad" />
        <text x="75" y="46" fontSize="13" fontWeight="700" textAnchor="middle" fill="#1f2933">26</text>
        <rect x="14" y="58" width="60" height="5" rx="2.5" fill="#d5dae0" />
        <text x="54" y="92" fontSize="10" textAnchor="middle" fill="#52606d">1</text>
        {/* flèche */}
        <path d="M108 44h22m-6-6 6 6-6 6" stroke="#52606d" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {/* 2 — cadre de capture en pointillés */}
        <rect x="136" y="8" width="96" height="72" rx="6" fill="none" stroke="#1f2933" strokeWidth="2" strokeDasharray="6 4" />
        <rect x="146" y="30" width="38" height="22" rx="3" fill="#fde68a" stroke="#9aa3ad" />
        <rect x="188" y="30" width="34" height="22" rx="3" fill="#bfdbfe" stroke="#9aa3ad" />
        <text x="184" y="92" fontSize="10" textAnchor="middle" fill="#52606d">2</text>
        <path d="M238 44h22m-6-6 6 6-6 6" stroke="#52606d" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {/* 3 — zone de dépôt */}
        <rect x="266" y="8" width="88" height="72" rx="10" fill="#fff" stroke="#9aa3ad" strokeWidth="2" strokeDasharray="4 4" />
        <path d="M310 26v28m-9-9 9 9 9-9" stroke="#1f2933" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="294" y="60" width="32" height="6" rx="3" fill="#d5dae0" />
        <text x="310" y="92" fontSize="10" textAnchor="middle" fill="#52606d">3</text>
      </svg>
      <p className="mt-4">{COPY.capture.help}</p>
      <p className="mt-3 font-medium text-ink">{COPY.capture.helpPortalsTitle}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5" data-testid="capture-help-portals">
        {COPY.capture.helpPortals.map((p) => (
          <li key={p.site}>
            <strong>{p.site}</strong> : {p.steps}
          </li>
        ))}
      </ul>
    </div>
  );
}
