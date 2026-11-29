import { applyTranslations, initLanguage } from "./i18n.js";
import { loadSettings, state } from "./state.js";

await loadSettings();
const lang = await initLanguage(state.settings.resolved_lang, "./i18n");
applyTranslations(lang);
await import("./app.js");
