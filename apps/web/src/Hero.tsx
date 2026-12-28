import { useWords, type Key } from './i18n.ts';
import { Icon, Tile } from './ui.tsx';

const SOURCES: [string, Key, string][] = [['S', 'school', 'you@school.edu'], ['W', 'work', 'you@company.com'], ['iC', 'family', 'you@icloud.com']];
const ROWS: [Key, Key, Key][] = [['exampleFrom1', 'exampleSubject1', 'school'], ['exampleFrom2', 'exampleSubject2', 'work'], ['exampleFrom3', 'exampleSubject3', 'family']];

/**
 * A quiet line for each path, and a message travelling along it, from just outside
 * the drawing (`from`) to just outside it (`to`), where it is cut off and so hidden.
 * Animated by the drawing itself: Safari puts a CSS offset-path in the wrong place
 * when the page is zoomed. No fading: Firefox blocks that under our content policy.
 */
const Lines = ({ paths, from, to }: { paths: [string, string][]; from: string; to: string }) => <>
  {paths.map(([start, d]) => <path key={start} className="line" d={`M${start}${d}`} />)}
  {paths.map(([start, d], i) => (
    <rect key={start} className="pulse" x={-9} y={-2.5} width={18} height={5} rx={2.5}>
      <animateMotion path="M-40-40h1" dur="1s" fill="freeze" /> {/* out of sight until its turn */}
      <animateMotion begin={`${i * 1.8}s`} dur="5.4s" repeatCount="indefinite" path={`M${start}m${from}l${from.replace('-', '')}${d}${to}`} rotate="auto"
        calcMode="spline" keyPoints="0;1;1" keyTimes="0;.42;1" keySplines=".5 .1 .5 .9;0 0 1 1" />
    </rect>
  ))}
</>;

/** Mail crossing a bridge from three mailboxes into one inbox. Decoration only. */
export function Hero() {
  const { t } = useWords();
  return (
    <div className="stage" aria-hidden="true">
      <ul className="sources">{SOURCES.map(([tile, name, address]) => <li key={tile}><Tile text={tile} /><span><b>{t(name)}</b><small>{address}</small></span></li>)}</ul>
      <svg className="bridge wide" viewBox="0 0 360 264" fill="none">
        <path className="arch" d="M96 132C120 44 180 20 228 20s108 24 132 112" />
        <path className="arch" d="M132 66v66M164 38v94M196 24v108M228 20v112M260 24v108M292 38v94M324 66v66" />
        <Lines from="-12 0" to="h12" paths={[['0 44', 'C56 44 48 132 104 132H360'], ['0 132', 'H360'], ['0 220', 'C56 220 48 132 104 132H360']]} />
      </svg>
      <svg className="bridge tall" viewBox="0 0 300 72" fill="none"><Lines from="0 -12" to="v12" paths={[['50 0', 'C50 44 150 24 150 72'], ['150 0', 'V72'], ['250 0', 'C250 44 150 24 150 72']]} /></svg>
      <div className="inbox"><p><Icon name="mail" />{t('inbox')}<small>you@gmail.com</small></p>
        <ul>{ROWS.map(([from, subject, label], i) => <li key={from} className={`r${i + 1}`}><b>{t(from)}</b><time>{t('exampleNow')}</time><span><em className="chip">{t(label)}</em>{t(subject)}</span></li>)}</ul></div>
    </div>
  );
}
