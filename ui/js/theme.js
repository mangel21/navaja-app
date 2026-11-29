import { t } from "./i18n.js";
// Temas de la interfaz (Ajustes → Apariencia). Los colores viven en css/app.css; aquí solo se elige cuál se usa,
// y se pinta la barra de título de Windows.
import { api } from "./api.js";

export const THEMES = [["negro", t("theme.black")], ["grafito", t("theme.graphite")], ["claro", t("theme.light")], ["crema", t("theme.cream")]];

/** titleBar: pintar también la barra de título de la ventana principal (las ventanas aparte no la tocan). */
export function applyTheme(name, { titleBar = true } = {}) {
  const theme = THEMES.some(([id]) => id === name) ? name : "negro";
  const root = document.documentElement;
  if (theme === "negro") delete root.dataset.theme;
  else root.dataset.theme = theme;
  if (!titleBar) return;
  const css = getComputedStyle(root);
  const dark = css.colorScheme.trim() !== "light";
  api.window_theme(dark, css.getPropertyValue("--rail").trim(), css.getPropertyValue("--fg").trim());
}
