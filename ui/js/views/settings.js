import { plural, t } from "../i18n.js";
// Vista Ajustes: apariencia, destino, integración con Windows y estado de los motores.
import { api, emit, on } from "../api.js";
import { segmentedHTML } from "../controls.js";
import { saveSettings, state } from "../state.js";
import { THEMES, applyTheme } from "../theme.js";
import { setTipsEnabled } from "../tips.js";
import { html, raw, toast } from "../util.js";

const DEST = [["ask", t("destination.ask")], ["same", t("destination.original")], ["folder", t("destination.fixed")]];

const SCOPES = [["user", t("remote.myFolders")], ["all", t("remote.allPc")]];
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
    if (msg?.paired) toast(t("remote.pairedNotice", { device: msg.paired }));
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
    <header class="view-head"><h1>${t("settings")}</h1></header>
    <div class="settings">
      <section class="settings-section">
        <div><h2>${t("settings.appearance")}</h2><p>${t("settings.appearanceHelp")}</p></div>
        <div class="stack">${raw(segmentedHTML("theme", THEMES, s.theme ?? "negro"))}
          <label class="field-label"><span>${t("settings.language")}</span>
            <select class="input" data-language>
              <option value="auto" ${raw(s.lang === "auto" ? "selected" : "")}>${t("settings.languageAuto")}</option>
              <option value="es" ${raw(s.lang === "es" ? "selected" : "")}>${t("settings.languageEs")}</option>
              <option value="en" ${raw(s.lang === "en" ? "selected" : "")}>${t("settings.languageEn")}</option>
            </select>
          </label>
          <label class="switch"><span>${t("settings.tooltips")}</span><input type="checkbox" data-setting="tips" ${raw(s.tips ? "checked" : "")}></label>
          <p class="field-help">${t("settings.tooltipsHelp")}</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>${t("settings.saveLocation")}</h2><p>${t("settings.saveLocationHelp")}</p></div>
        <div class="stack">
          ${raw(segmentedHTML("dest_mode", DEST, s.dest_mode))}
          ${s.dest_mode === "folder" ? raw(html`<div class="status-line"><button class="btn sm" data-act="pick-dest">${t("chooseFolder")}</button><span class="field-help">${s.dest_folder || t("destination.none")}</span></div>`) : ""}
          <label class="switch"><span>${t("settings.openWhenDone")}</span><input type="checkbox" data-setting="open_when_done" ${raw(s.open_when_done ? "checked" : "")}></label>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>${t("settings.duplicates")}</h2><p>${t("settings.duplicatesHelp")}</p></div>
        <div class="stack">
          <label class="switch"><span>${t("settings.overwrite")}</span><input type="checkbox" data-setting="overwrite" ${raw(s.overwrite ? "checked" : "")}></label>
          <p class="field-help">${t("settings.overwriteHelp")}</p>
        </div>
      </section>
      <section class="settings-section">
        <div><h2>${t("remote.access")}</h2><p>${t("remote.accessHelp")}</p></div>
        <div class="stack">${raw(remoteHTML())}</div>
      </section>
      ${store ? "" : raw(html`      <section class="settings-section">
        <div><h2>${t("settings.contextMenu")}</h2><p>${t("settings.contextMenuHelp")}</p></div>
        <div class="stack">${raw(shellHTML())}</div>
      </section>`)}
      ${store ? "" : raw(html`      <section class="settings-section" id="licencia">
        <div><h2>${t("license")}</h2><p>${t("license.help")}</p></div>
        <div class="stack">${raw(licenseHTML())}</div>
      </section>`)}
      <section class="settings-section">
        <div><h2>${t("version")}</h2><p>${store ? t("update.storeHelp") : t("update.help")}</p></div>
        <div class="stack">${raw(updatesHTML())}</div>
      </section>
      <section class="settings-section">
        <div><h2>${t("engines")}</h2><p>${t("engines.help")}</p></div>
        <div>${raw(enginesHTML())}</div>
      </section>
    </div>`;
  schedulePairRefresh();
}

const line = (state, text) => html`<div class="status-line"><span class="dot${state === true ? "" : state === false ? " off" : " idle"}"></span>${text}</div>`;

function ago(epoch) {
  if (!epoch) return t("never");
  const s = Date.now() / 1000 - epoch;
  if (s < 90) return t("justNow");
  if (s < 3600) return t("time.minutesAgo", { minutes: Math.round(s / 60) });
  if (s < 86400) return t("time.hoursAgo", { hours: Math.round(s / 3600) });
  return t("time.daysAgo", { days: plural("count.days", Math.round(s / 86400)) });
}

function remoteHTML() {
  const r = remote;
  if (!r) return html`<p class="field-help">${t("checking")}</p>`;
  const sw = html`<label class="switch"><span>${t("remote.enable")}</span><input type="checkbox" data-remote-enable ${raw(r.enabled ? "checked" : "")}></label>`;
  if (!r.enabled) return sw;
  const ts = r.tailscale || {};
  const rows = [];
  rows.push(r.running ? line(true, t("remote.listening")) : line(false, r.error || t("remote.serverStopped")));
  let tsBlock = "";
  if (!ts.installed) {
    rows.push(line(false, t("remote.tailscaleMissing")));
    tsBlock = html`<p class="field-help">${t("remote.tailscaleInstallHelp")}</p>
      <div class="rm-row"><button class="btn" data-url="https://tailscale.com/download">${t("remote.tailscaleDownload")}</button><button class="btn ghost" data-url="${GUIDE_URL}">${t("viewGuide")}</button></div>`;
  } else if (!ts.running) {
    rows.push(line(false, t("remote.tailscaleDisconnected")));
    tsBlock = html`<p class="field-help">${t("remote.tailscaleConnectHelp")}</p>`;
  } else if (!ts.serving) {
    rows.push(line(null, t("remote.tailscaleConnected", { host: ts.dns || t("thisPc") })));
    tsBlock = html`<p class="field-help">${t("remote.tailscalePublishHelp")}</p>
      <div class="rm-row"><button class="btn primary" data-act="ts-serve" ${raw(busy ? "disabled" : "")}>${busy === "ts-serve" ? t("remote.publishing") : t("remote.publish")}</button></div>`;
  } else {
    rows.push(line(true, t("remote.published")));
    if (r.funnel) rows.push(line(false, t("remote.funnelWarning")));
    tsBlock = html`<div class="rm-url"><code>${ts.url}</code></div>
      <div class="rm-row"><button class="btn sm ghost" data-act="ts-unserve" ${raw(busy ? "disabled" : "")}>${t("remote.unpublish")}</button></div>`;
  }
  return html`${raw(sw)}<div>${raw(rows.join(""))}</div>${raw(tsBlock)}${raw(ts.serving ? pairHTML(r) : "")}${raw(devicesHTML(r))}
    <div class="rm-sub"><div class="field-label">${t("remote.visibleFolders")}</div>${raw(segmentedHTML("remote_scope", SCOPES, r.scope))}
    <p class="field-help">${t("remote.visibleFoldersHelp", { inbox: r.inbox, outbox: r.outbox, days: r.keep_days })}</p></div>`;
}

function pairHTML(r) {
  const p = r.pairing;
  if (!p) {
    return html`<div class="rm-sub"><button class="btn" data-act="pair">${t("remote.pair")}</button>
      <p class="field-help">${t("remote.pairHelp")}</p></div>`;
  }
  const mins = Math.max(1, Math.ceil((p.expires - Date.now() / 1000) / 60));
  return html`<div class="rm-pair">
      ${p.qr ? raw(html`<div class="rm-qr">${raw(p.qr)}</div>`) : ""}
      <div class="rm-pair-text">
        <p>${t("remote.pairInstructions", { url: r.tailscale.url })}</p>
        <div class="rm-code" aria-label="${t("code")}">${p.code.slice(0, 3)} ${p.code.slice(3)}</div>
        <p class="field-help">${plural("remote.expires", mins)}</p>
        <button class="btn sm ghost" data-act="pair-cancel">${t("cancel")}</button>
      </div>
    </div>`;
}

function devicesHTML(r) {
  if (!r.devices?.length) return "";
  const rows = r.devices.map((d) => html`<div class="rm-device"><div><div class="n">${d.name}</div><div class="field-help">${t("remote.lastUsed", { paired: ago(d.created), used: ago(d.last_seen) })}</div></div>
    <button class="btn sm ghost danger" data-revoke="${d.id}">${t("remove")}</button></div>`);
  return html`<div class="rm-sub"><div class="field-label">${t("remote.devices")}</div><div class="rm-devices">${raw(rows.join(""))}</div></div>`;
}

function licenseHTML() {
  if (!lic) return html`<p class="field-help">${t("checking")}</p>`;
  if (lic.valid) {
    const seats = lic.limit ? ` · ${t("license.seats", { used: lic.activations ?? 1, limit: lic.limit })}` : "";
    return html`<div>${raw(line(true, lic.name ? t("license.activeFor", { name: lic.name }) : t("license.active")))}</div>
      <p class="field-help">${lic.product || "Navaja"} · ${t("license.keyHint", { key: lic.key_hint })}${seats}${lic.email ? ` · ${lic.email}` : ""}</p>
      <div class="rm-row"><button class="btn sm ghost" data-act="license-off" ${raw(busy ? "disabled" : "")}>${t("license.release")}</button></div>
      <p class="field-help">${t("license.releaseHelp")}</p>`;
  }
  const status = lic.state === "invalid" ? line(false, lic.error || t("license.inactive")) : line(null, t("license.trial", { days: plural("count.days", lic.days) }));
  return html`<div>${raw(status)}</div>
    <div class="rm-row"><input class="input mono rm-key" data-license-key aria-label="${t("license.key")}" placeholder="${t("license.key")}" spellcheck="false" autocomplete="off">
      <button class="btn" data-act="license-on" ${raw(busy ? "disabled" : "")}>${busy === "license-on" ? t("license.activating") : t("license.activate")}</button></div>
    <div class="rm-row"><button class="btn primary" data-url="${lic.store}">${t("license.purchase")}</button></div>`;
}

function updatesHTML() {
  const info = state.appInfo || {};
  if (info.store_edition) {
    return html`<div>${raw(line(true, `${info.name || "Navaja"} ${info.version || ""} · Microsoft Store`))}</div>
      <p class="field-help">${t("source.license")} <a href="#" data-url="${info.repo || ""}">${t("source.view")}</a></p>`;
  }
  const s = state.settings;
  let status = line(null, t("checking"));
  if (upd) {
    if (upd.available) status = line(true, t("update.available", { version: upd.latest.version }));
    else if (upd.reachable) status = line(true, t("update.current", { version: upd.current }));
    else status = line(null, t("update.unreachable", { version: upd.current }));
  }
  const dl = upd?.available ? html`<button class="btn primary" data-url="${upd.latest.setup || upd.latest.url}">${t("update.downloadVersion", { version: upd.latest.version })}</button>` : "";
  return html`<label class="switch"><span>${t("update.check")}</span><input type="checkbox" data-setting="check_updates" ${raw(s.check_updates !== false ? "checked" : "")}></label>
    <div>${raw(status)}</div>
    <div class="rm-row">${raw(dl)}<button class="btn sm ghost" data-act="update-now" ${raw(busy ? "disabled" : "")}>${t("update.checkNow")}</button></div>
    <p class="field-help">${info.name || "Navaja"} ${info.version || ""} ${t("source.note")} <a href="#" data-url="${info.repo || ""}">${t("source.view")}</a></p>`;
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
    toast(t("license.activated"));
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
  if (!shell) return html`<p class="field-help">${t("checking")}</p>`;
  return html`<div>${raw(line(shell.menu ? true : null, shell.menu ? t("settings.menuOn") : t("settings.menuOff")))}</div>
    <button class="btn" data-act="${shell.menu ? "uninstall" : "install"}">${shell.menu ? t("settings.menuRemove") : t("settings.menuAdd")}</button>`;
}

function enginesHTML() {
  if (!engines) return html`<p class="field-help">${t("checking")}</p>`;
  const rows = engines.map((e) => html`<tr><td><span class="dot${e.ok ? "" : " off"}"></span></td><td><div class="n">${e.name}</div><div class="r">${e.role}</div></td><td class="d">${e.detail}</td></tr>`);
  const failed = Object.entries(state.catalog.failed ?? {}).map(([k, v]) => html`<tr><td><span class="dot off"></span></td><td><div class="n">${t("engine")} ${k}</div><div class="r">${t("engine.failed")}</div></td><td class="d">${v}</td></tr>`);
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
    toast(t("remote.revoked"));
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
        toast(res.warning || t("license.released"), { error: Boolean(res.warning), timeout: 9000 });
      });
    case "update-now":
      return runBusy("update-now", async () => {
        upd = await api.update_check(true);
      });
    case "pick-dest": await pickDest(); return render();
    case "install":
    case "uninstall":
      shell = await api.windows_integration(btn.dataset.act);
      toast(btn.dataset.act === "install" ? t("settings.menuAdded") : t("settings.menuRemoved"));
      return render();
  }
}

async function pickDest() {
  const folder = await api.pick_folder(state.settings.dest_folder || "");
  if (folder) await saveSettings({ dest_folder: folder });
}

async function onChange(e) {
  if (e.target.matches("[data-language]")) {
    try {
      await saveSettings({ lang: e.target.value });
      sessionStorage.setItem("nv-language-view", "settings");
      location.reload();
    } catch {
      render();
      toast(t("settings.languageError"), { error: true });
    }
    return;
  }
  if (e.target.matches("[data-remote-enable]")) {
    remote = await api.remote_enable(e.target.checked);
    return render();
  }
  const el = e.target.closest("[data-setting]");
  if (!el) return;
  if (el.dataset.setting === "tips") setTipsEnabled(el.checked);
  saveSettings({ [el.dataset.setting]: el.checked });
}
