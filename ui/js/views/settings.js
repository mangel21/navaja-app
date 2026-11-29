// Vista Ajustes: apariencia, destino, integración con Windows y estado de los motores.
import { api } from "../api.js";
import { segmentedHTML } from "../controls.js";
import { saveSettings, state } from "../state.js";
import { THEMES, applyTheme } from "../theme.js";
import { PCT_STYLES } from "../bigpct.js";
import { setTipsEnabled } from "../tips.js";
import { html, raw, toast } from "../util.js";

const FLOW_LAYOUTS = [["ramas", "Con las ramas"], ["limpio", "Solo el marcador"]];
const FLOW_SWEEPS = [["glow", "Encender las cifras"], ["invert", "Rellenar e invertir"]];
const QL_MODES = [["panel", "Panel a la derecha"], ["window", "Ventana encima"]];
const DEST = [["ask", "Preguntar cada vez"], ["same", "Junto al original"], ["folder", "Carpeta fija"]];

let root;
let engines = null;
let shell = null;

export function mount(el) {
  root = el;
  root.addEventListener("click", onClick);
  root.addEventListener("change", onChange);
}

export async function onShow() {
  render();
  [engines, shell] = await Promise.all([api.tools_status(), api.windows_integration("status")]);
  render();
}

function render() {
  const s = state.settings;
  root.innerHTML = html`
    <header class="view-head"><h1>Ajustes</h1></header>
    <div class="settings">
      <section class="settings-section">
        <div><h2>Apariencia</h2><p>Colores de toda la app. El lector de PDF tiene su propio claro u oscuro, en su barra (T).</p></div>
        <div class="stack">${raw(segmentedHTML("theme", THEMES, s.theme ?? "negro"))}
          <label class="switch"><span>Ayudas al pasar el ratón</span><input type="checkbox" data-setting="tips" ${raw(s.tips ? "checked" : "")}></label>
          <p class="field-help">Un globo pequeño que explica cada botón y su atajo. El recuadro de Windows no sale nunca.</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Progreso de las conversiones</h2><p>El marcador grande mientras se convierte una tanda: cifras, si se ven las ramas con las miniaturas y cómo avanza la banda.</p></div>
        <div class="stack">${raw(segmentedHTML("pct_style", PCT_STYLES, s.pct_style ?? "paneles"))}
          ${(s.pct_style ?? "paneles") === "ninguno" ? "" : raw(html`${raw(segmentedHTML("flow_layout", FLOW_LAYOUTS, s.flow_layout ?? "ramas"))}${raw(segmentedHTML("flow_sweep", FLOW_SWEEPS, s.flow_sweep ?? "glow"))}`)}
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Vista rápida</h2><p>Lo que pasa al pulsar Espacio sobre un archivo en el explorador.</p></div>
        <div class="stack">${raw(segmentedHTML("quicklook", QL_MODES, s.quicklook ?? "panel"))}
          <p class="field-help">En el panel, la vista sigue al archivo seleccionado mientras te mueves con las flechas. Su borde izquierdo se arrastra para cambiar el ancho.</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Dónde se guardan</h2><p>Para conversiones y PDF.</p></div>
        <div class="stack">
          ${raw(segmentedHTML("dest_mode", DEST, s.dest_mode))}
          ${s.dest_mode === "folder" ? raw(html`<div class="status-line"><button class="btn sm" data-act="pick-dest">Elegir carpeta</button><span class="field-help">${s.dest_folder || "Ninguna elegida"}</span></div>`) : ""}
          <label class="switch"><span>Abrir la carpeta al terminar</span><input type="checkbox" data-setting="open_when_done" ${raw(s.open_when_done ? "checked" : "")}></label>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Archivos con el mismo nombre</h2><p>Al convertir archivos o guardar PDF.</p></div>
        <div class="stack">
          <label class="switch"><span>Reemplazar archivos existentes</span><input type="checkbox" data-setting="overwrite" ${raw(s.overwrite ? "checked" : "")}></label>
          <p class="field-help">Si lo desactivas, se añade (1), (2)… al nombre. El archivo original siempre se conserva. Las carpetas de resultados se crean con un nombre nuevo.</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Windows</h2><p>Acceso directo en el Escritorio y el menú Inicio, y «Abrir con Navaja» en el clic derecho del Explorador. Solo toca tu usuario.</p></div>
        <div class="stack">${raw(shellHTML())}</div>
      </section>
      <section class="settings-section">
        <div><h2>Abrir con doble clic</h2><p>Para que audios, fotos y PDF se abran en Navaja. Windows no deja que un programa se elija solo: se hace en Configuración, tipo por tipo.</p></div>
        <div class="stack">${raw(playerHTML())}</div>
      </section>
      <section class="settings-section">
        <div><h2>Motores</h2><p>Programas y librerías que hacen el trabajo, todos en este ordenador.</p></div>
        <div>${raw(enginesHTML())}</div>
      </section>
    </div>`;
}

function shellHTML() {
  if (!shell) return html`<p class="field-help">Comprobando…</p>`;
  const line = (ok, text) => html`<div class="status-line"><span class="dot${ok ? "" : " idle"}"></span>${text}</div>`;
  const installed = shell.shortcuts && shell.menu;
  const manager = shell.file_manager ? `«Mostrar en la carpeta» abre ${shell.file_manager}` : "«Mostrar en la carpeta» abre el Explorador de Windows";
  return html`<div>${raw(line(shell.shortcuts, shell.shortcuts ? "Accesos directos creados" : "Sin accesos directos"))}${raw(line(shell.menu, shell.menu ? "En el menú del clic derecho" : "Fuera del menú del clic derecho"))}${raw(line(true, manager))}</div>
    <button class="btn" data-act="${installed ? "uninstall" : "install"}">${installed ? "Quitar de Windows" : "Integrar con Windows"}</button>`;
}

function playerHTML() {
  if (!shell) return html`<p class="field-help">Comprobando…</p>`;
  const line = (ok, text) => html`<div class="status-line"><span class="dot${ok ? "" : " idle"}"></span>${text}</div>`;
  return html`<div>${raw(line(shell.player, shell.player ? "En «Abrir con» de audios (MP3, M4A, FLAC…) e imágenes (JPG, PNG, HEIC…)" : "Fuera de «Abrir con»"))}${raw(line(shell.default_player, shell.default_player ? "Los MP3 se abren en Navaja" : "Los MP3 se abren con otro programa"))}</div>
    <button class="btn" data-act="default-player">${shell.default_player ? "Revisar en Configuración" : "Elegir Navaja en Configuración"}</button>`;
}

function enginesHTML() {
  if (!engines) return html`<p class="field-help">Comprobando…</p>`;
  const rows = engines.map((e) => html`<tr><td><span class="dot${e.ok ? "" : " off"}"></span></td><td><div class="n">${e.name}</div><div class="r">${e.role}</div></td><td class="d">${e.detail}</td></tr>`);
  const failed = Object.entries(state.catalog.failed ?? {}).map(([k, v]) => html`<tr><td><span class="dot off"></span></td><td><div class="n">Motor ${k}</div><div class="r">No se ha cargado</div></td><td class="d">${v}</td></tr>`);
  return html`<table class="engines">${raw([...rows, ...failed].join(""))}</table>`;
}

async function onClick(e) {
  const theme = e.target.closest("[data-seg='theme']");
  if (theme) {
    applyTheme(theme.dataset.value); // primero se ve, luego se guarda
    await saveSettings({ theme: theme.dataset.value });
    return render();
  }
  const ql = e.target.closest("[data-seg='quicklook'], [data-seg='pct_style'], [data-seg='flow_layout'], [data-seg='flow_sweep']");
  if (ql) {
    await saveSettings({ [ql.dataset.seg]: ql.dataset.value });
    return render();
  }
  const seg = e.target.closest("[data-seg='dest_mode']");
  if (seg) {
    await saveSettings({ dest_mode: seg.dataset.value });
    if (seg.dataset.value === "folder" && !state.settings.dest_folder) await pickDest();
    return render();
  }
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  switch (btn.dataset.act) {
    case "pick-dest": await pickDest(); return render();
    case "install":
    case "uninstall":
      shell = await api.windows_integration(btn.dataset.act);
      toast(btn.dataset.act === "install" ? "Navaja ya está en el Escritorio, el menú Inicio y el clic derecho." : "Navaja se ha quitado de Windows.");
      return render();
    case "default-player":
      shell = await api.windows_integration("default_apps");
      toast("En Configuración, elige Navaja para cada tipo que quieras abrir con ella (.mp3, .jpg, .heic…).", { timeout: 9000 });
      return render();
  }
}

async function pickDest() {
  const folder = await api.pick_folder(state.settings.dest_folder || "");
  if (folder) await saveSettings({ dest_folder: folder });
}

function onChange(e) {
  const el = e.target.closest("[data-setting]");
  if (!el) return;
  if (el.dataset.setting === "tips") setTipsEnabled(el.checked);
  saveSettings({ [el.dataset.setting]: el.checked });
}
