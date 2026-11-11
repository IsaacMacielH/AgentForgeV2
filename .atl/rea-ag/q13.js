(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.y), Math.round(b.bottom)]; };
  const bubbles = [...document.querySelectorAll('.agy-user-bubble')].map(r);
  const foots = [...document.querySelectorAll('span')].filter(s => /ago$|just now/.test(s.textContent.trim()) && s.children.length === 0).map(s => [s.textContent.trim(), ...r(s.parentElement), getComputedStyle(s.parentElement).opacity, String(s.parentElement.className).slice(0,160)]);
  const a = [...document.querySelectorAll('a')].find(x => /worktree/i.test(x.textContent));
  const ac = a && getComputedStyle(a);
  const nav = [...document.querySelectorAll('*')].filter(e => { const b = e.getBoundingClientRect(); return b.x > 285 && b.x < 300 && b.width < 20 && b.height > 2 && b.y > 300 && b.y < 600; }).slice(0, 6).map(e => e.tagName + ' ' + String(e.className).slice(0, 120) + ' ' + JSON.stringify(e.getBoundingClientRect()) + ' bg=' + getComputedStyle(e).backgroundColor);
  const turns = [...document.querySelectorAll('.scroll-mt-4')].map(r);
  return { bubbles, foots, link: a && { href: a.href, col: ac.color, td: ac.textDecorationLine, fw: ac.fontWeight, html: a.outerHTML.slice(0, 600) }, nav, turns };
})()
