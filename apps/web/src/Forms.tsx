import { useState } from 'react';
import { ApiError, call, lock, type Box, type Me } from './api.ts';
import { useWords } from './i18n.ts';
import { guess } from './providers.ts';
import { Dialog, Field, useAction } from './ui.tsx';

const checkHost = (h: string) => {
  const host = h.trim().toLowerCase();
  if (!/^[^\s/:@]+(\.[^\s/:@]+)+$/.test(host)) throw new ApiError(0, 'invalid_server');
  return host;
};

/** Address, server and password. Used to add a mailbox and to replace a password. */
export function MailboxForm({ me, box, onClose, onDone }: { me: Me; box?: Box; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const [address, setAddress] = useState(box?.name.includes('@') ? box.name : '');
  const [password, setPassword] = useState('');
  // Undefined until the user types: then the guess no longer overwrites it.
  const [host, setHost] = useState<string>(); const [username, setUsername] = useState<string>(); const [label, setLabel] = useState<string>();
  const [week, setWeek] = useState(false);
  const g = guess(address);
  const shown = { host: host ?? g?.host ?? '', username: username ?? address.trim(), label: label ?? g?.label ?? '' };

  const submit = () => run(async () => {
    const sealed = await lock(me, { host: checkHost(shown.host), username: shown.username, password });
    if (box) await call('PUT', `/api/mailboxes/${box.id}/password`, { sealed });
    else await call('POST', '/api/mailboxes', { sealed, name: address.trim(), label: shown.label.trim() || null, includeDays: week ? 7 : 0 });
    setPassword('');
    await onDone(); onClose();
  });

  return (
    <Dialog title={box ? t('changePassword') : t('add')} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label={t('address')}><input type="email" required autoFocus={!address} autoComplete="off" value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        {g?.note && <p className="notice">{t(g.note)}</p>}
        <Field label={t('password')}><input type="password" required maxLength={512} autoFocus={!!address} autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <div className="pair">
          <Field label={t('server')} hint={t('serverHint')}><input required spellCheck={false} autoCapitalize="none" autoComplete="off" value={shown.host} onChange={(e) => setHost(e.target.value)} /></Field>
          <Field label={t('username')} hint={t('usernameHint')}><input required maxLength={320} spellCheck={false} autoCapitalize="none" autoComplete="off" value={shown.username} onChange={(e) => setUsername(e.target.value)} /></Field>
        </div>
        {!box && <>
          <Field label={t('label')} hint={t('labelHint')}><input maxLength={100} value={shown.label} onChange={(e) => setLabel(e.target.value)} /></Field>
          <fieldset><legend>{t('which')}</legend>
            <label className="choice"><input type="radio" name="which" checked={!week} onChange={() => setWeek(false)} /><span>{t('whichNew')}</span></label>
            <label className="choice"><input type="radio" name="which" checked={week} onChange={() => setWeek(true)} /><span>{t('whichWeek')}<small>{t('whichWeekHint')}</small></span></label>
          </fieldset>
        </>}
        <p className="small">{t('passwordNote')}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <footer><button type="button" className="quiet" onClick={onClose}>{t('cancel')}</button>
          <button className="primary" disabled={busy || g?.note === 'outlook'}>{busy ? t('working') : box ? t('submitPassword') : t('submitAdd')}</button></footer>
      </form>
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
        {error && <p className="error" role="alert">{error}</p>}
        <footer><button type="button" className="quiet" onClick={onClose}>{t('cancel')}</button><button className="primary" disabled={busy}>{t('save')}</button></footer>
      </form>
    </Dialog>
  );
}
