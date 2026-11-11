(() => {
  const S = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return `${el.tagName.toLowerCase()} [${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}] bg=${c.backgroundColor} col=${c.color} fs=${c.fontSize}/${c.lineHeight} fw=${c.fontWeight} ff=${c.fontFamily.slice(0,16)} pad=${c.padding} mar=${c.margin} rad=${c.borderRadius} bord=${c.borderTopWidth}/${c.borderColor} ls=${c.listStyleType}`; };
  const dump = (root, max = 40, depth = 8) => { const out = []; let n = 0; const walk = (el, d) => { if (d > depth || n > max) return; n++; out.push('  '.repeat(d) + S(el) + ' .' + String(el.className?.baseVal ?? el.className).slice(0, 130) + (el.children.length === 0 ? ' «' + (el.textContent || '').trim().slice(0, 40) + '»' : '')); for (const c of el.children) walk(c, d + 1); }; walk(root, 0); return out.join('\n'); };
  const pre = [...document.querySelectorAll('pre')].find(p => p.textContent.includes('interface'));
  let code = pre; for (let i = 0; i < 3; i++) code = code.parentElement;
  const ul = [...document.querySelectorAll('ul')].find(u => u.textContent.includes('Aislamiento'));
  const ft = [...document.querySelectorAll('span')].find(s => /ago$|just now|now$/.test(s.textContent.trim()) && s.children.length === 0 && s.getBoundingClientRect().x > 600);
  return ['CODE', dump(code, 22, 5), 'UL', dump(ul, 6, 2), 'FOOT', dump(ft.closest('.pt-3') || ft.parentElement.parentElement, 14, 5)].join('\n');
})()
