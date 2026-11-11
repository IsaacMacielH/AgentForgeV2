(() => {
  const cs = getComputedStyle(document.documentElement);
  const vars = {};
  for (const s of document.styleSheets) { try { for (const r of s.cssRules) { if (r.selectorText && /^(:root|\.dark|html)/.test(r.selectorText)) for (const p of r.style) if (p.startsWith('--')) vars[p] = cs.getPropertyValue(p).trim(); } } catch {} }
  return { dpr: devicePixelRatio, htmlClass: document.documentElement.className, bodyFont: getComputedStyle(document.body).fontFamily, bodySize: getComputedStyle(document.body).fontSize, nvars: Object.keys(vars).length, vars: Object.fromEntries(Object.entries(vars).filter(([k]) => !/tw-|shiki|chart/.test(k)).slice(0, 220)) };
})()
