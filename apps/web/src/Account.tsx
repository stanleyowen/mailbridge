import { useState, type ReactNode } from 'react';
import { call, type Me } from './api.ts';
import { connectGmail } from './Dashboard.tsx';
import { useWords } from './i18n.ts';
import { Confirm, ErrorLine, useAction } from './ui.tsx';

const Row = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => <section className="row"><div><h2>{title}</h2><p>{text}</p></div><div className="actions">{children}</div></section>;

export function Account({ me, refresh, onLeave }: { me: Me; refresh: () => Promise<unknown>; onLeave: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const [open, setOpen] = useState<'disconnect' | 'delete' | null>(null);
  const close = () => setOpen(null);
  const leave = (everywhere: boolean) => run(async () => { await call('POST', '/api/logout', { everywhere }); onLeave(); });
  const download = () => run(async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await call('GET', '/api/export'), null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'mailbridge-export.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  const connected = me.gmail === 'connected';
  return (
    <main id="main" tabIndex={-1} className="dash">
      <div className="overview"><h1>{t('account')}</h1></div>
      <ErrorLine text={error} />
      <div className="rows">
        <Row title={t('accGmail')} text={connected ? t('connectedTo', { email: me.email }) : t(me.gmail === 'revoked' ? 'revokedTitle' : me.gmail === 'waitlist' ? 'waitTitle' : 'accGmailNone')}>
          <button disabled={busy} onClick={() => run(() => connectGmail(refresh))}>{t(connected ? 'renew' : me.gmail === 'waitlist' ? 'waitRetry' : me.gmail === 'revoked' ? 'reconnect' : 'setGmail')}</button>
          {(connected || me.gmail === 'revoked') && <button onClick={() => setOpen('disconnect')}>{t('disconnect')}</button>}</Row>
        <Row title={t('accSession')} text={t('accSessionText', { email: me.email })}><button disabled={busy} onClick={() => leave(false)}>{t('signOut')}</button><button disabled={busy} onClick={() => leave(true)}>{t('signOutAll')}</button></Row>
        <Row title={t('accData')} text={t('accDataText')}><button disabled={busy} onClick={download}>{t('exportData')}</button></Row>
        <Row title={t('accDelete')} text={t('accDeleteText')}><button className="danger-text" onClick={() => setOpen('delete')}>{t('deleteAccount')}</button></Row>
      </div>
      {open === 'disconnect' && <Confirm title={t('disconnectTitle')} text={t('disconnectText')} action={t('disconnect')} onClose={close} onConfirm={async () => { await call('POST', '/api/gmail/disconnect'); await refresh(); }} />}
      {open === 'delete' && <Confirm title={t('deleteAccountTitle')} text={t('deleteAccountText')} action={t('deleteAccount')} onClose={close} onConfirm={async () => { await call('DELETE', '/api/me'); onLeave(); }} />}
    </main>
  );
}
