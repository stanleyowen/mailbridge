import { useState } from 'react';
import { call, type Me } from './api.ts';
import { LoginFields, LoginResult, useLogin } from './Forms.tsx';
import { useWords } from './i18n.ts';
import { tag } from './Landing.tsx';
import { PROVIDERS, type Provider } from './providers.ts';
import { Dialog, ErrorLine, Field, Tile, useAction } from './ui.tsx';

function Pick({ onPick }: { onPick: (p: Provider | null) => void }) {
  const { t } = useWords(); const [search, setSearch] = useState('');
  const word = search.trim().toLowerCase();
  const found = PROVIDERS.filter((p) => !word || p.name.toLowerCase().includes(word) || p.domains.test(word.split('@').at(-1)!));
  return (
    <div className="pick">
      <input type="search" aria-label={t('pickSearch')} placeholder={t('pickSearch')} autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul>
        <li><button type="button" onClick={() => onPick(null)}><Tile text="@" /><span><b>{t('other')}</b><small>{t('otherText')}</small></span></button></li>
        {found.map((p) => <li key={p.id} className={p.signIn === 'unsupported' ? 'no' : undefined}><button type="button" onClick={() => onPick(p)}><Tile text={p.tile} /><span><b>{p.name}</b><small>{tag(p, t)}</small></span></button></li>)}
      </ul>
      {found.length === 0 && <p className="small" role="status">{t('pickNone')}</p>}
    </div>
  );
}

function Steps({ me, chosen, step, setStep, refresh, onClose }: { me: Me; chosen: Provider | null; step: 2 | 3 | 4; setStep: (s: 1 | 2 | 3 | 4) => void; refresh: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useWords(); const { busy, error, run } = useAction();
  const login = useLogin('', chosen);
  const [typedLabel, setLabel] = useState<string>(); const [week, setWeek] = useState(false); const [id, setId] = useState('');
  const label = typedLabel ?? login.label;
  const save = () => run(async () => {
    const r = await call<{ id: string }>('POST', '/api/mailboxes', { sealed: await login.lock(me), name: login.address.trim(), label: label.trim() || null, includeDays: week ? 7 : 0 });
    login.setPassword(''); await refresh(); setId(r.id); setStep(4);
  });
  if (step === 4) return <LoginResult me={me} id={id} before={null} login={login} refresh={refresh} onClose={onClose} />;
  if (step === 2) return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => { login.check(); setStep(3); }); }}>
      <LoginFields login={login} /><ErrorLine text={error} />
      <footer><button type="button" className="quiet" onClick={() => setStep(1)}>{t('back')}</button>{login.provider?.signIn !== 'unsupported' && <button className="primary">{t('next')}</button>}</footer>
    </form>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label={t('label')} hint={t('labelHint')}><input autoFocus maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      <fieldset><legend>{t('which')}</legend>
        <label className="choice"><input type="radio" name="which" checked={!week} onChange={() => setWeek(false)} /><span>{t('whichNew')}<small>{t('whichNewHint')}</small></span></label>
        <label className="choice"><input type="radio" name="which" checked={week} onChange={() => setWeek(true)} /><span>{t('whichWeek')}<small>{t('whichWeekHint')}</small></span></label>
      </fieldset>
      <ErrorLine text={error} />
      <footer><button type="button" className="quiet" disabled={busy} onClick={() => setStep(2)}>{t('back')}</button><button className="primary" disabled={busy}>{t(busy ? 'working' : 'submitAdd')}</button></footer>
    </form>
  );
}

/** Provider, login, label, then the answer from the mail server. */
export function AddMailbox({ me, refresh, onClose }: { me: Me; refresh: () => Promise<unknown>; onClose: () => void }) {
  const { t } = useWords();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1); const [chosen, setChosen] = useState<Provider | null>(null);
  const title = step === 1 ? t('pickTitle') : step === 2 ? chosen ? t('loginTitle', { name: chosen.name }) : t('loginOther') : t(step === 3 ? 'optionsTitle' : 'add');
  return (
    <Dialog title={title} {...(step < 4 ? { step: t('stepOf', { n: step }) } : {})} onClose={onClose}>
      {step === 1 ? <Pick onPick={(p) => { setChosen(p); setStep(2); }} /> : <Steps me={me} chosen={chosen} step={step} setStep={setStep} refresh={refresh} onClose={onClose} />}
    </Dialog>
  );
}
