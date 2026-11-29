import { number, t } from "./i18n.js";
// Pinta las opciones de una operación (las define Python en registry.Option) y lee sus valores.
import { html, raw } from "./util.js";

export function visibleOptions(op, target) {
  return (op?.options ?? []).filter((o) => !o.targets || (target && o.targets.includes(target)));
}

export function defaults(op) {
  return Object.fromEntries((op?.options ?? []).map((o) => [o.id, o.default]));
}

function segmentedFits(choices) {
  return choices.length <= 4 && choices.reduce((n, [, label]) => n + label.length, 0) <= 30;
}

export function optionHTML(o, value, scope) {
  const attrs = `data-scope="${scope}" data-opt="${o.id}"`;
  const help = o.help ? html`<p class="field-help">${o.help}</p>` : "";
  switch (o.type) {
    case "bool":
      return html`<div class="field"><label class="switch"><span>${o.label}</span><input type="checkbox" ${raw(attrs)} ${raw(value ? "checked" : "")}></label>${raw(help)}</div>`;
    case "int":
    case "float": {
      const min = o.min ?? 0;
      const max = o.max ?? 100;
      const fill = ((Number(value) - min) / (max - min)) * 100;
      return html`<div class="field"><div class="field-label"><span>${o.label}</span><span class="field-value" data-readout="${o.id}">${number(value)}${o.unit ? " " + o.unit : ""}</span></div>
        <input class="range" type="range" aria-label="${o.label}" min="${min}" max="${max}" step="${o.step ?? 1}" value="${value}" style="--fill:${fill}%" ${raw(attrs)} data-unit="${o.unit ?? ""}">${raw(help)}</div>`;
    }
    case "choice": {
      const choices = o.choices ?? [];
      if (segmentedFits(choices)) {
        const buttons = choices.map(([v, label]) => html`<button type="button" ${raw(attrs)} data-value="${v}" aria-pressed="${String(v) === String(value)}">${label}</button>`);
        return html`<div class="field"><div class="field-label"><span>${o.label}</span></div><div class="segmented" role="group" aria-label="${o.label}">${raw(buttons.join(""))}</div>${raw(help)}</div>`;
      }
      const options = choices.map(([v, label]) => html`<option value="${v}" ${raw(String(v) === String(value) ? "selected" : "")}>${label}</option>`);
      return html`<div class="field"><div class="field-label"><span>${o.label}</span></div><select class="select" aria-label="${o.label}" ${raw(attrs)}>${raw(options.join(""))}</select>${raw(help)}</div>`;
    }
    default: {
      const type = o.id === "password" ? "password" : "text";
      const placeholder = o.type === "pages" ? t("allPages") : "";
      return html`<div class="field"><div class="field-label"><span>${o.label}</span></div><input class="input" type="${type}" aria-label="${o.label}" value="${value ?? ""}" placeholder="${placeholder}" spellcheck="false" ${raw(attrs)}>${raw(help)}</div>`;
    }
  }
}

export function optionsHTML(op, target, values, scope) {
  return visibleOptions(op, target).map((o) => optionHTML(o, values?.[o.id] ?? o.default, scope)).join("");
}

/** Lee el valor de un control tras un evento y actualiza su aspecto (lectura, relleno del deslizador). */
export function readControl(el) {
  if (el.matches("button[data-value]")) {
    for (const b of el.parentElement.children) b.setAttribute("aria-pressed", String(b === el));
    return el.dataset.value;
  }
  if (el.type === "checkbox") return el.checked;
  if (el.type === "range") {
    const v = Number(el.value);
    const min = Number(el.min);
    const max = Number(el.max);
    el.style.setProperty("--fill", `${((v - min) / (max - min)) * 100}%`);
    const readout = el.closest(".field")?.querySelector("[data-readout]");
    if (readout) readout.textContent = `${number(v)}${el.dataset.unit ? " " + el.dataset.unit : ""}`;
    return v;
  }
  return el.value;
}

/** Control segmentado genérico: [[valor, etiqueta], ...]. */
export function segmentedHTML(name, choices, value) {
  const buttons = choices.map(([v, label]) => html`<button type="button" data-seg="${name}" data-value="${v}" aria-pressed="${String(v) === String(value)}" title="${label}">${label}</button>`);
  // Con etiquetas largas (operaciones), dos columnas en vez de recortarlas.
  const long = choices.length > 3 && choices.reduce((n, [, label]) => n + label.length, 0) > 30;
  const grid = long ? " grid" : "";
  return html`<div class="segmented${grid}" role="group">${raw(buttons.join(""))}</div>`;
}
