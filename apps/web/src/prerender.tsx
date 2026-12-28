import { renderToStaticMarkup } from 'react-dom/server';
import { Footer } from './App.tsx';
import { translator, Words } from './i18n.ts';
import { Landing } from './Landing.tsx';
import { Policy } from './Policy.tsx';

/** The public pages as plain HTML, for readers without JavaScript, such as the program that checks our home page for Google. */
export const pages = Object.fromEntries(([['index', <Landing status={null} />], ['privacy', <Policy which="privacy" />], ['terms', <Policy which="terms" />]] as const).map(([name, page]) => [name, renderToStaticMarkup(
  <Words value={{ t: translator('en'), lang: 'en', setLang: () => {} }}>
    <header className="top"><a className="brand" href="/"><img src="/favicon.svg" alt="" width="28" height="28" /><span>Mailbridge</span></a></header>
    {page}<Footer />
  </Words>)]));
