import { useEffect, useState } from 'react';
import { ApiError, call, lock, type Box, type Me } from './api.ts';
import { useWords } from './i18n.ts';
import { ProviderNote } from './Landing.tsx';
import { guess, type Provider } from './providers.ts';
import { Dialog, ErrorLine, Field, Icon, mailboxError, useAction } from './ui.tsx';

function checkHost(h: string): string {
  const host = h.trim().toLowerCase();
  if (!/^[^\s/:@]+(\.[^\s/:@]+)+$/.test(host)) throw new ApiError(0, 'invalid_server');
  return host;
}

/** What is needed to log in. Server and username are guessed from the address until the user types their own. */
export function useLogin(start: string, chosen: Provider | null = null) {
  const [address, setAddress] = useState(start);
  const [password, setPassword] = useState('');
  const [typedHost, setHost] = useState<string>(); const [typedUser, setUsername] = useState<string>();
  const g = guess(address);
  // A company address can live at Fastmail or Zoho, so the choice counts unless the address says otherwise.
  const provider = g?.provider ?? chosen;
  const host = typedHost ?? (g?.provider ? g.host : chosen?.imap ?? g?.host ?? ''); const username = typedUser ?? address.trim();
  return { address, setAddress, password, setPassword, host, setHost, username, setUsername, provider, label: g?.label ?? '',
    lock: (me: Me) => lock(me, { host: checkHost(host), username, password }), check: () => void checkHost(host) };
}
export type Login = ReturnType<typeof useLogin>;

export function LoginFields({ login: l, showServer }: { login: Login; showServer?: boolean }) {
  const { t } = useWords(); const p = l.provider;
  if (p?.signIn === 'unsupported') return <>{l.address && <Field label={t('address')}><input type="email" autoComplete="off" value={l.address} onChange={(e) => l.setAddress(e.target.value)} /></Field>}<div className="notice"><ProviderNote provider={p} /></div></>;
  const server = (
    <div className="pair">
      <Field label={t('server')} hint={t('serverHint')}><input required spellCheck={false} autoCapitalize="none" autoComplete="off" value={l.host} onChange={(e) => l.setHost(e.target.value)} /></Field>
      <Field label={t('username')} hint={t('usernameHint')}><input required maxLength={320} spellCheck={false} autoCapitalize="none" autoComplete="off" value={l.username} onChange={(e) => l.setUsername(e.target.value)} /></Field>
    </div>
  );
  return (
    <>
      {p?.note && <div className="notice"><ProviderNote provider={p} /></div>}
      <Field label={t('address')}><input type="email" required autoFocus={!l.address} autoComplete="off" value={l.address} onChange={(e) => l.setAddress(e.target.value)} /></Field>
      <Field label={t(p?.signIn === 'app-password' ? 'appPassword' : p?.signIn === 'auth-code' ? 'authCode' : 'password')}><input type="password" required maxLength={512} autoFocus={!!l.address} autoComplete="off" value={l.password} onChange={(e) => l.setPassword(e.target.value)} /></Field>
      {!p || showServer ? server : <details className="server"><summary>{t('serverSettings')}<Icon name="chevron" /></summary>{server}</details>}
      <p className="small secure"><Icon name="lock" />{t('passwordNote')}</p>
    </>
  );
}

/** Saves a new password. Returns the time of the last check, because a success from before this proves nothing. */
async function savePassword(me: Me, id: string, login: Login): Promise<string | null> {
  await call('PUT', `/api/mailboxes/${id}/password`, { sealed: await login.lock(me) });
  login.setPassword('');
  return (await call<Me>('GET', '/api/me')).mailboxes.find((b) => b.id === id)?.checkedAt ?? null;
}

/** Waits for the worker's first login with what was just saved. `before` comes from savePassword; null for a new mailbox. */
export function LoginResult({ me, id, before, login, refresh, onClose }: { me: Me; id: string; before: string | null; login: Login; refresh: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const [since, setSince] = useState(before); const [slow, setSlow] = useState(false); const [tries, setTries] = useState(0);
  const box = me.mailboxes.find((b) => b.id === id);
  const good = !!box?.checkedAt && box.checkedAt !== since && !box.error;
  const held = me.gmail !== 'connected'; // nobody logs in until Gmail is back
  const bad = !!box && (box.state === 'needs_password' || !!box.error);
  useEffect(() => {
    if (good || bad || held) return;
    const poll = setInterval(() => void refresh(), 1500); const late = setTimeout(() => setSlow(true), 20_000);
    return () => { clearInterval(poll); clearTimeout(late); };
  }, [good, bad, held, refresh, tries]);
  if (!box) return null;
  const again = () => run(async () => {
    const last = await savePassword(me, id, login);
    await refresh(); setSince(last); setSlow(false); setTries(tries + 1);
  });
  if (bad) return (
    <form onSubmit={(e) => { e.preventDefault(); void again(); }}>
      <div className="notice bad" role="alert"><Icon name="warn" /><div><h3>{t('resBad')}</h3><p>{mailboxError(box.error ?? 'login_refused', t)}</p></div></div>
      <LoginFields login={login} showServer />
      <ErrorLine text={error} />
      <footer><button type="button" className="quiet" onClick={onClose}>{t('later')}</button><button className="primary" disabled={busy}>{t(busy ? 'working' : 'resRetry')}</button></footer>
    </form>
  );
  if (held) return <><div className="notice" role="alert"><Icon name="warn" /><div><h3>{t('overGmail')}</h3><p>{t('offText', { email: me.email })}</p></div></div><footer><button type="button" className="primary" autoFocus onClick={onClose}>{t('close')}</button></footer></>;
  return (
    <div className="result" data-good={good || undefined}>
      <span className="mark">{good && <Icon name="check" />}</span>
      <div role="status"><h3>{t(good ? 'resGood' : 'resWait', { name: box.name })}</h3>
        <p>{good ? box.label ? t('resGoodLabel', { email: me.email, label: box.label }) : t('resGoodText', { email: me.email }) : t(slow ? 'resSlow' : 'resWaitText')}</p></div>
      <button type="button" className={good ? 'primary' : 'quiet'} autoFocus={good} onClick={onClose}>{t(good ? 'done' : 'close')}</button>
    </div>
  );
}

export function PasswordForm({ me, box, refresh, onClose }: { me: Me; box: Box; refresh: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const login = useLogin(box.name.includes('@') ? box.name : '');
  const [before, setBefore] = useState<string | null>(); // set once it is saved
  const save = () => run(async () => {
    const last = await savePassword(me, box.id, login);
    await refresh(); setBefore(last);
  });
  return (
    <Dialog title={t('changePassword')} onClose={onClose}>
      {before !== undefined ? <LoginResult me={me} id={box.id} before={before} login={login} refresh={refresh} onClose={onClose} />
        : <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <LoginFields login={login} /><ErrorLine text={error} />
          <footer><button type="button" className="quiet" onClick={onClose}>{t('cancel')}</button><button className="primary" disabled={busy || login.provider?.signIn === 'unsupported'}>{t(busy ? 'working' : 'submitPassword')}</button></footer>
        </form>}
    </Dialog>
  );
}

export function EditForm({ box, onClose, onDone }: { box: Box; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const [name, setName] = useState(box.name); const [label, setLabel] = useState(box.label ?? '');
  return (
    <Dialog title={t('edit')} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await call('PATCH', `/api/mailboxes/${box.id}`, { name, label: label.trim() || null }); await onDone(); onClose(); }); }}>
        <Field label={t('name')}><input required maxLength={320} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('label')} hint={t('labelHint')}><input maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <ErrorLine text={error} />
        <footer><button type="button" className="quiet" onClick={onClose}>{t('cancel')}</button><button className="primary" disabled={busy}>{t('save')}</button></footer>
      </form>
    </Dialog>
  );
}
