// Compartido por la ventana y la web del móvil.
export const supported = (lang) => /^es(?:-|$)/i.test(lang || "") ? "es" : "en";
export let locale = "es-ES";
let messages = {};
let rules = new Intl.PluralRules(locale);

export async function initLanguage(lang, base, fetchCatalog = fetch) {
  const load = async (code) => {
    const response = await fetchCatalog(`${base}/${code}.json`);
    if (!response?.ok) throw new Error(`Could not load messages for ${code}`);
    return response.json();
  };
  try {
    messages = await load(lang);
  } catch (error) {
    if (lang === "es") throw error;
    lang = "es";
    messages = await load(lang);
  }
  locale = lang === "en" ? "en-US" : "es-ES";
  rules = new Intl.PluralRules(locale);
  return lang;
}

export function number(value, options) {
  return new Intl.NumberFormat(locale, options).format(value);
}

export function t(key, vars = {}) {
  let message = messages[key] ?? key;
  if (typeof message === "object") message = message[rules.select(vars.count)] ?? message.other;
  return message.replace(/\{(\w+)\}/g, (match, name) => {
    const value = vars[name];
    return value == null ? match : typeof value === "number" ? number(value) : String(value);
  });
}

export function plural(key, count, vars = {}) {
  return t(key, { ...vars, count });
}

export function applyTranslations(lang, root = document) {
  root.documentElement.lang = lang;
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const attr of ["aria-label", "title", "placeholder", "alt"]) {
    for (const el of root.querySelectorAll(`[data-i18n-${attr}]`)) {
      el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`)));
    }
  }
}
