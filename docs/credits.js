/* bluetube music — lista wpisów na stronie „Podziękowania / Credits” (docs/credits.html).
 *
 * Jak dodać osobę lub projekt: dopisz nowy obiekt na koniec tablicy CREDITS.
 * Pola:
 *   id       — unikalny identyfikator wpisu
 *   name     — nazwa osoby lub projektu
 *   project  — opcjonalna nazwa projektu obok osoby (może być puste)
 *   logo     — ścieżka do logo/awatara w docs/ (opcjonalne; bez logo pokaże inicjały)
 *   logoAlt  — tekst alternatywny logo
 *   desc     — opis wkładu, { pl: '...', en: '...' }
 *   links    — lista { label, url, avatar? } (GitHub, Reddit, strona projektu…).
 *              Gdy avatar jest podany, obok linku pojawia się awatar pobierany
 *              z sieci w momencie wyświetlania; bez avatara zostaje sam link.
 *   license  — opcjonalna plakietka licencji, np. 'MIT' (pusta = brak plakietki)
 */
const CREDITS = [
  {
    id: 'melody-shift',
    name: 'Mythicspecter',
    project: 'Melody Shift',
    logo: 'melody-shift-logo.ico',
    logoAlt: 'Logo Melody Shift',
    desc: {
      pl: 'Kod importu ze Spotify: pobieranie playlisty i dopasowanie utworów do YouTube Music.',
      en: 'Spotify import code: playlist fetching and track matching for YouTube Music.',
    },
    links: [
      { label: 'GitHub — OwaisSafa', url: 'https://github.com/OwaisSafa', avatar: 'https://github.com/OwaisSafa.png' },
      { label: 'Reddit — u/Mythicspecter', url: 'https://www.reddit.com/user/Mythicspecter', avatar: 'https://www.redditstatic.com/avatars/defaults/v2/avatar_default_0.png' },
    ],
    license: 'MIT',
  },
];

(function () {
  const lang = window.LANG === 'en' ? 'en' : 'pl';
  const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const initials = (name) => String(name || '?').split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase();
  const licenseText = (license) => (lang === 'pl' ? `Licencja ${license}` : `${license} license`);

  const cardHtml = (entry) => {
    const desc = typeof entry.desc === 'string' ? entry.desc : (entry.desc?.[lang] || entry.desc?.pl || entry.desc?.en || '');
    const logo = entry.logo
      ? `<img class="credit-logo" src="${esc(entry.logo)}" alt="${esc(entry.logoAlt || entry.name)}" width="56" height="56" loading="lazy">`
      : `<span class="credit-logo credit-logo-fallback" aria-hidden="true">${esc(initials(entry.name))}</span>`;
    const project = entry.project ? ` <span>· ${esc(entry.project)}</span>` : '';
    const links = (entry.links || []).map((l) => {
      const avatar = l.avatar
        ? `<img src="${esc(l.avatar)}" alt="" width="26" height="26" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">`
        : '';
      return `<a class="credit-link${avatar ? ' has-avatar' : ''}" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${avatar}<span>${esc(l.label)}</span> ↗</a>`;
    }).join('');
    const license = entry.license ? `<span class="credit-license">${esc(licenseText(entry.license))}</span>` : '';
    return `
      <article class="credit-card" data-credit="${esc(entry.id || entry.name)}">
        ${logo}
        <div class="credit-body">
          <div class="credit-head">
            <h3>${esc(entry.name)}${project}</h3>
            ${license}
          </div>
          ${desc ? `<p>${esc(desc)}</p>` : ''}
          ${links ? `<div class="credit-links">${links}</div>` : ''}
        </div>
      </article>`;
  };

  if (document.body.dataset.page === 'credits' && typeof window.t === 'function') {
    document.title = window.t('creditsMetaTitle');
    const md = document.querySelector('meta[name="description"]');
    if (md) md.content = window.t('creditsMetaDesc');
  }

  const list = document.getElementById('creditsList');
  if (list) list.innerHTML = CREDITS.map(cardHtml).join('');

  const toggle = document.getElementById('langToggle');
  if (toggle) {
    toggle.textContent = lang === 'pl' ? 'EN' : 'PL';
    toggle.onclick = () => {
      localStorage.setItem('bt-lang', lang === 'pl' ? 'en' : 'pl');
      location.reload();
    };
  }
})();
