(() => { const b = [...document.querySelectorAll('button')].find(e => /^Worked for/.test(e.textContent.trim())); if (!b) return 'no'; b.click(); return 'ok'; })()
