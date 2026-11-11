(() => { const b = [...document.querySelectorAll('button')].find(e => /^Explored/.test(e.textContent.trim())); if (!b) return 'no'; b.click(); return 'ok'; })()
