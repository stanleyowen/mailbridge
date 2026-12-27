import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from './api.ts';
import { isKey, useWords, type Key, type T } from './i18n.ts';

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useWords();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header><h2 id="dialog-title">{title}</h2><button type="button" className="icon" aria-label={t('close')} onClick={onClose}>×</button></header>
      {children}
    </dialog>
  );
}

/** Runs one action at a time and keeps its error, in words, next to the button. */
export function useAction() {
  const { t } = useWords();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(errorText(e, t)); } finally { setBusy(false); }
  };
  return { busy, error, run };
}
export function errorText(e: unknown, t: T): string {
  const code = e instanceof ApiError ? e.message : 'unknown';
  const key: string = code === 'too_many' ? 'err_too_many' : code === 'too_many_tries' ? 'problem_too_many_tries' : code === 'signed_out' ? 'problem_signed_out' : `err_${code}`;
  return t(isKey(key) ? key : 'err_unknown');
}

export function Confirm({ title, text, action, onConfirm, onClose }: { title: string; text: string; action: string; onConfirm: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{text}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <footer><button type="button" className="quiet" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="danger" disabled={busy} onClick={() => run(async () => { await onConfirm(); onClose(); })}>{action}</button></footer>
    </Dialog>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export const mailboxError = (code: string, t: T) => { const k = `mb_${code === 'login_refused' ? 'login' : code}`; return t(isKey(k) ? k : 'mb_other' as Key); };
