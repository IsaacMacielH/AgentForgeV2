(() => { const b = [...document.querySelectorAll('button,a,[role=button]')].find(e => e.textContent.trim() === 'New Conversation'); if (!b) return 'no'; b.click(); return 'ok ' + location.href; })()
