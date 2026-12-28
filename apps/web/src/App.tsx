import { useCallback, useEffect, useRef, useState } from 'react';
import { Account } from './Account.tsx';
import { API, ApiError, call, type Me } from './api.ts';
import { Dashboard } from './Dashboard.tsx';
import { firstLang, isKey, translator, useWords, Words, type Key, type Lang } from './i18n.ts';
import { Landing, SOURCE, type Status } from './Landing.tsx';
import { Policy } from './Policy.tsx';
import { errorText, go, Icon, Link } from './ui.tsx';

function takeProblem(): Key | null {
  const code = new URLSearchParams(location.search).get('problem');
  if (!code) return null;
  history.replaceState(null, '', location.pathname);
  const key = `problem_${code}`;
  return isKey(key) ? key : 'problem_google_failed';
}
const currentPath = () => location.pathname.replace(/\/$/, '');

export function Footer() {
  const { t } = useWords();
  return <footer className="bottom"><span>Mailbridge</span><Link to="/privacy">{t('privacy')}</Link><Link to="/terms">{t('terms')}</Link><a href={SOURCE} rel="noreferrer">{t('source')}</a></footer>;
}

export function App() {
  const [lang, setLangState] = useState<Lang>(firstLang);
  const t = translator(lang);
  const setLang = (l: Lang) => { localStorage.setItem('lang', l); setLangState(l); };
  const [me, setMe] = useState<Me | null>();
  const [status, setStatus] = useState<Status | null>(null);
  const [problem, setProblem] = useState<Key | null>(takeProblem);
  const [failure, setFailure] = useState<unknown>(null);
  // A browser that already showed the plain welcome page (prerender.tsx) keeps it, instead of going blank first.
  const [slow, setSlow] = useState(() => performance.getEntriesByName('first-contentful-paint').length > 0);
  const [path, setPath] = useState(currentPath);
  const policy = path === '/privacy' ? 'privacy' : path === '/terms' ? 'terms' : null;

  const refresh = useCallback(async () => {
    try { setMe(await call<Me>('GET', '/api/me')); setFailure(null); } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setMe(null); setFailure(null); } else { setFailure(e); setMe((old) => old ?? null); }
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (me === null) call<Status>('GET', '/api/status').then(setStatus, () => {}); }, [me]);
  // The welcome page needs nothing from our server, so don't let a slow one keep it blank.
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 1200); return () => clearTimeout(timer); }, []);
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

  const shown = useRef(path);
  useEffect(() => { const moved = () => setPath(currentPath()); addEventListener('popstate', moved); return () => removeEventListener('popstate', moved); }, []);
  // Start a new page at its top, and tell screen readers about it.
  useEffect(() => { if (shown.current === path) return; shown.current = path; scrollTo(0, 0); document.getElementById('main')?.focus({ preventScroll: true }); }, [path]);
  const leave = () => { setMe(null); go('/'); };

  const landing = !policy && !me && (me === null || slow);
  return (
    <Words value={{ t, lang, setLang }}>
      <a className="skip" href="#main">{t('skip')}</a>
      <header className="top">
        <Link className="brand" to="/"><img src="/favicon.svg" alt="" width="28" height="28" /><span>Mailbridge</span></Link>
        <nav aria-label={t('navLabel')}>
          {landing && <span className="anchors"><a href="#how">{t('navHow')}</a><a href="#providers">{t('navProviders')}</a><a href="#security">{t('navSecurity')}</a><a href="#questions">{t('navQuestions')}</a></span>}
          {me && <><Link to="/" aria-current={path === '' ? 'page' : undefined}>{t('mailboxes')}</Link><Link to="/account" aria-current={path === '/account' ? 'page' : undefined}>{t('account')}</Link></>}
        </nav>
        <button className="quiet" lang={lang === 'en' ? 'zh-TW' : 'en'} onClick={() => setLang(lang === 'en' ? 'zh-TW' : 'en')}>{t('language')}</button>
        {landing && <a className="button" href={`${API}/auth/google`}>{t('navSignIn')}</a>}
      </header>
      {problem && <div className="banner" role="alert"><p>{t(problem)}</p><button className="icon" aria-label={t('close')} onClick={() => setProblem(null)}><Icon name="close" /></button></div>}
      {failure !== null && !policy && <div className="banner" role="alert"><p>{errorText(failure, t)}</p></div>}
      {policy ? <Policy which={policy} /> : me ? path === '/account' ? <Account me={me} refresh={refresh} onLeave={leave} /> : <Dashboard me={me} refresh={refresh} /> : landing ? <Landing status={status} /> : <main className="loading" aria-busy="true" />}
      <Footer />
    </Words>
  );
}
