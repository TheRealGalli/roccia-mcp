// Pick a supported interface language before rendering, without storing a preference.
// Project content follows the conversation, independently of these display strings.
export function chooseLanguage(preferences, override) {
  if (override === 'it' || override === 'en') return override;
  for (const tag of preferences) {
    const code = String(tag).toLowerCase().split(/[-_]/)[0];
    if (code === 'it' || code === 'en') return code;
  }
  return 'en';
}

const doc = globalThis.document?.documentElement;
const browser = globalThis.document?.defaultView?.navigator;
const params = new URLSearchParams(globalThis.location?.search);
const demo = doc?.hasAttribute?.('data-studio-demo');
export const language = demo && ['en', 'it'].includes(doc.lang) ? doc.lang :
  browser ? chooseLanguage(browser.languages?.length ? browser.languages : [browser.language], params.get('lang')) : 'it';

export const t = (it, en) => language === 'it' ? it : en;
const other = t('en','it');
const label = t('English', 'Italiano');
// Retain the public showcase route only. Never copy a Studio key or project
// path from a local server into a link.
const target = (params.has('demo') ? '?demo=1&' : '?') + 'lang=' + other;
export const languageLink = demo ? '' :
  `<a class="king-lang" lang="${other}" hreflang="${other}" href="${target}" aria-label="${label}" title="${label}">${other.toUpperCase()}</a>`;
