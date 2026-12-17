'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { COPY } from '@/lib/copy';
import { LEGAL } from '@/lib/legal';
import { CONTACT_MESSAGE_MAX, CONTACT_SUBJECTS, countChars, isValidEmail } from '@/lib/contact';

const C = COPY.contactForm;
const FIELD =
  'mt-1 block w-full rounded-lg border border-border bg-card px-4 py-3 text-base text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive';
const LABEL = 'block text-sm font-bold text-ink';
const ERR = 'mt-1 text-sm font-bold text-destructive';

type FailureCode = keyof typeof C.failure;

/**
 * Formulaire de contact. Accessible : chaque champ a son <label>, les erreurs sont reliées aux champs (aria-invalid,
 * aria-describedby) et annoncées (role="alert") ; le focus va au premier champ en erreur, puis au message de
 * confirmation. Le champ piège (« website ») est hors écran, masqué aux lecteurs d'écran et sorti de l'ordre de tabulation.
 * `defaultEmail` : adresse du compte si l'utilisateur est connecté. Rien du message n'est conservé après l'envoi.
 */
export function ContactForm({ defaultEmail = '' }: { defaultEmail?: string }) {
  const shownAt = useRef(Date.now());
  const [email, setEmail] = useState(defaultEmail);
  const [subject, setSubject] = useState<string>(CONTACT_SUBJECTS[0]);
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [errors, setErrors] = useState<{ email?: string; message?: string }>({});
  const [failure, setFailure] = useState<FailureCode | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);

  // Après l'envoi, le focus va au message de confirmation (annoncé par les lecteurs d'écran).
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (sending) return;
    const next: { email?: string; message?: string } = {};
    const mail = email.trim();
    if (!mail) next.email = C.errors.emailEmpty;
    else if (!isValidEmail(mail)) next.email = C.errors.emailInvalid;
    const msg = message.trim();
    if (!msg) next.message = C.errors.messageEmpty;
    else if (countChars(msg) > CONTACT_MESSAGE_MAX) next.message = C.errors.messageTooLong;
    setErrors(next);
    setFailure(null);
    if (next.email) return emailRef.current?.focus();
    if (next.message) return messageRef.current?.focus();

    setSending(true);
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: mail, subject, message: msg, website, shownAt: shownAt.current }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setMessage('');
        setDone(true);
      } else {
        const code = data.error && data.error in C.failure ? (data.error as FailureCode) : 'send_failed';
        setFailure(code);
      }
    } catch {
      setFailure('network');
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <p ref={doneRef} tabIndex={-1} role="status" data-testid="contact-sent" className="mt-8 rounded-lg border border-border bg-card p-5 font-bold text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {C.sent}
      </p>
    );
  }

  const count = countChars(message);
  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 space-y-6" data-testid="contact-form" aria-label="Formulaire de contact">
      <div>
        <label htmlFor="contact-email" className={LABEL}>{C.emailLabel} <span aria-hidden="true">*</span></label>
        <p id="contact-email-hint" className="text-sm text-muted-foreground">{C.emailHint}</p>
        <input
          ref={emailRef}
          id="contact-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          aria-required="true"
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? 'contact-email-hint contact-email-error' : 'contact-email-hint'}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={FIELD}
        />
        {errors.email && <p id="contact-email-error" role="alert" className={ERR}>{errors.email}</p>}
      </div>

      <div>
        <label htmlFor="contact-subject" className={LABEL}>{C.subjectLabel}</label>
        <select id="contact-subject" name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} className={FIELD}>
          {CONTACT_SUBJECTS.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="contact-message" className={LABEL}>{C.messageLabel} <span aria-hidden="true">*</span></label>
        <textarea
          ref={messageRef}
          id="contact-message"
          name="message"
          rows={8}
          required
          aria-required="true"
          maxLength={CONTACT_MESSAGE_MAX}
          aria-invalid={errors.message ? true : undefined}
          aria-describedby={errors.message ? 'contact-message-counter contact-message-error' : 'contact-message-counter'}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className={FIELD}
        />
        <p id="contact-message-counter" data-testid="contact-counter" className="mt-1 text-sm text-muted-foreground">
          {C.counter(count, CONTACT_MESSAGE_MAX)}
        </p>
        {errors.message && <p id="contact-message-error" role="alert" className={ERR}>{errors.message}</p>}
      </div>

      {/* Champ piège : invisible, hors écran, ni lu ni atteint au clavier. Un robot qui le remplit est ignoré. */}
      <div aria-hidden="true" data-honeypot style={{ position: 'absolute', left: '-10000px', top: 'auto', width: 1, height: 1, overflow: 'hidden' }}>
        <label htmlFor="contact-website">Ne pas remplir</label>
        <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>

      {failure && (
        <p role="alert" data-testid="contact-failure" data-code={failure} className="rounded-lg border border-destructive/40 bg-card p-4 text-sm font-bold text-ink">
          {C.failure[failure]}
          {failure !== 'too_fast' && (
            <>
              {' '}
              <a href={`mailto:${LEGAL.contact}`} className="text-primary underline break-words">{LEGAL.contact}</a>.
            </>
          )}
        </p>
      )}

      <Button type="submit" disabled={sending} aria-busy={sending}>
        {sending ? C.sending : C.submit}
      </Button>
    </form>
  );
}
