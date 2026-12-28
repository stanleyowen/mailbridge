import { useWords, type Key } from './i18n.ts';
import { Icon, Tile } from './ui.tsx';

const SOURCES: [string, Key, string][] = [['S', 'school', 'you@school.edu'], ['W', 'work', 'you@company.com'], ['iC', 'family', 'you@icloud.com']];
const ROWS: [Key, Key, Key][] = [['exampleFrom1', 'exampleSubject1', 'school'], ['exampleFrom2', 'exampleSubject2', 'work'], ['exampleFrom3', 'exampleSubject3', 'family']];

/** A quiet line for each path, and a message travelling along it. */
const Lines = ({ paths }: { paths: string[] }) => <>{paths.map((d) => <path key={d} className="line" d={d} />)}{paths.map((d, i) => <rect key={d} className={`pulse p${i + 1}`} x={-9} y={-2.5} width={18} height={5} rx={2.5} style={{ offsetPath: `path("${d}")` }} />)}</>;

/** Mail crossing a bridge from three mailboxes into one inbox. Decoration only. */
export function Hero() {
  const { t } = useWords();
  return (
    <div className="stage" aria-hidden="true">
      <ul className="sources">{SOURCES.map(([tile, name, address]) => <li key={tile}><Tile text={tile} /><span><b>{t(name)}</b><small>{address}</small></span></li>)}</ul>
      <svg className="bridge wide" viewBox="0 0 360 264" fill="none">
        <path className="arch" d="M96 132C120 44 180 20 228 20s108 24 132 112" />
        <path className="arch" d="M132 66v66M164 38v94M196 24v108M228 20v112M260 24v108M292 38v94M324 66v66" />
        <Lines paths={['M0 44C56 44 48 132 104 132H360', 'M0 132H360', 'M0 220C56 220 48 132 104 132H360']} />
      </svg>
      <svg className="bridge tall" viewBox="0 0 300 72" fill="none"><Lines paths={['M50 0C50 44 150 24 150 72', 'M150 0V72', 'M250 0C250 44 150 24 150 72']} /></svg>
      <div className="inbox"><p><Icon name="mail" />{t('inbox')}<small>you@gmail.com</small></p>
        <ul>{ROWS.map(([from, subject, label], i) => <li key={from} className={`r${i + 1}`}><b>{t(from)}</b><time>{t('exampleNow')}</time><span><em className="chip">{t(label)}</em>{t(subject)}</span></li>)}</ul></div>
    </div>
  );
}
