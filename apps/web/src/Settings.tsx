import { useState, type ReactNode } from 'react';
import { appPasswords, call, type Me } from './api.ts';
import { AppPassword, RemoveAtGoogle } from './AppPassword.tsx';
import { connectGmail } from './Dashboard.tsx';
import { useWords } from './i18n.ts';
import { Avatar, Confirm, ErrorLine, Icon, Link, useAction } from './ui.tsx';

const Row = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => <section className="row"><div><h2>{title}</h2><p>{text}</p></div><div className="actions">{children}</div></section>;

// What the Gmail connection looks like in each state, and the one thing to do about it.
const GMAIL = {
  connected: { tone: 'good', text: 'accGmailGood', action: 'renew' }, revoked: { tone: 'bad', text: 'revokedTitle', action: 'reconnect' },
  waitlist: { tone: 'wait', text: 'waitTitle', action: 'waitRetry' }, none: { tone: 'off', text: 'accGmailNone', action: 'setGmail' },
} as const;

export function Settings({ me, picture, refresh, onLeave }: { me: Me; picture: string | null; refresh: () => Promise<unknown>; onLeave: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const [open, setOpen] = useState<'app' | 'disconnect' | 'delete' | null>(null);
  const close = () => setOpen(null);
  const signOutAll = () => run(async () => { await call('POST', '/api/logout', { everywhere: true }); onLeave(); });
  const download = () => run(async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await call('GET', '/api/export'), null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'mailbridge-export.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  const gmail = GMAIL[me.gmail]; const byApp = !!me.appPassword && (me.gmail === 'connected' || me.gmail === 'revoked');
  return (
    <main id="main" tabIndex={-1} className="dash settings">
      <div className="overview"><Link className="back" to="/"><Icon name="back" />{t('mailboxes')}</Link><h1>{t('settings')}</h1></div>
      <ErrorLine text={error} />
      {/* One card for both: people always sign in with the address their mail goes to. */}
      <div className="rows"><section className="row">
        <div className="who"><Avatar email={me.email} picture={picture} /><div><h2>{me.email}</h2><p className={`status ${gmail.tone}`}><i aria-hidden="true" />{t(!byApp ? gmail.text : me.gmail === 'connected' ? 'accGmailApp' : 'apAgainTitle')}</p></div></div>
        <div className="actions">
          <button className={me.gmail === 'connected' ? undefined : 'primary'} disabled={busy} onClick={() => (byApp ? setOpen('app') : run(() => connectGmail(refresh)))}>{t(byApp ? 'apNew' : gmail.action)}</button>
          {!byApp && me.gmail !== 'connected' && appPasswords(me) && <button onClick={() => setOpen('app')}>{t('apInstead')}</button>}
          {(me.gmail === 'connected' || me.gmail === 'revoked') && <button onClick={() => setOpen('disconnect')}>{t('disconnect')}</button>}
        </div>
      </section></div>
      <div className="rows">
        <Row title={t('accSession')} text={t('accSessionText')}><button disabled={busy} onClick={signOutAll}>{t('signOutAll')}</button></Row>
        <Row title={t('accData')} text={t('accDataText')}><button disabled={busy} onClick={download}>{t('exportData')}</button></Row>
      </div>
      <div className="rows"><Row title={t('accDelete')} text={t('accDeleteText')}><button className="danger-text" onClick={() => setOpen('delete')}>{t('deleteAccount')}</button></Row></div>
      {open === 'app' && <AppPassword me={me} refresh={refresh} onClose={close} />}
      {open === 'disconnect' && <Confirm title={t('disconnectTitle')} text={t('disconnectText')} more={<RemoveAtGoogle me={me} />} action={t('disconnect')} onClose={close} onConfirm={async () => { await call('POST', '/api/gmail/disconnect'); await refresh(); }} />}
      {open === 'delete' && <Confirm title={t('deleteAccountTitle')} text={t('deleteAccountText')} more={<RemoveAtGoogle me={me} />} action={t('deleteAccount')} onClose={close} onConfirm={async () => { await call('DELETE', '/api/me'); onLeave(); }} />}
    </main>
  );
}
