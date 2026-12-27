import { useCallback, useEffect, useState } from 'react';
import { API, ApiError, call, type Me } from './api.ts';
import { Dashboard } from './Dashboard.tsx';
import { firstLang, isKey, translator, useWords, Words, type Key, type Lang } from './i18n.ts';
import { Policy } from './Policy.tsx';
import { errorText } from './ui.tsx';

const SOURCE = 'https://github.com/stanleyowen/mailbridge';

function takeProblem(): Key | null {
  const code = new URLSearchParams(location.search).get('problem');
  if (!code) return null;
  history.replaceState(null, '', location.pathname);
  const key = `problem_${code}`;
  return isKey(key) ? key : 'problem_google_failed';
}

function GoogleMark() {
  return <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M17.640 9.200c0-.640-.060-1.250-.160-1.840H9v3.480h4.840a4.140 4.140 0 0 1-1.790 2.720v2.260h2.900c1.700-1.570 2.690-3.880 2.690-6.620z" /><path fill="#34A853" d="M9 18c2.430 0 4.470-.800 5.950-2.180l-2.900-2.260c-.800.540-1.840.860-3.050.860-2.340 0-4.330-1.580-5.040-3.710H.960v2.330A9 9 0 0 0 9 18z" /><path fill="#FBBC05" d="M3.960 10.710a5.400 5.400 0 0 1 0-3.420V4.960H.960a9 9 0 0 0 0 8.080l3-2.330z" /><path fill="#EA4335" d="M9 3.580c1.320 0 2.510.450 3.440 1.350l2.580-2.590A9 9 0 0 0 .960 4.960l3 2.330C4.670 5.160 6.660 3.580 9 3.580z" /></svg>;
}

function Landing({ status }: { status: { signupsOpen: boolean; placesLeft: boolean } | null }) {
  const { t } = useWords();
  const rows: [Key, Key, Key | null][] = [['exampleFrom1', 'exampleSubject1', 'school'], ['exampleFrom2', 'exampleSubject2', 'work'], ['exampleFrom3', 'exampleSubject3', 'school']];
  return (
    <main className="landing">
      <div className="hero">
        <div>
          <h1>{t('heroTitle')}</h1>
          <p className="lead">{t('heroText')}</p>
          <p className="muted">{t('heroWhy')}</p>
          <a className="google" href={`${API}/auth/google`}><GoogleMark />{t('signIn')}</a>
          <p className="small">{status && !status.signupsOpen ? t('closed') : status && !status.placesLeft ? t('full') : t('free')}</p>
        </div>
        <ul className="inbox" aria-hidden="true">
          {rows.map(([from, subject, label], i) => <li key={from}><b>{t(from)}</b><span>{label && <em className="chip">{t(label)}</em>}{t(subject)}</span><time>{i === 0 ? t('exampleNow') : `${9 - i}:${i}4`}</time></li>)}
        </ul>
      </div>
      <dl className="facts">
        {(['Password', 'Gmail', 'Source'] as const).map((k) => <div key={k}><dt>{t(`fact${k}Title`)}</dt><dd>{t(`fact${k}`)}</dd></div>)}
      </dl>
    </main>
  );
}

export function App() {
  const [lang, setLangState] = useState<Lang>(firstLang);
  const t = translator(lang);
  const setLang = (l: Lang) => { localStorage.setItem('lang', l); setLangState(l); };
  const [me, setMe] = useState<Me | null>();
  const [status, setStatus] = useState<{ signupsOpen: boolean; placesLeft: boolean } | null>(null);
  const [problem, setProblem] = useState<Key | null>(takeProblem);
  const [failure, setFailure] = useState<unknown>(null);
  const path = location.pathname.replace(/\/$/, '');
  const policy = path === '/privacy' ? 'privacy' : path === '/terms' ? 'terms' : null;

  const refresh = useCallback(async () => {
    try { setMe(await call<Me>('GET', '/api/me')); setFailure(null); } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setMe(null); setFailure(null); } else { setFailure(e); setMe((old) => old ?? null); }
    }
  }, []);
  useEffect(() => { if (!policy) void refresh(); }, [refresh, policy]);
  useEffect(() => { if (me === null) call<typeof status>('GET', '/api/status').then(setStatus, () => {}); }, [me]);
  // Quickly while a login is being tried, slowly otherwise, not at all in the background.
  const waiting = !!me?.mailboxes.some((b) => b.state === 'active' && !b.checkedAt && !b.error);
  const signedIn = !!me;
  useEffect(() => {
    if (!signedIn) return;
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, waiting ? 1500 : 20_000);
    const seen = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', seen); };
  }, [signedIn, waiting, refresh]);
  useEffect(() => { document.documentElement.lang = lang; document.title = t('title'); }, [lang]);

  return (
    <Words value={{ t, lang, setLang }}>
      <header className="top"><a className="brand" href="/"><img src="/favicon.svg" alt="" width="28" height="28" />Mailbridge</a>
        <button className="quiet" lang={lang === 'en' ? 'zh-TW' : 'en'} onClick={() => setLang(lang === 'en' ? 'zh-TW' : 'en')}>{t('language')}</button></header>
      {problem && <div className="banner" role="alert"><p>{t(problem)}</p><button className="icon" aria-label={t('close')} onClick={() => setProblem(null)}>×</button></div>}
      {failure !== null && !policy && <div className="banner" role="alert"><p>{errorText(failure, t)}</p></div>}
      {policy ? <Policy which={policy} /> : me === undefined ? <main className="loading" aria-busy="true" /> : me ? <Dashboard me={me} refresh={refresh} onLeave={() => setMe(null)} /> : <Landing status={status} />}
      <footer className="bottom"><a href="/privacy">{t('privacy')}</a><a href="/terms">{t('terms')}</a><a href={SOURCE} rel="noreferrer">{t('source')}</a></footer>
    </Words>
  );
}
