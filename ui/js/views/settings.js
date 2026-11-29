// Vista Ajustes: apariencia, destino, integración con Windows y estado de los motores.
import { api, emit, on } from "../api.js";
import { segmentedHTML } from "../controls.js";
import { saveSettings, state } from "../state.js";
import { THEMES, applyTheme } from "../theme.js";
import { setTipsEnabled } from "../tips.js";
import { html, plural, raw, toast } from "../util.js";

const DEST = [["ask", "Preguntar cada vez"], ["same", "Junto al original"], ["folder", "Carpeta fija"]];

const SCOPES = [["user", "Solo mis carpetas"], ["all", "Todo el PC"]];
const GUIDE_URL = "https://navajaapp.com/movil.html";

let root;
let engines = null;
let shell = null;
let remote = null; // navaja/remote.py: estado del acceso desde el móvil
let lic = null; // licencia
let upd = null; // última versión publicada
let busy = ""; // botón que espera respuesta (no se puede pulsar dos veces)
let pairTimer = 0;
let visible = false;

export function mount(el) {
  root = el;
  root.addEventListener("click", onClick);
  root.addEventListener("change", onChange);
  root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("[data-license-key]")) activateLicense();
  });
  on("remote", async (msg) => {
    if (msg?.paired) toast(`${msg.paired} ya está vinculado.`);
    if (visible) { remote = await api.remote_status(); render(); }
  });
}

export async function onShow() {
  visible = true;
  render();
  // Cada sección por su lado: si una falla (p. ej. Windows no responde), las demás se pintan igual.
  const load = (call, set) => call.then((v) => { set(v); render(); }, (e) => console.warn(e));
  await Promise.all([
    load(api.remote_status(), (v) => { remote = v; }),
    load(api.license_status(), (v) => { lic = v; }),
    load(api.windows_integration("status"), (v) => { shell = v; }),
    load(api.tools_status(), (v) => { engines = v; }),
    load(api.update_check(false), (v) => { upd = v; }),
  ]);
}

export function onHide() {
  visible = false;
  clearInterval(pairTimer);
  pairTimer = 0;
}

function render() {
  const s = state.settings;
  const store = Boolean(state.appInfo?.store_edition); // Microsoft Store: compra y actualizaciones las lleva Microsoft
  root.innerHTML = html`
    <header class="view-head"><h1>Ajustes</h1></header>
    <div class="settings">
      <section class="settings-section">
        <div><h2>Apariencia</h2><p>Colores de toda la app.</p></div>
        <div class="stack">${raw(segmentedHTML("theme", THEMES, s.theme ?? "negro"))}
          <label class="switch"><span>Ayudas al pasar el ratón</span><input type="checkbox" data-setting="tips" ${raw(s.tips ? "checked" : "")}></label>
          <p class="field-help">Un globo pequeño que explica cada botón y su atajo.</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Dónde se guardan</h2><p>Los resultados de las conversiones y de los PDF.</p></div>
        <div class="stack">
          ${raw(segmentedHTML("dest_mode", DEST, s.dest_mode))}
          ${s.dest_mode === "folder" ? raw(html`<div class="status-line"><button class="btn sm" data-act="pick-dest">Elegir carpeta</button><span class="field-help">${s.dest_folder || "Ninguna elegida"}</span></div>`) : ""}
          <label class="switch"><span>Abrir la carpeta al terminar</span><input type="checkbox" data-setting="open_when_done" ${raw(s.open_when_done ? "checked" : "")}></label>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Archivos con el mismo nombre</h2><p>Si ya existe un archivo con el nombre del resultado.</p></div>
        <div class="stack">
          <label class="switch"><span>Reemplazar archivos existentes</span><input type="checkbox" data-setting="overwrite" ${raw(s.overwrite ? "checked" : "")}></label>
          <p class="field-help">Si lo desactivas, se añade (1), (2)… al nombre. El archivo original siempre se conserva.</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>Acceso desde el móvil</h2><p>Sube fotos, vídeos o PDF desde el teléfono y conviértelos en este PC, o baja al móvil lo que tengas aquí. Va por Tailscale, una red privada entre tus dispositivos: los archivos no pasan por ningún servidor.</p></div>
        <div class="stack">${raw(remoteHTML())}</div>
      </section>
      ${store ? "" : raw(html`      <section class="settings-section">
        <div><h2>Clic derecho</h2><p>«Convertir con Navaja» en el menú del clic derecho del Explorador, para archivos y carpetas. Solo toca tu usuario.</p></div>
        <div class="stack">${raw(shellHTML())}</div>
      </section>`)}
      ${store ? "" : raw(html`      <section class="settings-section" id="licencia">
        <div><h2>Licencia</h2><p>Navaja funciona entera sin licencia. Comprarla paga el desarrollo, quita el recordatorio y da las actualizaciones de la versión 1 en hasta tres ordenadores.</p></div>
        <div class="stack">${raw(licenseHTML())}</div>
      </section>`)}
      <section class="settings-section">
        <div><h2>Versión</h2><p>${store ? "Navaja se actualiza sola desde Microsoft Store." : "Una vez al día Navaja mira en GitHub si hay una versión nueva. No envía nada tuyo."}</p></div>
        <div class="stack">${raw(updatesHTML())}</div>
      </section>
      <section class="settings-section">
        <div><h2>Motores</h2><p>Programas y librerías que hacen el trabajo, todos en este ordenador.</p></div>
        <div>${raw(enginesHTML())}</div>
      </section>
    </div>`;
  schedulePairRefresh();
}

const line = (state, text) => html`<div class="status-line"><span class="dot${state === true ? "" : state === false ? " off" : " idle"}"></span>${text}</div>`;

function ago(epoch) {
  if (!epoch) return "nunca";
  const s = Date.now() / 1000 - epoch;
  if (s < 90) return "ahora mismo";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${plural(Math.round(s / 86400), "día", "días")}`;
}

function remoteHTML() {
  const r = remote;
  if (!r) return html`<p class="field-help">Comprobando…</p>`;
  const sw = html`<label class="switch"><span>Activar el acceso desde el móvil</span><input type="checkbox" data-remote-enable ${raw(r.enabled ? "checked" : "")}></label>`;
  if (!r.enabled) return sw;
  const ts = r.tailscale || {};
  const rows = [];
  rows.push(r.running ? line(true, "Navaja escucha en este PC") : line(false, r.error || "El servidor no ha arrancado"));
  let tsBlock = "";
  if (!ts.installed) {
    rows.push(line(false, "Tailscale no está instalado en este PC"));
    tsBlock = html`<p class="field-help">Instálalo aquí y en el móvil, con la misma cuenta. Es gratis para uso personal.</p>
      <div class="rm-row"><button class="btn" data-url="https://tailscale.com/download">Descargar Tailscale</button><button class="btn ghost" data-url="${GUIDE_URL}">Ver la guía</button></div>`;
  } else if (!ts.running) {
    rows.push(line(false, "Tailscale está instalado, pero no conectado"));
    tsBlock = html`<p class="field-help">Ábrelo desde la bandeja del sistema e inicia sesión. Luego vuelve aquí.</p>`;
  } else if (!ts.serving) {
    rows.push(line(null, `Tailscale conectado como ${ts.dns || "este PC"}`));
    tsBlock = html`<p class="field-help">Publicar hace que la web de Navaja se vea desde tus dispositivos de Tailscale, con HTTPS. Nadie más la ve.</p>
      <div class="rm-row"><button class="btn primary" data-act="ts-serve" ${raw(busy ? "disabled" : "")}>${busy === "ts-serve" ? "Publicando…" : "Publicar en Tailscale"}</button></div>`;
  } else {
    rows.push(line(true, "Publicada en tu red de Tailscale"));
    if (r.funnel) rows.push(line(false, "Ojo: Tailscale Funnel la publica también en internet. Navaja rechaza esas visitas, pero desactiva Funnel para este puerto."));
    tsBlock = html`<div class="rm-url"><code>${ts.url}</code></div>
      <div class="rm-row"><button class="btn sm ghost" data-act="ts-unserve" ${raw(busy ? "disabled" : "")}>Dejar de publicar</button></div>`;
  }
  return html`${raw(sw)}<div>${raw(rows.join(""))}</div>${raw(tsBlock)}${raw(ts.serving ? pairHTML(r) : "")}${raw(devicesHTML(r))}
    <div class="rm-sub"><div class="field-label">Qué se ve desde el móvil</div>${raw(segmentedHTML("remote_scope", SCOPES, r.scope))}
    <p class="field-help">Con «Solo mis carpetas»: Escritorio, Descargas, Documentos, Imágenes, Música, Vídeos y OneDrive. Lo que llega del móvil se guarda en «Descargas\\${state.appInfo?.name || "Navaja"}\\Desde el móvil» y los resultados en «Para el móvil»; pasados ${r.keep_days} días van a la Papelera.</p></div>`;
}

function pairHTML(r) {
  const p = r.pairing;
  if (!p) {
    return html`<div class="rm-sub"><button class="btn" data-act="pair">Vincular un móvil</button>
      <p class="field-help">Te dará un código QR y un código de 6 cifras. Valen 10 minutos y una sola vez.</p></div>`;
  }
  const mins = Math.max(1, Math.ceil((p.expires - Date.now() / 1000) / 60));
  return html`<div class="rm-pair">
      ${p.qr ? raw(html`<div class="rm-qr">${raw(p.qr)}</div>`) : ""}
      <div class="rm-pair-text">
        <p>Escanea el código con la cámara del móvil, o abre <code>${r.tailscale.url}</code> y escribe:</p>
        <div class="rm-code" aria-label="Código">${p.code.slice(0, 3)} ${p.code.slice(3)}</div>
        <p class="field-help">Caduca en ${plural(mins, "minuto", "minutos")}.</p>
        <button class="btn sm ghost" data-act="pair-cancel">Cancelar</button>
      </div>
    </div>`;
}

function devicesHTML(r) {
  if (!r.devices?.length) return "";
  const rows = r.devices.map((d) => html`<div class="rm-device"><div><div class="n">${d.name}</div><div class="field-help">Vinculado ${ago(d.created)} · usado ${ago(d.last_seen)}</div></div>
    <button class="btn sm ghost danger" data-revoke="${d.id}">Quitar</button></div>`);
  return html`<div class="rm-sub"><div class="field-label">Móviles vinculados</div><div class="rm-devices">${raw(rows.join(""))}</div></div>`;
}

function licenseHTML() {
  if (!lic) return html`<p class="field-help">Comprobando…</p>`;
  if (lic.valid) {
    const seats = lic.limit ? html` · ${lic.activations ?? 1} de ${lic.limit} equipos` : "";
    return html`<div>${raw(line(true, `Activada${lic.name ? ` para ${lic.name}` : ""}`))}</div>
      <p class="field-help">${lic.product || "Navaja"} · clave ${lic.key_hint}${raw(seats)}${lic.email ? ` · ${lic.email}` : ""}</p>
      <div class="rm-row"><button class="btn sm ghost" data-act="license-off" ${raw(busy ? "disabled" : "")}>Liberar este equipo</button></div>
      <p class="field-help">Libéralo antes de pasar la licencia a otro ordenador.</p>`;
  }
  const status = lic.state === "invalid" ? line(false, lic.error || "La licencia ya no está activa") : line(null, `Sin licencia · ${plural(lic.days, "día", "días")} de uso`);
  return html`<div>${raw(status)}</div>
    <div class="rm-row"><input class="input mono rm-key" data-license-key placeholder="Clave de licencia" spellcheck="false" autocomplete="off">
      <button class="btn" data-act="license-on" ${raw(busy ? "disabled" : "")}>${busy === "license-on" ? "Activando…" : "Activar"}</button></div>
    <div class="rm-row"><button class="btn primary" data-url="${lic.store}">Comprar Navaja</button></div>`;
}

function updatesHTML() {
  const info = state.appInfo || {};
  if (info.store_edition) {
    return html`<div>${raw(line(true, `${info.name || "Navaja"} ${info.version || ""} · Microsoft Store`))}</div>
      <p class="field-help">Software libre (AGPL-3.0). <a href="#" data-url="${info.repo || ""}">Ver el código</a></p>`;
  }
  const s = state.settings;
  let status = line(null, "Comprobando…");
  if (upd) {
    if (upd.available) status = line(true, `Hay una versión nueva: ${upd.latest.version}`);
    else if (upd.reachable) status = line(true, `Tienes la última (${upd.current})`);
    else status = line(null, `Versión ${upd.current}. No se ha podido comprobar si hay otra.`);
  }
  const dl = upd?.available ? html`<button class="btn primary" data-url="${upd.latest.setup || upd.latest.url}">Descargar la ${upd.latest.version}</button>` : "";
  return html`<label class="switch"><span>Buscar actualizaciones</span><input type="checkbox" data-setting="check_updates" ${raw(s.check_updates !== false ? "checked" : "")}></label>
    <div>${raw(status)}</div>
    <div class="rm-row">${raw(dl)}<button class="btn sm ghost" data-act="update-now" ${raw(busy ? "disabled" : "")}>Buscar ahora</button></div>
    <p class="field-help">${info.name || "Navaja"} ${info.version || ""} es software libre (AGPL-3.0). <a href="#" data-url="${info.repo || ""}">Ver el código</a></p>`;
}

function schedulePairRefresh() {
  const pairing = visible && remote?.pairing;
  if (pairing && !pairTimer) {
    // El código caduca: se repinta la cuenta atrás y, si ya ha caducado, desaparece.
    pairTimer = setInterval(async () => {
      remote = await api.remote_status();
      render();
    }, 20000);
  } else if (!pairing && pairTimer) {
    clearInterval(pairTimer);
    pairTimer = 0;
  }
}

async function activateLicense() {
  const input = root.querySelector("[data-license-key]");
  const key = input?.value.trim();
  if (!key) return input?.focus();
  busy = "license-on";
  render();
  const res = await api.license_activate(key);
  busy = "";
  if (res.ok) {
    lic = res.status;
    toast("Licencia activada. Gracias por apoyar Navaja.");
    emit("license", lic);
  } else {
    toast(res.error, { error: true, timeout: 9000 });
  }
  render();
  if (!res.ok) {
    const again = root.querySelector("[data-license-key]");
    if (again) { again.value = key; again.focus(); }
  }
}

async function runBusy(name, fn) {
  busy = name;
  render();
  try {
    await fn();
  } finally {
    busy = "";
    render();
  }
}

function shellHTML() {
  if (!shell) return html`<p class="field-help">Comprobando…</p>`;
  return html`<div>${raw(line(shell.menu ? true : null, shell.menu ? "En el menú del clic derecho" : "Fuera del menú del clic derecho"))}</div>
    <button class="btn" data-act="${shell.menu ? "uninstall" : "install"}">${shell.menu ? "Quitar del clic derecho" : "Añadir al clic derecho"}</button>`;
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
  const seg = e.target.closest("[data-seg='dest_mode']");
  if (seg) {
    await saveSettings({ dest_mode: seg.dataset.value });
    if (seg.dataset.value === "folder" && !state.settings.dest_folder) await pickDest();
    return render();
  }
  const link = e.target.closest("[data-url]");
  if (link) {
    e.preventDefault();
    if (link.dataset.url) api.open_url(link.dataset.url);
    return;
  }
  const scope = e.target.closest("[data-seg='remote_scope']");
  if (scope) {
    remote = await api.remote_scope(scope.dataset.value);
    return render();
  }
  const revoke = e.target.closest("[data-revoke]");
  if (revoke) {
    remote = await api.remote_revoke(revoke.dataset.revoke);
    toast("Ese móvil ya no puede entrar. Para volver a usarlo, vincúlalo otra vez.");
    return render();
  }
  const btn = e.target.closest("[data-act]");
  if (!btn || btn.disabled) return;
  switch (btn.dataset.act) {
    case "ts-serve":
    case "ts-unserve":
      return runBusy(btn.dataset.act, async () => {
        const res = await api.remote_tailscale(btn.dataset.act === "ts-serve");
        remote = res.status;
        if (!res.ok) toast(res.error + (res.detail ? ` (${res.detail})` : ""), { error: true, timeout: 12000 });
      });
    case "pair":
      remote = await api.remote_pair();
      return render();
    case "pair-cancel":
      remote = await api.remote_pair_cancel();
      return render();
    case "license-on":
      return activateLicense();
    case "license-off":
      return runBusy("license-off", async () => {
        const res = await api.license_deactivate();
        lic = res.status;
        emit("license", lic);
        toast(res.warning || "Este equipo ha quedado libre. Puedes activar la clave en otro.", { error: Boolean(res.warning), timeout: 9000 });
      });
    case "update-now":
      return runBusy("update-now", async () => {
        upd = await api.update_check(true);
      });
    case "pick-dest": await pickDest(); return render();
    case "install":
    case "uninstall":
      shell = await api.windows_integration(btn.dataset.act);
      toast(btn.dataset.act === "install" ? "Listo: «Convertir con Navaja» ya está en el clic derecho." : "Quitado del clic derecho.");
      return render();
  }
}

async function pickDest() {
  const folder = await api.pick_folder(state.settings.dest_folder || "");
  if (folder) await saveSettings({ dest_folder: folder });
}

async function onChange(e) {
  if (e.target.matches("[data-remote-enable]")) {
    remote = await api.remote_enable(e.target.checked);
    return render();
  }
  const el = e.target.closest("[data-setting]");
  if (!el) return;
  if (el.dataset.setting === "tips") setTipsEnabled(el.checked);
  saveSettings({ [el.dataset.setting]: el.checked });
}
