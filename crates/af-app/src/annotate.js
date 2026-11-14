// La capa de anotar: corre en un mundo aislado de la pestaña (`Page.createIsolatedWorld`). Comparte el DOM con
// la página, pero la página no ve estas variables ni puede llamar a AgentForge: la ventana lee el resultado de
// `globalThis.__afResult` cuando le pregunta la interfaz.
//
// `__afStart(tool)` pone la capa: "element" señala un elemento con un clic y "region" arrastra un recuadro.
// `__afStop()` la quita. Evaluar este archivo otra vez no cambia nada.
(() => {
  if (typeof globalThis.__afStart === "function") return;

  // Los únicos colores literales: van en la página, no en la interfaz de AgentForge.
  const BLUE = "#2F71E3";
  const BLUE_FILL = "rgba(47, 113, 227, 0.15)";
  const STYLE_KEYS = ["color", "background-color", "font-family", "font-size", "font-weight", "border-radius"];
  const EVENTS = ["mousemove", "mousedown", "mouseup", "click", "keydown"];
  const MAX_DEPTH = 6;
  const MIN_REGION = 8;

  let layer = null;
  let box = null;
  let tool = null;
  let listening = false;
  let start = null;

  // Con `!important`, para que los estilos de la página no cambien la capa.
  const set = (node, props) => {
    for (const [name, value] of Object.entries(props)) node.style.setProperty(name, value, "important");
  };

  const draw = (x, y, width, height) => {
    set(box, { display: "block", left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  };

  const hide = () => set(box, { display: "none" });

  // El elemento de la página bajo el puntero: la capa deja pasar el puntero solo durante la consulta.
  const elementAt = (x, y) => {
    set(layer, { "pointer-events": "none" });
    const found = document.elementFromPoint(x, y);
    set(layer, { "pointer-events": "auto" });
    if (!found || found === layer || layer.contains(found)) return null;
    return found;
  };

  // `#id` si lo tiene; si no, la ruta de etiquetas con `:nth-of-type` desde el `body`, como mucho 6 niveles.
  const selectorOf = (element) => {
    if (element.id) return `#${CSS.escape(element.id)}`;
    if (element === document.documentElement) return "html";
    if (element === document.body) return "body";
    const parts = [];
    let node = element;
    while (node && node !== document.body && node !== document.documentElement && parts.length < MAX_DEPTH) {
      const tag = node.tagName.toLowerCase();
      let index = 1;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.tagName === node.tagName) index += 1;
      }
      parts.unshift(`${tag}:nth-of-type(${index})`);
      node = node.parentElement;
    }
    if (node === document.body) parts.unshift("body");
    return parts.join(" > ");
  };

  const textOf = (element) =>
    String(element.innerText ?? element.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);

  const stylesOf = (element) => {
    const computed = getComputedStyle(element);
    const styles = {};
    for (const key of STYLE_KEYS) styles[key] = computed.getPropertyValue(key);
    return styles;
  };

  // Guarda el resultado y deja de escuchar. El recuadro se queda dibujado para que salga en la captura.
  const finish = (result) => {
    globalThis.__afResult = result;
    unlisten();
  };

  const pickElement = (element) => {
    const r = element.getBoundingClientRect();
    finish({
      status: "done",
      kind: "element",
      selector: selectorOf(element),
      tag: element.tagName.toLowerCase(),
      text: textOf(element),
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
      styles: stylesOf(element),
    });
  };

  const regionTo = (x, y) => ({
    x: Math.round(Math.min(start.x, x)),
    y: Math.round(Math.min(start.y, y)),
    width: Math.round(Math.abs(x - start.x)),
    height: Math.round(Math.abs(y - start.y)),
  });

  const onElement = (event) => {
    if (event.type === "mousemove") {
      const element = elementAt(event.clientX, event.clientY);
      if (!element) return hide();
      const r = element.getBoundingClientRect();
      draw(r.left, r.top, r.width, r.height);
    } else if (event.type === "click") {
      const element = elementAt(event.clientX, event.clientY);
      if (!element) return;
      const r = element.getBoundingClientRect();
      draw(r.left, r.top, r.width, r.height);
      pickElement(element);
    }
  };

  const onRegion = (event) => {
    if (event.type === "mousedown" && event.button === 0) {
      start = { x: event.clientX, y: event.clientY };
      draw(start.x, start.y, 0, 0);
    } else if (event.type === "mousemove" && start) {
      const r = regionTo(event.clientX, event.clientY);
      draw(r.x, r.y, r.width, r.height);
    } else if (event.type === "mouseup" && start) {
      const r = regionTo(event.clientX, event.clientY);
      start = null;
      if (r.width >= MIN_REGION && r.height >= MIN_REGION) {
        draw(r.x, r.y, r.width, r.height);
        finish({ status: "done", kind: "region", selector: "", tag: "", text: "", ...r, styles: {} });
      } else {
        hide();
      }
    }
  };

  // La página no recibe nada mientras se anota: ni el clic, ni el arrastre, ni las teclas.
  const onEvent = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "keydown") {
      if (event.key === "Escape") finish({ status: "cancelled" });
      return;
    }
    if (tool === "element") onElement(event);
    else onRegion(event);
  };

  const unlisten = () => {
    if (!listening) return;
    listening = false;
    for (const type of EVENTS) window.removeEventListener(type, onEvent, { capture: true });
  };

  globalThis.__afStart = (chosen) => {
    globalThis.__afStop();
    tool = chosen === "region" ? "region" : "element";
    start = null;
    globalThis.__afResult = null;
    layer = document.createElement("div");
    layer.setAttribute("data-af-anotar", "");
    set(layer, {
      position: "fixed",
      inset: "0",
      margin: "0",
      padding: "0",
      border: "none",
      background: "transparent",
      "z-index": "2147483647",
      cursor: "crosshair",
      "pointer-events": "auto",
    });
    box = document.createElement("div");
    set(box, {
      position: "absolute",
      display: "none",
      margin: "0",
      padding: "0",
      "box-sizing": "border-box",
      border: `2px solid ${BLUE}`,
      background: BLUE_FILL,
      "pointer-events": "none",
    });
    layer.appendChild(box);
    document.documentElement.appendChild(layer);
    listening = true;
    for (const type of EVENTS) window.addEventListener(type, onEvent, { capture: true });
  };

  globalThis.__afStop = () => {
    unlisten();
    if (layer) layer.remove();
    layer = null;
    box = null;
    start = null;
    delete globalThis.__afResult;
  };
})();
