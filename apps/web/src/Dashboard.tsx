import { Fragment, useState } from 'react';
import { AddMailbox } from './AddMailbox.tsx';
import { appPasswords, call, type Box, type Me } from './api.ts';
import { AppPassword } from './AppPassword.tsx';
import { EditForm, PasswordForm } from './Forms.tsx';
import { ago, useWords, type Key, type T } from './i18n.ts';
import { guess } from './providers.ts';
import { Confirm, ErrorLine, Icon, mailboxError, Menu, Tile, useAction } from './ui.tsx';

type Open = { kind: 'add' | 'app' } | { kind: 'password' | 'edit' | 'remove'; box: Box } | null;
const MAX = 3;

function status(b: Box, me: Me): { tone: 'good' | 'wait' | 'bad' | 'off'; key: Key } {
  if (b.state === 'needs_password') return { tone: 'bad', key: 'stPassword' };
  if (b.state === 'paused') return { tone: 'off', key: 'stPaused' };
  if (me.gmail !== 'connected') return { tone: 'off', key: 'stWaiting' };
  if (b.error) return { tone: 'bad', key: 'stTrouble' };
  return b.checkedAt ? { tone: 'good', key: 'stWorking' } : { tone: 'wait', key: 'stChecking' };
}

/** The one sentence at the top: does anything need attention? */
function overview(me: Me, t: T): { text: string; tone: 'good' | 'wait' | 'bad' | 'off' } {
  const all = me.mailboxes; const locked = all.filter((b) => b.state === 'needs_password').length;
  if (me.gmail !== 'connected') return { text: t('overGmail'), tone: 'bad' };
  if (locked) return { text: locked === 1 ? t('overOne') : t('overMany', { n: locked }), tone: 'bad' };
  const active = all.filter((b) => b.state === 'active');
  if (!active.length) return { text: t('overPaused'), tone: 'off' };
  if (active.some((b) => b.error)) return { text: t('overTrouble'), tone: 'wait' };
  return active.every((b) => b.checkedAt) ? { text: t('overGood'), tone: 'good' } : { text: t('overChecking'), tone: 'wait' };
}

function Mailbox({ box, me, open, refresh }: { box: Box; me: Me; open: (o: Open) => void; refresh: () => Promise<unknown> }) {
  const { t, lang } = useWords(); const { busy, error, run } = useAction();
  const s = status(box, me);
  const pause = (paused: boolean) => run(async () => { await call('PATCH', `/api/mailboxes/${box.id}`, { paused }); await refresh(); });
  return (
    <li className="mailbox">
      <Tile text={guess(box.name)?.provider?.tile ?? box.name.slice(0, 1).toUpperCase()} />
      <div className="mailbox-main">
        <div className="mailbox-head"><h3>{box.name.split(/(?<=@)/).map((part) => <Fragment key={part}>{part}<wbr /></Fragment>)}</h3>{box.label && <span className="chip">{box.label}</span>}</div>
        <p className={`status ${s.tone}`} role="status"><i aria-hidden="true" />{t(s.key)}{s.tone === 'good' && box.checkedAt && <span>, {t('stChecked', { time: ago(box.checkedAt, lang) })}</span>}</p>
        {s.tone === 'bad' && <p className="reason">{mailboxError(box.error ?? 'login_refused', t)}</p>}
        <ErrorLine text={error} />
      </div>
      <p className="counts">{t('copied', { n: box.delivered.toLocaleString(lang) })}{box.failed > 0 && <span className="warn">{t('failedMail', { n: box.failed })}</span>}</p>
      <div className="mailbox-actions">
        {box.state === 'needs_password' && <button className="primary" onClick={() => open({ kind: 'password', box })}>{t('enterPassword')}</button>}
        {box.state === 'paused' && <button disabled={busy} onClick={() => pause(false)}>{t('resume')}</button>}
        <Menu label={t('more', { name: box.name })}>
          {box.state === 'active' && <button onClick={() => pause(true)}>{t('pause')}</button>}
          <button onClick={() => open({ kind: 'edit', box })}>{t('edit')}</button>
          {box.state !== 'needs_password' && <button onClick={() => open({ kind: 'password', box })}>{t('changePassword')}</button>}
          <button className="danger-text" onClick={() => open({ kind: 'remove', box })}>{t('remove')}</button>
        </Menu>
      </div>
    </li>
  );
}

/** Goes to Google to connect, or learns that there is no place yet. */
export async function connectGmail(refresh: () => Promise<unknown>) {
  const r = await call<{ url?: string }>('POST', '/api/gmail/connect');
  if (r.url) location.assign(r.url); else await refresh();
}
function ConnectButton({ me, text, refresh, onApp }: { me: Me; text: string; refresh: () => Promise<unknown>; onApp: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  return <><ErrorLine text={error} /><div className="actions"><button className="primary" disabled={busy} onClick={() => run(() => connectGmail(refresh))}>{text}</button>{appPasswords(me) && <button onClick={onApp}>{t('apInstead')}</button>}</div></>;
}

function GmailNotice({ me, refresh, onApp }: { me: Me; refresh: () => Promise<unknown>; onApp: () => void }) {
  const { t } = useWords();
  if (me.gmail === 'revoked' && me.appPassword) return <section className="connect"><h2>{t('apAgainTitle')}</h2><p>{t('apAgainText', { email: me.email })}</p><button className="primary" onClick={onApp}>{t('apNew')}</button></section>;
  const [title, text, button] = me.gmail === 'waitlist' ? ['waitTitle', 'waitText', 'waitRetry'] as const : me.gmail === 'revoked' ? ['revokedTitle', 'revokedText', 'reconnect'] as const : ['offTitle', 'offText', 'reconnect'] as const;
  return <section className="connect"><h2>{t(title)}</h2><p>{t(text, { email: me.email })}</p><ConnectButton me={me} text={t(button)} refresh={refresh} onApp={onApp} /></section>;
}

/** The first three things to do. Goes away once a mailbox has been checked. */
function Setup({ me, onAdd, onApp, refresh }: { me: Me; onAdd: () => void; onApp: () => void; refresh: () => Promise<unknown> }) {
  const { t } = useWords();
  const now = me.gmail !== 'connected' ? 0 : me.mailboxes.length === 0 ? 1 : 2;
  const steps = [
    { title: t('setGmail'), body: <><p>{t('gmailText', { email: me.email })}</p><p className="small">{t('gmailUnverified')}</p><ConnectButton me={me} text={t('gmailButton')} refresh={refresh} onApp={onApp} /></> },
    { title: t('setBox'), body: <><p>{t('setBoxText')}</p><button className="primary" onClick={onAdd}>{t('add')}</button></> },
    { title: t('setFirst'), body: <p>{t('setFirstText')}</p> },
  ];
  return (
    <ol className="setup" aria-label={t('setupLabel')}>
      {steps.map((s, i) => <li key={s.title} data-state={i < now ? 'done' : i === now ? 'now' : 'later'} aria-current={i === now ? 'step' : undefined}>
        <span className="mark">{i < now ? <Icon name="check" /> : i + 1}</span><div><h2>{s.title}{i < now && <span className="hidden">, {t('setDone')}</span>}</h2>{i === now && s.body}</div></li>)}
    </ol>
  );
}

export function Dashboard({ me, refresh }: { me: Me; refresh: () => Promise<unknown> }) {
  const { t } = useWords();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null); const add = () => setOpen({ kind: 'add' }); const app = () => setOpen({ kind: 'app' });
  const boxes = me.mailboxes; const connected = me.gmail === 'connected';
  const fresh = boxes.every((b) => !b.checkedAt && !b.error && b.state === 'active');
  const setup = fresh && me.gmail !== 'waitlist' && me.gmail !== 'revoked' && (connected || !boxes.length);
  const o = overview(me, t);
  // Problems first; otherwise the order they were added in.
  const sorted = [...boxes].sort((a, b) => Number(status(b, me).tone === 'bad') - Number(status(a, me).tone === 'bad'));
  return (
    <main id="main" tabIndex={-1} className="dash">
      <div className="overview" data-tone={setup || !boxes.length ? undefined : o.tone}><h1>{setup || !boxes.length ? t('overSetup') : o.text}</h1>{connected && <p>{t('connectedTo', { email: me.email })}</p>}</div>
      {setup ? <Setup me={me} onAdd={add} onApp={app} refresh={refresh} /> : !connected && <GmailNotice me={me} refresh={refresh} onApp={app} />}
      {boxes.length > 0 && <section aria-labelledby="boxes-title">
        <div className="section-head"><h2 id="boxes-title">{t('mailboxes')} <span>{t('count', { n: boxes.length })}</span></h2>{connected && boxes.length < MAX && <button onClick={add}><Icon name="plus" />{t('add')}</button>}</div>
        <ul className="mailboxes">{sorted.map((b) => <Mailbox key={b.id} box={b} me={me} open={setOpen} refresh={refresh} />)}</ul>
        {boxes.length >= MAX && <p className="small">{t('max')}</p>}
      </section>}
      {open?.kind === 'app' && <AppPassword me={me} refresh={refresh} onClose={close} />}
      {open?.kind === 'add' && <AddMailbox me={me} refresh={refresh} onClose={close} />}
      {open?.kind === 'password' && <PasswordForm me={me} box={open.box} refresh={refresh} onClose={close} />}
      {open?.kind === 'edit' && <EditForm box={open.box} onClose={close} onDone={refresh} />}
      {open?.kind === 'remove' && <Confirm title={t('removeTitle', { name: open.box.name })} text={t('removeText')} action={t('remove')} onClose={close} onConfirm={async () => { await call('DELETE', `/api/mailboxes/${open.box.id}`); await refresh(); }} />}
    </main>
  );
}
