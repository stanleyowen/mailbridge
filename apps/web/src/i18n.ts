import { createContext, useContext } from 'react';
import { en } from './i18n/en.ts';
import { zh } from './i18n/zh.ts';

export type Key = keyof typeof en;
export type Lang = 'en' | 'zh-TW';
export function firstLang(): Lang {
  const saved = localStorage.getItem('lang');
  if (saved === 'en' || saved === 'zh-TW') return saved;
  return navigator.languages.some((l) => l.toLowerCase().startsWith('zh')) ? 'zh-TW' : 'en';
}
export function translator(lang: Lang) {
  const words = lang === 'en' ? en : zh;
  return (key: Key, vars: Record<string, string | number> = {}) => words[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
export type T = ReturnType<typeof translator>;
export const isKey = (k: string): k is Key => Object.hasOwn(en, k);
export const Words = createContext<{ t: T; lang: Lang; setLang: (l: Lang) => void }>(null!);
export const useWords = () => useContext(Words);

export function ago(iso: string, lang: Lang, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  const f = new Intl.RelativeTimeFormat(lang, { numeric: 'always', style: 'long' });
  return s < 60 ? f.format(-s, 'second') : s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : s < 86400 ? f.format(-Math.floor(s / 3600), 'hour') : f.format(-Math.floor(s / 86400), 'day');
}
