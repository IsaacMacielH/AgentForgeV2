(() => {
  const out = [];
  const walk = (el, d) => {
    if (d > 9) return;
    const r = el.getBoundingClientRect();
    if (r.width < 300 || r.x < 340 || r.x > 1500) { for (const c of el.children) walk(c, d); return; }
    out.push(`${'  '.repeat(d)}${el.tagName.toLowerCase()} .${(el.className && el.className.baseVal === undefined ? el.className : '').toString().slice(0, 140)} [${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}]`);
    for (const c of el.children) walk(c, d + 1);
  };
  walk(document.body, 0);
  return out.slice(0, 200).join('\n');
})()
