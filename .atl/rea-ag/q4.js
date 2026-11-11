(() => {
  const S = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return `${el.tagName.toLowerCase()} [${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}] bg=${c.backgroundColor} col=${c.color} fs=${c.fontSize}/${c.lineHeight} fw=${c.fontWeight} pad=${c.padding} mar=${c.margin} rad=${c.borderRadius} bord=${c.borderWidth}/${c.borderColor} gap=${c.gap}`; };
  const um = document.querySelector('.mb-1').nextElementSibling;
  const out = []; let n = 0;
  const walk = (el, d) => { if (d > 14 || n > 140) return; n++; out.push('  '.repeat(d) + S(el) + ' .' + String(el.className?.baseVal ?? el.className).slice(0, 200) + (el.children.length === 0 ? ' «' + (el.textContent || '').trim().slice(0, 50) + '»' : '')); let k = 0; for (const c of el.children) { if (k++ > 3 && el.children.length > 6) { out.push('  '.repeat(d+1)+'…'+el.children.length); break; } walk(c, d + 1); } };
  walk(um, 0);
  return out.join('\n');
})()
