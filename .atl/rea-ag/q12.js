(() => {
  const icons = {};
  const ub = document.querySelector('.agy-user-bubble').closest('.pt-6');
  ub.querySelectorAll('button').forEach((b, i) => icons['user' + i] = (b.getAttribute('aria-label') || b.title || '') + ' ' + b.querySelector('svg')?.outerHTML.slice(0, 700));
  const resp = [...document.querySelectorAll('span')].find(s => /ago$|just now/.test(s.textContent.trim()) && s.getBoundingClientRect().y > 300 && s.children.length === 0);
  if (resp) resp.parentElement.querySelectorAll('button').forEach((b, i) => icons['resp' + i] = (b.getAttribute('aria-label') || b.title || '') + ' ' + b.querySelector('svg')?.outerHTML.slice(0, 700));
  const chev = [...document.querySelectorAll('button')].find(e => /^Worked for/.test(e.textContent.trim())).querySelector('svg').outerHTML;
  icons.chev = chev;
  const shield = [...document.querySelectorAll('svg')].find(s => s.closest('.group') && s.closest('.group').textContent.includes('list directory') && !/h-3.5 w-3.5 shrink-0 transition/.test(s.className.baseVal));
  icons.shield = shield?.outerHTML.slice(0, 700);
  const cb = [...document.querySelectorAll('*')].find(e => e.children.length === 0 && e.textContent.trim() === 'typescript')?.parentElement.querySelectorAll('button');
  cb?.forEach((b, i) => icons['code' + i] = (b.getAttribute('aria-label') || b.title || '') + ' ' + b.querySelector('svg')?.outerHTML.slice(0, 700));
  return icons;
})()
