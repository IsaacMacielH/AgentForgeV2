(() => {
  const S = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return `${el.tagName.toLowerCase()} [${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}] bg=${c.backgroundColor} col=${c.color} fs=${c.fontSize}/${c.lineHeight} fw=${c.fontWeight} ff=${c.fontFamily.slice(0,18)} pad=${c.padding} mar=${c.margin} rad=${c.borderRadius} bord=${c.borderWidth}/${c.borderColor}`; };
  const root = [...document.querySelectorAll('button')].find(e => /^Worked for/.test(e.textContent.trim())).closest('.relative').parentElement;
  const out = []; let n = 0;
  const walk = (el, d) => { if (d > 16 || n > 120) return; const r = el.getBoundingClientRect(); if (r.y > 560) return; n++; out.push('  '.repeat(d) + S(el) + ' .' + String(el.className?.baseVal ?? el.className).slice(0, 150) + (el.children.length === 0 ? ' «' + (el.textContent || '').trim().slice(0, 50) + '»' : '')); for (const c of el.children) walk(c, d + 1); };
  walk(root, 0); return out.join('\n');
})()
