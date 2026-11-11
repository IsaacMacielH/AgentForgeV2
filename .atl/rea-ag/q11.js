(() => {
  const S = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return `${el.tagName.toLowerCase()} [${Math.round(r.width)}x${Math.round(r.height)}] bg=${c.backgroundColor} col=${c.color} fs=${c.fontSize}/${c.lineHeight} fw=${c.fontWeight} ff=${c.fontFamily.slice(0,16)} pad=${c.padding} mar=${c.margin} rad=${c.borderRadius} bord=${c.borderTopWidth}/${c.borderColor}`; };
  const dump = (root, max, depth) => { const out = []; let n = 0; const walk = (el, d) => { if (d > depth || n > max) return; n++; out.push('  '.repeat(d) + S(el) + ' .' + String(el.className?.baseVal ?? el.className).slice(0, 150) + (el.children.length === 0 ? ' «' + (el.textContent || '').trim().slice(0, 40) + '»' : '')); for (const c of el.children) walk(c, d + 1); }; walk(root, 0); return out.join('\n'); };
  const lbl = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && e.textContent.trim() === 'typescript');
  let box = lbl; while (box && !/rounded/.test(String(box.className))) box = box.parentElement;
  box = box.parentElement;
  box.scrollIntoView({ block: 'center' });
  return dump(box, 30, 6);
})()
