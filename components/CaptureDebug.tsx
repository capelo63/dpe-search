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

  async function copy(which: 1 | 2 = 1) {
    if (!res) return;
    const o = which === 2 && res.ocr2 ? res.ocr2 : res.ocr;
    const raw = { width: o.width, height: o.height, words: o.words };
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
            Passe utilisée : {res.pass} · {res.ocr.words.length} mots · {res.ocr.width}×{res.ocr.height}px
          </p>
          <p className="text-muted-foreground" data-testid="ocr-timings">
            Durée : {res.timings.totalMs} ms (préparation {res.timings.prepareMs} · passe 1 {res.timings.pass1Ms}
            {res.timings.pass2Ms != null ? ` · passe 2 ${res.timings.pass2Ms}` : ' · passe 2 non nécessaire'}
            {res.timings.rescueMs != null ? ` · secours ${res.timings.rescueMs}` : ''})
          </p>
          {res.rereads.length > 0 && (
            <div className="text-xs text-muted-foreground" data-testid="ocr-rereads">
              <p className="font-bold">Relectures numériques (prétraitements et vote)</p>
              <ul className="list-disc pl-5">
                {res.rereads.map((r, i) => (
                  <li key={i} className="break-words">
                    « {r.text} » → « {r.reread} » (conf relue {r.conf}, OCR {r.origConf}
                    {r.kept ? ', ignorée' : ''}
                    {r.votes && r.votes.length > 1 ? (r.unanimous ? ', passes unanimes' : ', passes en désaccord → à vérifier') : ''})
                    {r.votes && r.votes.length > 1 && <> : {r.votes.map((v) => `${v.variant} = « ${v.digits} » (${v.conf})`).join(' · ')}</>}
                  </li>
                ))}
              </ul>
            </div>
          )}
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
                  <td>
                    {d.why}
                    {d.candidates && (
                      <div className="mt-2" data-testid={`ocr-candidates-${d.field}`}>
                        <p className="text-xs font-bold">Lectures candidates — règle : {d.rule}</p>
                        <table className="w-full text-xs">
                          <thead>
                            <tr>
                              <th>Valeur</th>
                              <th>Source</th>
                              <th>Panneau</th>
                              <th>Hauteur</th>
                              <th>Conf.</th>
                              <th>Ancre</th>
                              <th>Décision</th>
                            </tr>
                          </thead>
                          <tbody>
                            {d.candidates.map((c, i) => (
                              <tr key={i} className="border-t border-border">
                                <td className="pr-2 font-bold">{c.value}</td>
                                <td className="pr-2">{c.source}</td>
                                <td className="pr-2">{c.panel}</td>
                                <td className="pr-2">{c.h ? `${Math.round(c.h)} px` : '—'}</td>
                                <td className="pr-2">{c.conf}</td>
                                <td className="pr-2">{c.anchor}</td>
                                <td>{c.retained ? 'retenue' : 'écartée'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 break-words text-xs text-muted-foreground">
            Mots : {res.ocr.words.map((w) => w.text).join(' ')}
          </p>
          <button type="button" className="mt-3 rounded-full border-2 border-border px-4 py-2 font-bold" onClick={() => copy(1)}>
            Copier le résultat brut (JSON)
          </button>
          {res.ocr2 && (
            <button type="button" className="ml-3 mt-3 rounded-full border-2 border-border px-4 py-2 font-bold" onClick={() => copy(2)}>
              Copier le résultat brut de la passe 2 (JSON)
            </button>
          )}
          {copied && <span className="ml-3 text-muted-foreground">Copié</span>}
        </>
      )}
    </section>
  );
}
