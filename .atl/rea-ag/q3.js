(() => {
  const S = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return `${el.tagName.toLowerCase()} [${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}] bg=${c.backgroundColor} col=${c.color} fs=${c.fontSize}/${c.lineHeight} fw=${c.fontWeight} pad=${c.padding} mar=${c.margin} rad=${c.borderRadius} bord=${c.borderWidth} ${c.borderColor} gap=${c.gap} ff=${c.fontFamily.slice(0,30)}`; };
  const um = document.querySelector('.mb-1');
  const out = [];
  const walk = (el, d) => { if (d > 12) return; out.push('  '.repeat(d) + S(el) + ' .' + String(el.className).slice(0, 160) + (el.children.length === 0 ? ' «' + (el.textContent || '').trim().slice(0, 60) + '»' : '')); for (const c of el.children) walk(c, d + 1); };
  walk(um, 0);
  return out.join('\n');
})()
