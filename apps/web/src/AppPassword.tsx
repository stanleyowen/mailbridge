import { useEffect, useState } from 'react';
import { call, lockApp, type Me } from './api.ts';
import { useWords } from './i18n.ts';
import { Dialog, ErrorLine, Field, Icon, useAction } from './ui.tsx';

export const GOOGLE_APP_PASSWORDS = 'https://myaccount.google.com/apppasswords';
const Out = ({ to, text }: { to: string; text: string }) => <a href={to} target="_blank" rel="noreferrer">{text}</a>;
/** We can delete our copy, but only the person can end it at Google. */
export function RemoveAtGoogle({ me }: { me: Me }) {
  const { t } = useWords();
  return me.appPassword ? <p>{t('apRemove')} <Out to={GOOGLE_APP_PASSWORDS} text={t('apLink')} /></p> : null;
}

/** The second way into Gmail: what it means, how to get one, and whether it works. */
export function AppPassword({ me, refresh, onClose }: { me: Me; refresh: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const [password, setPassword] = useState(''); const [sure, setSure] = useState(false);
  const [saved, setSaved] = useState(false); const [slow, setSlow] = useState(false);
  const tried = saved && !!me.appPassword?.checkedAt; const bad = tried && !!me.appPassword?.error; const good = tried && !bad;
  useEffect(() => {
    if (!saved || tried) return;
    const poll = setInterval(() => void refresh(), 1500); const late = setTimeout(() => setSlow(true), 20_000);
    return () => { clearInterval(poll); clearTimeout(late); };
  }, [saved, tried, refresh]);
  const save = () => run(async () => {
    await call('PUT', '/api/gmail/app-password', { sealed: await lockApp(me, password) });
    setPassword(''); setSlow(false); await refresh(); setSaved(true);
  });
  if (saved && !bad) return (
    <Dialog title={t('apTitle')} onClose={onClose}>
      <div className="result" data-good={good || undefined}>
        <span className="mark">{good && <Icon name="check" />}</span>
        <div role="status"><h3>{t(good ? 'apGood' : 'apWait')}</h3><p>{good ? t('apGoodText', { email: me.email }) : t(slow ? 'apSlow' : 'resWaitText')}</p></div>
        <button type="button" className={good ? 'primary' : 'quiet'} onClick={onClose}>{t(good ? 'done' : 'close')}</button>
      </div>
    </Dialog>
  );
  return (
    <Dialog title={t('apTitle')} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {/* The long warning was read and ticked before the first try. */}
        {bad ? <div className="notice bad" role="alert"><Icon name="warn" /><div><h3>{t('resBad')}</h3><p>{t('mb_gmail_password_refused')}</p></div></div>
          : <div className="notice"><Icon name="warn" /><div><h3>{t('apWarnTitle')}</h3><p>{t('apWarn')}</p></div></div>}
        <ol className="todo">
          <li>{t('apStep1')} <Out to="https://myaccount.google.com/signinoptions/two-step-verification" text={t('apStep1Link')} /></li>
          <li>{t('apStep2', { email: me.email })} <Out to={GOOGLE_APP_PASSWORDS} text={t('apLink')} /></li>
          <li>{t('apStep3')}</li>
        </ol>
        <Field label={t('appPassword')} hint={t('apHint')}><input type="password" required autoComplete="off" spellCheck={false} maxLength={40} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <label className="choice"><input type="checkbox" required checked={sure} onChange={(e) => setSure(e.target.checked)} /><span>{t('apSure')}</span></label>
        <p className="small secure"><Icon name="lock" />{t('apLock')}</p>
        <ErrorLine text={error} />
        <footer><button type="button" className="quiet" onClick={onClose}>{t('cancel')}</button><button className="primary" disabled={busy}>{t(busy ? 'working' : 'apSubmit')}</button></footer>
      </form>
    </Dialog>
  );
}
