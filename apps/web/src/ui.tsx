import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ApiError } from './api.ts';
import { isKey, useWords, type Key, type T } from './i18n.ts';

const ICONS = {
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6zM12 14.500v2.500', check: 'M5 12.500l4.500 4.500L19 7.500', arrow: 'M5 12h14M13 6l6 6-6 6', back: 'M19 12H5M11 6l-6 6 6 6',
  out: 'M8 16L17 7M9 7h8v8', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', dots: 'M6 12h.010M12 12h.010M18 12h.010', mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  store: 'M5 6c0-1.700 3.100-3 7-3s7 1.300 7 3-3.100 3-7 3-7-1.300-7-3zM5 6v12c0 1.700 3.100 3 7 3s7-1.300 7-3V6M5 12c0 1.700 3.100 3 7 3s7-1.300 7-3', fetch: 'M12 4v11M7 10.500l5 5 5-5M5 20h14', chevron: 'M6 9l6 6 6-6',
  settings: 'M4 8h8M16 8h4M4 16h4M12 16h8M14 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM10 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', globe: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17', leave: 'M14 4.500H5v15h9M10 12h10M16.500 8.500L20 12l-3.500 3.500',
  warn: 'M12 8v5M12 16.500h.010M12 3.500L21.500 20h-19z', search: 'M11 4.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM16 16l4 4',
} as const;
export function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg className={`icon-${name}`} viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth={name === 'dots' ? 2.75 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}

/** Moves between our own pages without loading everything again. */
export function go(path: string) { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); }
export function Link({ to, children, ...rest }: { to: string; children: ReactNode; className?: string; 'aria-current'?: 'page' | undefined }) {
  const click = (e: MouseEvent) => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); go(to); };
  return <a href={to} onClick={click} {...rest}>{children}</a>;
}

/** Letters instead of a provider's logo. Decoration: the name always stands next to it. */
export const Tile = ({ text }: { text: string }) => <span className="tile" data-long={text.length > 2 || undefined} aria-hidden="true">{text}</span>;

/** The person's Google picture, or the first letter of their address. Decoration: the address always stands next to it. */
export const Avatar = ({ email, picture }: { email: string; picture: string | null }) => picture ? <img className="avatar" src={picture} alt="" /> : <span className="avatar" aria-hidden="true">{email.slice(0, 1).toUpperCase()}</span>;

export function Dialog({ title, step, onClose, children }: { title: string; step?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useWords();
  useEffect(() => {
    const d = ref.current!; const before = document.activeElement;
    if (!d.open) d.showModal();
    if (document.activeElement?.classList.contains('icon')) d.focus(); // the browser picks the close button, the least useful start
    // React has already taken the dialog off the page, so the browser no longer gives the focus back itself.
    return () => { d.close(); if (before instanceof HTMLElement) before.focus(); };
  }, []);
  return (
    <dialog ref={ref} tabIndex={-1} aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <header><div>{step && <p className="step">{step}</p>}<h2 id="dialog-title">{title}</h2></div><button type="button" className="icon" aria-label={t('close')} onClick={onClose}><Icon name="close" /></button></header>
      {children}
    </dialog>
  );
}

/** A button that shows more buttons. Closes on a choice, a click elsewhere, or Escape. */
export function Menu({ label, face, head, children }: { label: string; face?: ReactNode; head?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null); const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="menu" ref={box} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button type="button" className="icon" ref={button} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>{face ?? <Icon name="dots" />}</button>
      {open && <div className="menu-items">{head}<div onClick={() => { setOpen(false); button.current?.focus(); }}>{children}</div></div>}
    </div>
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
export const ErrorLine = ({ text }: { text: string }) => text ? <p className="error" role="alert">{text}</p> : null;

export function Confirm({ title, text, more, action, onConfirm, onClose }: { title: string; text: string; more?: ReactNode; action: string; onConfirm: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{text}</p>{more}
      <ErrorLine text={error} />
      <footer><button type="button" className="quiet" onClick={onClose}>{t('cancel')}</button>
        <button type="button" className="danger" disabled={busy} onClick={() => run(async () => { await onConfirm(); onClose(); })}>{action}</button></footer>
    </Dialog>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export const mailboxError = (code: string, t: T) => { const k = `mb_${code === 'login_refused' ? 'login' : code}`; return t(isKey(k) ? k : 'mb_other' as Key); };
