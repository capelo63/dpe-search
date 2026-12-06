'use client';

// Mode diagnostic (?ocr-debug=1) : montre ce que l'OCR a vu et ce que le
// parseur a décidé. Rien n'est envoyé : l'image reste dans cet onglet, et le
// JSON copié ne contient que des mots + coordonnées (pas l'image).
import { useEffect, useState } from 'react';
import type { DetailedRead } from '@/lib/capture/ocr-reader';

export function CaptureDebug({ file }: { file: Blob }) {
  const [url, setUrl] = useState<string | null>(null);
  const [res, setRes] = useState<DetailedRead | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    let alive = true;
    import('@/lib/capture/ocr-reader')
      .then(({ OcrReader }) => new OcrReader().readDetailed(file))
      .then((r) => alive && setRes(r))
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
      URL.revokeObjectURL(u);
    };
  }, [file]);

  async function copy() {
    if (!res) return;
    const raw = { width: res.ocr.width, height: res.ocr.height, words: res.ocr.words };
    await navigator.clipboard.writeText(JSON.stringify(raw));
    setCopied(true);
  }

  return (
    <section className="mt-6 rounded-card border border-border bg-card p-4 text-sm" data-testid="ocr-debug">
      <h2 className="font-extrabold text-ink">Diagnostic OCR</h2>
      {err && <p className="mt-2 text-destructive">Erreur : {err}</p>}
      {!res && !err && <p className="mt-2 text-muted-foreground">Lecture en cours…</p>}
      {res && url && (
        <>
          <div className="relative mt-3 inline-block max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="Capture analysée (locale)" className="block max-w-full" />
            {res.ocr.words.map((w, i) => (
              <div
                key={i}
                title={`${w.text} (${w.conf})`}
                className="absolute border border-red-500"
                style={{
                  left: `${(w.x0 / res.ocr.width) * 100}%`,
                  top: `${(w.y0 / res.ocr.height) * 100}%`,
                  width: `${((w.x1 - w.x0) / res.ocr.width) * 100}%`,
                  height: `${((w.y1 - w.y0) / res.ocr.height) * 100}%`,
                }}
              />
            ))}
          </div>
          <p className="mt-3 text-muted-foreground">
            Passe {res.pass} · {res.ocr.words.length} mots · {res.ocr.width}×{res.ocr.height}px
          </p>
          <table className="mt-2 w-full text-left">
            <thead>
              <tr>
                <th>Champ</th>
                <th>Valeur</th>
                <th>Fiabilité</th>
                <th>Décision</th>
              </tr>
            </thead>
            <tbody>
              {res.decisions.map((d) => (
                <tr key={d.field} className="border-t border-border align-top">
                  <td className="pr-2 font-bold">{d.field}</td>
                  <td className="pr-2">{d.value ?? 'null'}</td>
                  <td className="pr-2">{d.reliability}</td>
                  <td>{d.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 break-words text-xs text-muted-foreground">
            Mots : {res.ocr.words.map((w) => w.text).join(' ')}
          </p>
          <button type="button" className="mt-3 rounded-full border-2 border-border px-4 py-2 font-bold" onClick={copy}>
            Copier le résultat brut (JSON)
          </button>
          {copied && <span className="ml-3 text-muted-foreground">Copié</span>}
        </>
      )}
    </section>
  );
}
