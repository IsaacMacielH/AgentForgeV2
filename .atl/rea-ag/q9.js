(() => {
  const S = (el) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return `${el.tagName.toLowerCase()} [${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}] bg=${c.backgroundColor} col=${c.color} fs=${c.fontSize}/${c.lineHeight} fw=${c.fontWeight} ff=${c.fontFamily.slice(0,16)} pad=${c.padding} mar=${c.margin} rad=${c.borderRadius} bord=${c.borderTopWidth}/${c.borderColor} mask=${c.maskImage.slice(0,60)}`; };
  const dump = (root, max = 40, depth = 8) => { const out = []; let n = 0; const walk = (el, d) => { if (d > depth || n > max) return; n++; out.push('  '.repeat(d) + S(el) + ' .' + String(el.className?.baseVal ?? el.className).slice(0, 130) + (el.children.length === 0 ? ' «' + (el.textContent || '').trim().slice(0, 40) + '»' : '')); for (const c of el.children) walk(c, d + 1); }; walk(root, 0); return out.join('\n'); };
  const t = [...document.querySelectorAll('span,div')].find(e => e.children.length === 0 && e.textContent.includes('Get-ChildItem'));
  let card = t; for (let i = 0; i < 6; i++) card = card.parentElement;
  const pre = document.querySelector('pre');
  let code = pre; for (let i = 0; i < 4; i++) code = code.parentElement;
  const table = document.querySelector('table');
  const bq = document.querySelector('blockquote');
  return ['TOOL', dump(card, 25, 7), 'CODE', dump(code, 30, 6), 'TABLE', dump(table.parentElement.parentElement, 25, 6), 'BQ', dump(bq, 5, 2)].join('\n');
})()
