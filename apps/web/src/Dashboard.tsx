import { useState } from 'react';
import { call, type Box, type Me } from './api.ts';
import { EditForm, MailboxForm } from './Forms.tsx';
import { ago, useWords, type Key } from './i18n.ts';
import { Confirm, mailboxError, useAction } from './ui.tsx';

type Open = { kind: 'add' } | { kind: 'password' | 'edit' | 'remove'; box: Box } | { kind: 'disconnect' | 'delete' } | null;

function status(b: Box, me: Me): { tone: 'good' | 'wait' | 'bad' | 'off'; key: Key } {
  if (b.state === 'needs_password') return { tone: 'bad', key: 'stPassword' };
  if (b.state === 'paused') return { tone: 'off', key: 'stPaused' };
  if (me.gmail !== 'connected') return { tone: 'off', key: 'stWaiting' };
  if (b.error) return { tone: 'bad', key: 'stTrouble' };
  return b.checkedAt ? { tone: 'good', key: 'stWorking' } : { tone: 'wait', key: 'stChecking' };
}

function Mailbox({ box, me, open, refresh }: { box: Box; me: Me; open: (o: Open) => void; refresh: () => Promise<unknown> }) {
  const { t, lang } = useWords(); const { busy, error, run } = useAction();
  const s = status(box, me);
  const pause = (paused: boolean) => run(async () => { await call('PATCH', `/api/mailboxes/${box.id}`, { paused }); await refresh(); });
  return (
    <li className="mailbox">
      <div className="mailbox-head"><h3>{box.name}</h3>{box.label && <span className="chip">{box.label}</span>}</div>
      <p className={`status ${s.tone}`} role="status"><i aria-hidden="true" />{t(s.key)}
        {s.tone === 'good' && box.checkedAt && <span className="muted"> · {t('stChecked', { time: ago(box.checkedAt, lang) })}</span>}</p>
      {s.tone === 'bad' && <p className="reason">{mailboxError(box.error ?? 'login_refused', t)}</p>}
      <p className="muted counts">{t('copied', { n: box.delivered.toLocaleString(lang) })}{box.failed > 0 && <span className="warn"> · {t('failedMail', { n: box.failed })}</span>}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {box.state === 'needs_password' ? <button className="primary" onClick={() => open({ kind: 'password', box })}>{t('changePassword')}</button> : <>
          <button disabled={busy} onClick={() => pause(box.state !== 'paused')}>{t(box.state === 'paused' ? 'resume' : 'pause')}</button>
          <button onClick={() => open({ kind: 'password', box })}>{t('changePassword')}</button></>}
        <button onClick={() => open({ kind: 'edit', box })}>{t('edit')}</button>
        <button className="danger-text" onClick={() => open({ kind: 'remove', box })}>{t('remove')}</button>
      </div>
    </li>
  );
}

function GmailCard({ me, refresh }: { me: Me; refresh: () => Promise<unknown> }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const connect = () => run(() => connectGmail(refresh));
  const [title, text, button] = me.gmail === 'waitlist' ? ['waitTitle', 'waitText', 'waitRetry'] as const : me.gmail === 'revoked' ? ['revokedTitle', 'revokedText', 'reconnect'] as const : ['gmailTitle', 'gmailText', 'gmailButton'] as const;
  return (
    <section className="connect" aria-labelledby="gmail-title">
      <h2 id="gmail-title">{t(title)}</h2>
      <p>{t(text, { email: me.email })}</p>
      {me.gmail !== 'waitlist' && <p className="small">{t('gmailUnverified')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy} onClick={connect}>{t(button)}</button>
    </section>
  );
}

/** Goes to Google to connect, or learns that there is no place yet. */
async function connectGmail(refresh: () => Promise<unknown>) {
  const r = await call<{ url?: string }>('POST', '/api/gmail/connect');
  if (r.url) location.assign(r.url); else await refresh();
}

export function Dashboard({ me, refresh, onLeave }: { me: Me; refresh: () => Promise<unknown>; onLeave: () => void }) {
  const { t } = useWords(); const { error, run } = useAction();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const leave = (everywhere: boolean) => run(async () => { await call('POST', '/api/logout', { everywhere }); onLeave(); });
  const download = () => run(async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await call('GET', '/api/export'), null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'mailbridge-export.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  const connected = me.gmail === 'connected';
  return (
    <main className="dash">
      {!connected && <GmailCard me={me} refresh={refresh} />}
      {(connected || me.mailboxes.length > 0) && <section aria-labelledby="boxes-title">
        <div className="section-head"><h2 id="boxes-title">{t('mailboxes')}</h2>
          {connected && me.mailboxes.length > 0 && me.mailboxes.length < 3 && <button className="primary" onClick={() => setOpen({ kind: 'add' })}>{t('add')}</button>}</div>
        {me.mailboxes.length === 0
          ? <div className="empty"><h3>{t('none')}</h3><p>{t('noneText')}</p><button className="primary" onClick={() => setOpen({ kind: 'add' })}>{t('add')}</button></div>
          : <ul className="mailboxes">{me.mailboxes.map((b) => <Mailbox key={b.id} box={b} me={me} open={setOpen} refresh={refresh} />)}</ul>}
        {me.mailboxes.length >= 3 && <p className="small">{t('max')}</p>}
      </section>}
      <section className="account" aria-labelledby="account-title">
        <h2 id="account-title">{t('account')}</h2>
        <p className="muted">{connected ? t('connectedTo', { email: me.email }) : me.email}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          {connected && <button onClick={() => run(() => connectGmail(refresh))}>{t('renew')}</button>}
          <button onClick={() => leave(false)}>{t('signOut')}</button>
          <button onClick={() => leave(true)}>{t('signOutAll')}</button>
          <button onClick={download}>{t('exportData')}</button>
          {(connected || me.gmail === 'revoked') && <button onClick={() => setOpen({ kind: 'disconnect' })}>{t('disconnect')}</button>}
          <button className="danger-text" onClick={() => setOpen({ kind: 'delete' })}>{t('deleteAccount')}</button>
        </div>
      </section>
      {open?.kind === 'add' && <MailboxForm me={me} onClose={close} onDone={refresh} />}
      {open?.kind === 'password' && <MailboxForm me={me} box={open.box} onClose={close} onDone={refresh} />}
      {open?.kind === 'edit' && <EditForm box={open.box} onClose={close} onDone={refresh} />}
      {open?.kind === 'remove' && <Confirm title={t('removeTitle', { name: open.box.name })} text={t('removeText')} action={t('remove')} onClose={close} onConfirm={async () => { await call('DELETE', `/api/mailboxes/${open.box.id}`); await refresh(); }} />}
      {open?.kind === 'disconnect' && <Confirm title={t('disconnectTitle')} text={t('disconnectText')} action={t('disconnect')} onClose={close} onConfirm={async () => { await call('POST', '/api/gmail/disconnect'); await refresh(); }} />}
      {open?.kind === 'delete' && <Confirm title={t('deleteAccountTitle')} text={t('deleteAccountText')} action={t('deleteAccount')} onClose={close} onConfirm={async () => { await call('DELETE', '/api/me'); onLeave(); }} />}
    </main>
  );
}
