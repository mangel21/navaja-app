// Temas de la interfaz (Ajustes → Apariencia). Los colores viven en css/app.css; aquí solo se elige cuál se usa,
// se avisa a las ondas (pintan en un lienzo con colores leídos una vez) y se pinta la barra de título de Windows.
import { api } from "./api.js";
import { refreshColors } from "./wave.js";

export const THEMES = [["negro", "Negro"], ["grafito", "Grafito"], ["claro", "Claro"], ["crema", "Crema"]];

/** titleBar: pintar también la barra de título de la ventana principal (las ventanas aparte no la tocan). */
export function applyTheme(name, { titleBar = true } = {}) {
  const theme = THEMES.some(([id]) => id === name) ? name : "negro";
  const root = document.documentElement;
  if (theme === "negro") delete root.dataset.theme;
  else root.dataset.theme = theme;
  refreshColors();
  if (!titleBar) return;
  const css = getComputedStyle(root);
  const dark = css.colorScheme.trim() !== "light";
  api.window_theme(dark, css.getPropertyValue("--rail").trim(), css.getPropertyValue("--fg").trim());
}
