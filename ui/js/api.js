// Puente con Python. En la app, window.pywebview.api; en el navegador (servidor de
// desarrollo, scripts/servidor_dev.py), la misma API por HTTP y los avisos por SSE.

const listeners = new Map();

export function on(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type).delete(fn);
}

export function emit(type, payload) {
  for (const fn of listeners.get(type) ?? []) {
    try { fn(payload); } catch (e) { console.error(e); }
  }
}

// Ventana: «main» o el identificador de una ventana flotante (float.html?fid=…). Los avisos con `to` son
// para una ventana concreta (en el servidor de desarrollo llegan todos a todas las pestañas).
export const WINDOW = new URLSearchParams(location.search).get("fid") || "main";

// Python llama a window.navaja.receive({type, payload, to}) con evaluate_js.
window.navaja = { receive: (msg) => { if (!msg.to || msg.to === WINDOW) emit(msg.type, msg.payload); } };

function httpBackend() {
  // En las capturas sin ventana (?shot) no se abre el canal de avisos: no se cierra nunca y las bloquea.
  if (!new URLSearchParams(location.search).has("shot")) {
    const events = new EventSource("/events");
    events.onmessage = (e) => window.navaja.receive(JSON.parse(e.data));
  }
  return new Proxy({ __dev: true }, {
    get(target, name) {
      if (name in target) return target[name];
      return async (...args) => {
        const res = await fetch(`/api/${String(name)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(args),
        });
        if (!res.ok) throw new Error(await res.text());
        return res.json();
      };
    },
  });
}

const DEV = new URLSearchParams(location.search).has("dev");

let backend = null;
export const ready = new Promise((resolve) => {
  if (DEV) {
    backend = httpBackend();
    resolve("dev");
    return;
  }
  const attach = () => {
    if (backend) return;
    backend = window.pywebview.api;
    resolve("app");
  };
  if (window.pywebview?.api?.catalog) attach();
  else {
    window.addEventListener("pywebviewready", attach, { once: true });
    // Con varias ventanas, el aviso a veces llega antes de que cargue este módulo: se mira también a mano.
    const poll = setInterval(() => {
      if (backend) clearInterval(poll);
      else if (window.pywebview?.api?.catalog) { clearInterval(poll); attach(); }
    }, 50);
  }
});

/** api.metodo(...args) -> Promise con el resultado de Python. */
export const api = new Proxy({}, {
  get: (_, name) => async (...args) => {
    await ready;
    return backend[name](...args);
  },
});

export const isDev = () => Boolean(backend?.__dev);
