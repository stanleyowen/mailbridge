import { useState } from 'react';
import { API } from './api.ts';
import { Hero } from './Hero.tsx';
import { useWords, type Key, type T } from './i18n.ts';
import { guess, PROVIDERS, type Provider } from './providers.ts';
import { Icon, Link, Tile } from './ui.tsx';

export const SOURCE = 'https://github.com/stanleyowen/mailbridge';
const ANNOUNCEMENT = 'https://support.google.com/mail/answer/16604719';
export interface Status { signupsOpen: boolean; placesLeft: boolean }

export function GoogleButton() {
  const { t } = useWords();
  return <a className="google" href={`${API}/auth/google`}><svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M17.640 9.200c0-.640-.060-1.250-.160-1.840H9v3.480h4.840a4.140 4.140 0 0 1-1.790 2.720v2.260h2.900c1.700-1.570 2.690-3.880 2.690-6.620z" /><path fill="#34A853" d="M9 18c2.430 0 4.470-.800 5.950-2.180l-2.900-2.260c-.800.540-1.840.860-3.050.860-2.340 0-4.330-1.580-5.040-3.710H.960v2.330A9 9 0 0 0 9 18z" /><path fill="#FBBC05" d="M3.960 10.710a5.400 5.400 0 0 1 0-3.420V4.960H.960a9 9 0 0 0 0 8.080l3-2.330z" /><path fill="#EA4335" d="M9 3.580c1.320 0 2.510.450 3.440 1.350l2.580-2.590A9 9 0 0 0 .960 4.960l3 2.330C4.670 5.160 6.660 3.580 9 3.580z" /></svg>{t('signIn')}</a>;
}
function SignUp({ status }: { status: Status | null }) {
  const { t } = useWords();
  return <div className="signup"><GoogleButton /><p className="small">{status && !status.signupsOpen ? t('closed') : status && !status.placesLeft ? t('full') : t('free')}</p></div>;
}

export function tag(p: Provider, t: T): string {
  return t(p.signIn === 'unsupported' ? 'tagNo' : p.id === 'zoho' ? 'tagPaid' : p.note === 'noteSwitchOn' ? 'tagSwitch' : p.signIn === 'auth-code' ? 'tagCode' : p.signIn === 'app-password' ? 'tagApp' : 'tagPassword');
}
/** What to do first for this provider, with a link to its own instructions. */
export function ProviderNote({ provider: p }: { provider: Provider }) {
  const { t } = useWords();
  return <p>{p.note ? t(p.note, { name: p.name }) : t('checkYesText')}{p.help && <> <a href={p.help} target="_blank" rel="noreferrer">{t(p.signIn === 'unsupported' ? 'helpWhy' : 'helpLink')}</a></>}</p>;
}

function Checker() {
  const { t } = useWords();
  const [address, setAddress] = useState('');
  const g = guess(address); const p = g?.provider;
  const verdict = !g ? null : !p ? 'maybe' : p.signIn === 'unsupported' ? 'no' : 'yes';
  return (
    <div className="checker">
      <label className="field"><span className="hidden">{t('address')}</span><input type="email" spellCheck={false} autoCapitalize="none" autoComplete="off" placeholder={t('checkPlaceholder')} value={address} onChange={(e) => setAddress(e.target.value)} /></label>
      <div className="verdict" data-verdict={verdict} aria-live="polite">{!g ? <p>{t('checkText')}</p> : <><Icon name={verdict === 'no' ? 'close' : 'check'} /><div>
        <h3>{p ? t(verdict === 'no' ? 'checkNo' : 'checkYes', { name: p.name }) : t('checkMaybe')}</h3>
        {p ? <ProviderNote provider={p} /> : <p>{t('checkMaybeText', { domain: g.domain })}</p>}</div></>}</div>
    </div>
  );
}

export function Landing({ status }: { status: Status | null }) {
  const { t } = useWords();
  const path: [Key, Key, 'lock' | 'store' | 'fetch' | 'mail'][] = [['sec1Title', 'sec1', 'lock'], ['sec2Title', 'sec2', 'store'], ['sec3Title', 'sec3', 'fetch'], ['sec4Title', 'sec4', 'mail']];
  return (
    <main id="main" tabIndex={-1} className="landing">
      <section className="hero"><h1>{t('heroTitle')}</h1><p className="lead">{t('heroText')}</p><SignUp status={status} /><Hero /></section>
      <section className="why"><h2>{t('whyTitle')}</h2><div><p>{t('whyText')}</p><a className="more" href={ANNOUNCEMENT} target="_blank" rel="noreferrer">{t('whyLink')}<Icon name="out" /></a></div></section>
      <section id="how"><h2>{t('howTitle')}</h2>
        <ol className="how">{([['how1Title', 'how1'], ['how2Title', 'how2'], ['how3Title', 'how3']] as const).map(([h, p]) => <li key={h}><h3>{t(h)}</h3><p>{t(p)}</p></li>)}</ol></section>
      <section id="google"><h2>{t('useTitle')}</h2><p className="intro">{t('useText')}</p>
        <ul className="how">{([['use1Title', 'use1'], ['use2Title', 'use2'], ['use3Title', 'use3']] as const).map(([h, p]) => <li key={h}><h3>{t(h)}</h3><p>{t(p)}</p></li>)}</ul>
        <p className="intro">{t('useLimits')} <Link to="/privacy">{t('usePolicy')}</Link></p></section>
      <section id="providers"><div className="split"><h2>{t('checkTitle')}</h2><Checker /></div>
        <ul className="providers">
          <li><Tile text="@" /><span><b>{t('other')}</b><small>{t('otherText')}</small></span></li>
          {PROVIDERS.map((p) => <li key={p.id} className={p.signIn === 'unsupported' ? 'no' : undefined}><Tile text={p.tile} /><span><b>{p.name}</b><small>{tag(p, t)}</small></span></li>)}
        </ul></section>
      <section id="security"><h2>{t('secTitle')}</h2><p className="intro">{t('secText')}</p>
        <ol className="path">{path.map(([h, p, icon]) => <li key={h}><span className="node"><Icon name={icon} /></span><h3>{t(h)}</h3><p>{t(p)}</p></li>)}</ol>
        <div className="facts"><dl>{(['Gmail', 'Source', 'Store'] as const).map((k) => <div key={k}><dt>{t(`fact${k}Title`)}</dt><dd>{t(`fact${k}`)}</dd></div>)}</dl>
          <aside><h3>{t('limitTitle')}</h3><p>{t('limitText')}</p></aside></div></section>
      <section id="questions" className="split"><h2>{t('faqTitle')}</h2>
        <div className="faq">{([1, 2, 3, 4, 5, 6, 7] as const).map((n) => <details key={n} name="faq"><summary>{t(`faq${n}`)}<Icon name="chevron" /></summary><p>{t(`faq${n}Text`)}{n === 7 && <> <a href={`${SOURCE}/blob/main/deploy/README.md`} target="_blank" rel="noreferrer">{t('faq7Link')}</a></>}</p></details>)}</div></section>
      <section className="end"><h2>{t('endTitle')}</h2><SignUp status={status} /></section>
    </main>
  );
}
