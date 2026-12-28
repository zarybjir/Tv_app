// Základní test Videotéky: projde hlavní obrazovky v televizi, v mobilní aplikaci a ve webové verzi.
// Spuštění: node tests/smoke.js   (potřebuje Playwright s Chromiem; nic nestahuje, data jsou smyšlená)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const TITLES = ['Poslední maják', 'Stíny nad Prahou', 'Ledová stopa', 'Odvrácená strana', 'Tichý svědek', 'Hvězdný přístav', 'Noční linka', 'Zlatá horečka',
  'Kód Orion', 'Vlčí hory', 'Pod hladinou', 'Velká loupež', 'Ztracené město', 'Sedmý den', 'Ocelový vítr', 'Dům u řeky', 'Bílá tma', 'Druhý břeh', 'Tiché pole', 'Zimní hra'];
const PROVIDERS = [8, 1899, 337, 119, 1773, 350];

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  CHYBA ') + name + (ok || detail === undefined ? '' : ' → ' + JSON.stringify(detail)));
  if (!ok) failed++;
}

function serve() {
  const srv = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

function list(type, page) {
  return { page, total_pages: 5, results: TITLES.map((t, i) => {
    const id = (type === 'tv' ? 1000 : 0) + (page - 1) * 20 + i;
    return { id, [type === 'tv' ? 'name' : 'title']: t + (page > 1 ? ' ' + page : ''), poster_path: '/p.svg', backdrop_path: '/b.svg', media_type: type,
      overview: 'Krátký český popis.', vote_average: 7.4, original_language: 'cs', [type === 'tv' ? 'first_air_date' : 'release_date']: '2021-03-14' };
  }) };
}

// smyšlené odpovědi zdrojů dat; vrací seznam dotazů na TMDB pro kontroly
async function mock(page, keys) {
  const calls = [];
  await page.route('**/js/config.js*', (r) => r.fulfill({ contentType: 'text/javascript',
    body: 'window.PROMITARNA_CONFIG=' + JSON.stringify(Object.assign({ region: 'CZ', language: 'cs-CZ' }, keys)) + ';' }));
  await page.route('https://raw.githubusercontent.com/**', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('https://ntfy.sh/**', (r) => r.abort());
  await page.route('https://www.youtube-nocookie.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<html></html>' }));
  await page.route('https://api.watchmode.com/**', (r) => r.fulfill({ json: ['Netflix', 'HBO Max', 'Disney+', 'Prime Video', 'Apple TV+', 'SkyShowtime'].map((n) => ({ name: n, type: 'sub', region: 'CZ', web_url: 'https://sluzba.example/title/80057281' })) }));
  await page.route('https://www.omdbapi.com/**', (r) => { calls.push('omdb'); return r.fulfill({ json: { Response: 'True', imdbRating: '7.6', imdbVotes: '120,000', Awards: 'Won 2 Oscars.', Ratings: [{ Source: 'Rotten Tomatoes', Value: '88%' }] } }); });
  await page.route('https://image.tmdb.org/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="#345"/></svg>' }));
  await page.route('https://api.themoviedb.org/**', (r) => {
    const u = new URL(r.request().url());
    const parts = u.pathname.split('/');
    calls.push(u.pathname + u.search);
    let body;
    if (u.pathname.includes('/watch/providers')) body = { results: { CZ: +parts[3] >= 5000 ? {} : { flatrate: [{ provider_id: PROVIDERS[+parts[3] % 6] }] } } };
    else if (parts[2] === 'person') {
      // 10 titulů ve vybraných službách, 10 mimo ně a jedno vystoupení „sám za sebe", které se nepočítá
      const credit = (id, character) => ({ id, media_type: 'movie', title: 'Film ' + id, poster_path: '/p.svg', vote_average: 7, vote_count: 50, popularity: 100 - (id % 100), release_date: '2015-01-01', character });
      body = { id: +parts[3], name: 'Jana Malá', biography: '', combined_credits: { crew: [],
        cast: [...Array(10).keys()].map((i) => credit(i, 'Role')).concat([...Array(10).keys()].map((i) => credit(5000 + i, 'Role')), [credit(6000, 'Self')]) } };
    }
    else if (u.pathname.includes('/discover/') || u.pathname.includes('/search/')) body = list(u.pathname.includes('/tv') ? 'tv' : 'movie', +(u.searchParams.get('page') || 1));
    else if (u.pathname.includes('/videos')) body = { results: [{ site: 'YouTube', key: 'abc123', type: 'Trailer', iso_639_1: 'en', official: true }] };
    else if (u.pathname.includes('/external_ids')) body = { imdb_id: 'tt' + parts[3] };
    else if (u.pathname.includes('credits')) body = { cast: [{ id: 1, name: 'Jana Malá' }], crew: [{ id: 2, name: 'Karel Veselý', job: 'Director' }] };
    else if (u.pathname.includes('/recommendations')) body = { results: [] };
    else if (parts.length === 4) body = { id: +parts[3], title: 'Titul', overview: u.searchParams.get('language') === 'en-US' ? 'A longer English description of the plot.' : 'Krátký český popis.',
      genres: [{ id: 18, name: 'Drama' }, { id: 80, name: 'Krimi' }], runtime: 118, production_countries: [{ name: 'Česko' }] };
    else body = { results: [] };
    r.fulfill({ json: body });
  });
  return calls;
}

const rows = (page) => page.evaluate(() => Array.prototype.map.call(document.querySelectorAll('#screen-home .row h2'), (e) => e.firstChild.textContent));
const active = (page) => page.evaluate(() => document.querySelector('.screen.active').id);
const select = (page, fid) => page.evaluate((f) => { const e = document.querySelector('.screen.active [data-fid="' + f + '"]'); if (!e) return false; e._select(); return true; }, fid);

// smyšlené služby s vlastní nabídkou: Jellyfin, archive.org, seznam M3U a obyčejný web
async function mockOwn(page, video) {
  const log = [];
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  const json = (r, body, status) => r.fulfill({ status: status || 200, headers: cors, json: body });
  await page.route('http://192.168.1.10:8096/**', (r) => { const u = r.request().url(); return r.fulfill(u.includes('System') ? { status: 404, headers: cors, body: '' } : { body: '' }); });
  await page.route('https://sluzba.example/**', (r) => r.fulfill({ status: 404, headers: cors, body: '' }));
  await page.route('https://kino.example/**', (r) => {
    const q = r.request(), u = new URL(q.url()), auth = q.headers().authorization || '';
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    log.push(q.method() + ' ' + u.pathname);
    if (u.pathname === '/System/Info/Public') return json(r, { ProductName: 'Jellyfin Server' });
    if (u.pathname === '/Users/AuthenticateByName') return JSON.parse(q.postData()).Pw === 'tajne' ? json(r, { AccessToken: 'tok', User: { Id: 'u1' } }) : json(r, {}, 401);
    if (u.pathname.includes('/Images/')) return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="#543"/></svg>' });
    if (u.pathname === '/film.webm' || u.pathname.includes('/stream')) return r.fulfill({ contentType: 'video/webm', headers: cors, body: video });
    if (!auth.includes('Token="tok"')) return json(r, {}, 401);
    const at = +u.searchParams.get('startIndex');
    const sq = u.searchParams.get('searchTerm');
    if (u.pathname === '/Items' && sq) return json(r, { TotalRecordCount: 1, Items: /dom|maj/i.test(sq) ? [{ Id: 'm7', Name: 'Domácí film 7', ProductionYear: 2001 }, { Id: 'm99', Name: 'Poslední maják', ProductionYear: 2021 }].filter((x) => (/maj/i.test(sq) ? x.Id === 'm99' : x.Id === 'm7')) : [] });
    if (u.pathname === '/Items') return json(r, { TotalRecordCount: 50, Items: [...Array(Math.min(40, 50 - at)).keys()].map((i) => ({ Id: 'm' + (at + i), Name: 'Domácí film ' + (at + i), ProductionYear: 2001, ImageTags: { Primary: 'x' }, ProviderIds: at + i === 0 ? { Tmdb: '5555' } : {} })) });
    if (u.pathname.endsWith('/PlaybackInfo')) return json(r, { MediaSources: [u.pathname.includes('/m1/') ? { Id: 's', TranscodingUrl: '/film.webm?prevod=1' } : { Id: 's', SupportsDirectPlay: true }] });
    return json(r, {}, 404);
  });
  // web bez nabídky: film v údajích stránky, video značkou, placený titul, zakázaná stránka a mapa webu
  await page.route('https://web.example/**', (r) => {
    const u = new URL(r.request().url()), html = (b) => r.fulfill({ contentType: 'text/html', headers: cors, body: '<html><head><title>Web</title></head><body>' + b + '</body></html>' });
    log.push('web ' + u.pathname);
    const ld = (o) => '<script type="application/ld+json">' + JSON.stringify(o) + '</script>';
    const film = (n, extra) => ld({ '@graph': [Object.assign({ '@type': 'Movie', name: n, datePublished: '2021-05-01', video: { '@type': 'VideoObject', contentUrl: '/v/' + encodeURIComponent(n) + '.webm' }, trailer: { '@type': 'VideoObject', name: 'Ukázka', contentUrl: '/v/ukazka.webm' } }, extra)] });
    if (u.pathname.startsWith('/v/')) return r.fulfill({ contentType: 'video/webm', headers: cors, body: video });
    if (u.pathname === '/robots.txt') return r.fulfill({ headers: cors, body: 'User-agent: *\nDisallow: /tajne\n' });
    if (u.pathname === '/sitemap.xml') return r.fulfill({ contentType: 'text/xml', headers: cors, body: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"><url><loc>https://web.example/m</loc><video:video><video:title>Z mapy</video:title><video:content_loc>https://web.example/v/mapa.webm</video:content_loc></video:video></url></urlset>' });
    if (u.pathname === '/') return html('<a href="/a"><img src="/x.png"></a><a href="/b">b</a><a href="/c">c</a><a href="/tajne/d">d</a><a href="/e">e</a><a href="https://jinde.example/">x</a>');
    if (u.pathname === '/a') return html(film('Stíny nad Prahou'));
    if (u.pathname === '/b') return html('<h1>Prosté video (1999)</h1><video><source src="/v/proste.webm"></video>');
    if (u.pathname === '/c') return html(film('Placený', { isAccessibleForFree: false }));
    if (u.pathname === '/e') return html('<iframe src="https://prehravac.example/1"></iframe>');
    return r.fulfill({ status: 404, headers: cors, body: '' });
  });
  await page.route('https://seznam.example/filmy.m3u', (r) => r.fulfill({ headers: cors, body: '#EXTM3U\n#EXTINF:-1 tvg-logo="https://kino.example/Images/1" group-title="A, B",Film ze seznamu\nhttps://kino.example/film.webm\n#EXTINF:-1,Vadný\njavascript:alert(1)\n' }));
  await page.route('https://archive.org/**', (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === '/advancedsearch.php') return json(r, { response: { numFound: 1, docs: [{ identifier: 'stary_film', title: 'Starý film', year: 1925 }] } });
    if (u.pathname === '/metadata/stary_film') return json(r, { files: [{ name: 'a.ogv' }, { name: 'x_512kb.mp4', format: '512Kb MPEG4' }, { name: 'složka/film 1.mp4', format: 'h.264' }] });
    if (u.pathname.startsWith('/metadata/')) return json(r, { metadata: { mediatype: 'collection' } });
    if (u.pathname.startsWith('/download/')) { log.push(u.pathname); return r.fulfill({ contentType: 'video/webm', headers: cors, body: video }); }
    return r.fulfill({ status: 404, body: '' });
  });
  return log;
}
// krátké video vytvořené v prohlížeči, ať test nepotřebuje soubor
async function makeVideo(browser) {
  const page = await browser.newPage();
  const b64 = await page.evaluate(() => new Promise((ok) => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 36;
    const g = c.getContext('2d'); let n = 0;
    const t = setInterval(() => { g.fillStyle = n++ % 2 ? '#a33' : '#3a3'; g.fillRect(0, 0, 64, 36); }, 40);
    const rec = new MediaRecorder(c.captureStream(25), { mimeType: 'video/webm' }), parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.onstop = () => { clearInterval(t); const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.readAsDataURL(new Blob(parts)); };
    rec.start(); setTimeout(() => rec.stop(), 3000);
  }));
  await page.close();
  return Buffer.from(b64, 'base64');
}

// přidá vlastní službu v Nastavení → Služby a vrátí ID její dlaždice na domovské obrazovce
async function addOwn(page, name, url, user) {
  await select(page, 'nav-settings');
  await page.waitForTimeout(300);
  await select(page, 'set-tab-sluzby');
  await page.fill('[data-fid="set-own-name"]', name);
  await page.fill('[data-fid="set-own-url"]', url);
  if (user) { await page.fill('[data-fid="set-own-user"]', user); await page.fill('[data-fid="set-own-pass"]', 'tajne'); }
  await select(page, 'set-own-add');
  await page.waitForSelector('[data-fid^="set-del-own"]', { timeout: 8000 });
  await select(page, 'nav-home');
  await page.waitForTimeout(600);
  return page.evaluate(() => { const t = document.querySelector('[data-fid^="tile-own"]'); return t && t.getAttribute('data-fid'); });
}

async function tv(browser, base, video) {
  console.log('Televize');
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('promitarna.watchlist', JSON.stringify([{ key: 'movie:9001', id: 9001, type: 'movie', title: 'Titul v seznamu', year: '2020', services: [] }]));
    window.__launched = [];
    window.tizen = { application: { getAppsInfo: (ok) => ok([{ id: 'org.tizen.netflix-app', name: 'Netflix' }]),
      launch: (id, ok) => { window.__launched.push(id); if (ok) ok(); },
      launchAppControl: (c, id, ok) => { window.__launched.push(id + ' ' + c.uri); if (ok) ok(); }, getCurrentApplication: () => ({ exit: () => {} }) },
      ApplicationControl: function (op, uri) { this.uri = uri; } };
  });
  const calls = await mock(page, { tmdbKey: 'k', omdbKey: 'k' });
  const ownLog = await mockOwn(page, video);
  await page.goto(base + '/index.html');
  await page.waitForTimeout(2500);
  const r = await rows(page);
  check('řádek Služby', r.includes('Služby'), r);
  check('kategorie (Krimi, Komedie, Drama)', ['Krimi', 'Komedie', 'Drama'].every((x) => r.includes(x)), r);
  check('nové řádky (Nejlépe hodnocené, Skryté klenoty, Klasika)', ['Nejlépe hodnocené', 'Skryté klenoty', 'Klasika'].every((x) => r.includes(x)), r);
  // přímá doporučení jsou v testu prázdná – řádek se musí doplnit podle žánrů
  check('Doporučené se doplní i bez přímých doporučení', await page.evaluate(() => document.querySelectorAll('#screen-home .card[data-fid^="rec-"]').length >= 10),
    await page.evaluate(() => document.querySelectorAll('#screen-home .card[data-fid^="rec-"]').length));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  check('ovladač posouvá fokus', await page.evaluate(() => !!document.querySelector('.focus')));

  await select(page, 'cat-krimi-head');
  await page.waitForTimeout(1500);
  check('rozbalená kategorie', await active(page) === 'screen-grid');
  check('řazení a filtry v seznamu', await page.evaluate(() => !!document.querySelector('#screen-grid [data-fid="sort-rating"]') && !!document.querySelector('#screen-grid [data-fid="nav-f-period"]')));
  await select(page, 'sort-rating');
  await page.waitForTimeout(1200);
  check('řazení podle hodnocení posílá dotaz', calls.some((c) => c.includes('vote_average.desc') && c.includes('with_genres=80')));
  const picked = await page.evaluate(() => { const c = document.querySelectorAll('#screen-grid .card')[16]; c.scrollIntoView(); c.click(); return c.getAttribute('data-fid'); });
  await page.waitForTimeout(1500);
  check('detail se žánry', await active(page) === 'screen-detail' && await page.evaluate(() => document.querySelectorAll('#screen-detail .dgenres span').length === 2));
  check('trailer se v televizi nenabízí', await page.evaluate(() => !document.querySelector('[data-fid="d-trailer"]')));
  check('tlačítko Domů v detailu i v seznamu', await page.evaluate(() => !!document.querySelector('#screen-detail [data-fid="nav-home"]') && !!document.querySelector('#screen-grid [data-fid="nav-home"]')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => document.querySelector('#screen-grid .vscroll').scrollTop);
  check('návrat do seznamu bez posunu na začátek', await active(page) === 'screen-grid' && after > 0, { after });
  check('fokus zůstal na stejném titulu', await page.evaluate(() => { const f = document.querySelector('.focus'); return f && f.getAttribute('data-fid'); }) === picked);
  // ze seznamu do detailu a tlačítkem Domů rovnou na domovskou obrazovku
  await page.evaluate(() => document.querySelectorAll('#screen-grid .card')[2].click());
  await page.waitForTimeout(800);
  await select(page, 'nav-home');
  await page.waitForTimeout(600);
  check('Domů vrací na domovskou obrazovku', await active(page) === 'screen-home');
  await page.keyboard.press('Escape');
  check('po Domů už není kam se vracet', await active(page) === 'screen-home');

  // filtr typu: jen filmy → v řádcích nezůstane žádný seriál
  await select(page, 'nav-f-type');
  await page.waitForTimeout(2500);
  const kinds = await page.evaluate(() => ({ label: document.querySelector('#screen-home [data-fid="nav-f-type"]').textContent,
    movies: document.querySelectorAll('#screen-home .card[data-key^="movie:"]').length, tv: document.querySelectorAll('#screen-home .card[data-key^="tv:"]').length }));
  check('filtr Filmy', kinds.label === 'Filmy' && kinds.movies > 20 && kinds.tv === 0, kinds);
  // stránka herce: vlastní filtr (domovská obrazovka má právě Filmy) a celá tvorba bez OMDb
  await page.evaluate(() => document.querySelector('#screen-home .card[data-key^="movie:"]').click());
  await page.waitForTimeout(1200);
  await select(page, 'p-1');
  await page.waitForTimeout(1500);
  const pcards = () => page.evaluate(() => document.querySelectorAll('#screen-person .card').length);
  check('herec: tituly ve vybraných službách', await active(page) === 'screen-person' && await pcards() === 10, await pcards());
  check('herec: vlastní filtr nepřebírá filtr z domovské obrazovky', await page.evaluate(() => document.querySelector('#screen-person [data-fid="nav-f-type"]').textContent) === 'Typ: vše');
  const omdb = () => calls.filter((c) => c === 'omdb').length;
  const omdbBefore = omdb();
  await select(page, 'scope-all');
  await page.waitForTimeout(2000);
  check('herec: celá tvorba', await pcards() === 20, await pcards());
  check('herec: celá tvorba nečerpá limit OMDb', omdb() === omdbBefore && await page.evaluate(() => /TMDB/.test(document.querySelector('#screen-person .card[data-key="movie:5000"] .rbar').textContent)), omdb() - omdbBefore);
  await select(page, 'nav-f-period');
  await page.waitForTimeout(1000);
  check('herec: filtr let platí jen pro tuto stránku', await pcards() === 0 && await page.evaluate(() => document.querySelector('#screen-person .gridstatus').textContent) === 'Nic nesplňuje nastavený filtr.');
  await select(page, 'nav-home');
  await page.waitForTimeout(800);
  check('filtr let se nepropsal na domovskou obrazovku', await page.evaluate(() => document.querySelector('#screen-home [data-fid="nav-f-period"]').textContent) === 'Roky: vše');

  await select(page, 'nav-f-type');
  await select(page, 'nav-f-type');
  await page.waitForTimeout(2000);

  await select(page, 'nav-settings');
  await page.waitForTimeout(400);
  for (const t of ['obsah', 'sluzby', 'klice', 'zarizeni', 'aplikace']) {
    await select(page, 'set-tab-' + t);
    await page.waitForTimeout(200);
    check('nastavení: karta ' + t, await page.evaluate(() => document.querySelectorAll('#screen-settings .scard').length > 0));
  }
  // vlastní služba: psaní ovladačem, neplatná adresa, otevření v prohlížeči televize, odebrání
  await select(page, 'set-tab-sluzby');
  await select(page, 'set-own-name');
  await page.keyboard.type('Test');
  await page.keyboard.press('Escape');
  check('vlastní služba: Zpět ukončí psaní a zůstane v nastavení', await active(page) === 'screen-settings' && await page.evaluate(() => document.activeElement.tagName !== 'INPUT' && document.querySelector('[data-fid="set-own-name"]').value === 'Test'));
  await page.fill('[data-fid="set-own-url"]', 'ftp://neplatna');
  await select(page, 'set-own-add');
  check('vlastní služba: neplatná adresa se neuloží', await page.evaluate(() => !document.querySelector('[data-fid^="set-del-own"]')));
  await select(page, 'nav-home');
  const discBefore = calls.length;
  const tile = await addOwn(page, 'Domácí server', 'http://192.168.1.10:8096/web');
  check('vlastní služba: dlaždice', !!tile, tile);
  await select(page, tile);
  check('vlastní služba: otevře se v prohlížeči televize', await page.evaluate(() => window.__launched.includes('org.tizen.browser http://192.168.1.10:8096/web')), await page.evaluate(() => window.__launched));
  check('vlastní služba nevstupuje do dotazů', !calls.slice(discBefore).some((c) => c.includes('own')));
  await select(page, 'nav-settings');
  await page.waitForTimeout(300);
  await select(page, tile.replace('tile-', 'set-del-'));
  check('vlastní služba: odebrání', await page.evaluate(() => !document.querySelector('[data-fid^="set-del-own"]') && !/own\d/.test(localStorage.getItem('promitarna.settings'))));
  // Jellyfin: špatné heslo, řádek, mřížka se stránkováním, přehrání a ovládání
  await page.fill('[data-fid="set-own-name"]', 'Kino');
  await page.fill('[data-fid="set-own-url"]', 'https://kino.example/web/#/home');
  await page.fill('[data-fid="set-own-user"]', 'já');
  await page.fill('[data-fid="set-own-pass"]', 'spatne');
  await select(page, 'set-own-add');
  await page.waitForTimeout(500);
  check('Jellyfin: špatné heslo službu nepřidá', await page.evaluate(() => !document.querySelector('[data-fid^="set-del-own"]') && /Přihlášení/.test(document.getElementById('toast').textContent)));
  await select(page, 'nav-home');
  const kino = await addOwn(page, 'Kino', 'https://kino.example/web/#/home', 'já');
  check('Jellyfin: heslo se neukládá', await page.evaluate(() => !localStorage.getItem('promitarna.settings').includes('tajne')));
  check('Jellyfin: řádek s filmy na domovské obrazovce', await page.evaluate(() => document.querySelectorAll('.row[data-row="Kino"] .card').length) === 25);
  await select(page, kino);
  await page.waitForTimeout(600);
  await page.evaluate(() => { document.querySelector('#screen-own .vscroll').scrollTop = 99999; });
  await page.waitForTimeout(600);
  check('Jellyfin: dlaždice otevře celou nabídku', await active(page) === 'screen-own' && await page.evaluate(() => document.querySelectorAll('#screen-own .card').length) === 50);
  const sid = kino.replace('tile-', '');
  const vid = () => page.evaluate(() => { const v = document.querySelector('.player video'); return v && { src: v.src, paused: v.paused, t: v.currentTime }; });
  await select(page, sid + '-m0');
  await page.waitForTimeout(900);
  const v1 = await vid();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/t.png' });
  check('Jellyfin: film se přehrává v aplikaci', !!v1 && !v1.paused && v1.t > 0 && v1.src.includes('/Videos/m0/stream'), v1);
  await page.keyboard.press('Enter');
  check('přehrávač: OK pozastaví', (await vid()).paused === true);
  await page.keyboard.press('Escape');
  check('přehrávač: Zpět zavře video a zůstane v seznamu', await vid() === null && await active(page) === 'screen-own');
  await select(page, sid + '-m1');
  await page.waitForTimeout(500);
  check('Jellyfin: nepodporovaný formát převede server', ((await vid()) || { src: '' }).src.includes('prevod=1'), await vid());
  await page.keyboard.press('Escape');
  await select(page, 'nav-home');
  await page.waitForTimeout(500);
  // tituly služby v seznamech aplikace: m0 je v TMDB 5555 (Drama, Krimi) a jinde není k dispozici
  await page.waitForTimeout(1000);
  const inRow = (name) => page.evaluate((n) => { const c = document.querySelector('#screen-home .row[data-row="' + n + '"] .card[data-key="movie:5555"]'); return c && (c.querySelector('.badge') || {}).textContent; }, name);
  check('titul služby je v kategorii s odznakem', await inRow('Krimi') === 'KI' && await inRow('Komedie') === null, [await inRow('Krimi'), await inRow('Komedie')]);
  await page.evaluate(() => document.querySelector('#screen-home .row[data-row="Krimi"] .card[data-key="movie:5555"]')._select());
  await page.waitForTimeout(800);
  await select(page, 'd-play-' + sid);
  await page.waitForTimeout(600);
  check('detail: titul služby se přehrává v aplikaci', ((await vid()) || { src: '' }).src.includes('/Videos/m0/stream') && await active(page) === 'screen-detail', await vid());
  await page.keyboard.press('Escape');
  await select(page, 'nav-home');
  await page.waitForTimeout(500);
  // titul mimo předem načtenou část se dohledá při otevření detailu
  await page.evaluate(() => document.querySelector('#screen-home .card[data-key="movie:0"]')._select());
  await page.waitForTimeout(900);
  check('detail: titul se ve službě dohledá', await page.evaluate((f) => !!document.querySelector('#screen-detail [data-fid="' + f + '"]'), 'd-play-' + sid));
  await select(page, 'nav-home');
  await page.waitForTimeout(400);
  await select(page, 'nav-search');
  await page.waitForTimeout(300);
  for (const k of ['k3', 'k14', 'k12']) await select(page, k); // DOM
  await page.waitForTimeout(1300);
  check('hledání: titul, který TMDB nezná', await page.evaluate((f) => !!document.querySelector('#screen-search [data-fid="' + f + '"]'), sid + '-m7'));
  await select(page, 'nav-home');
  await page.waitForTimeout(400);
  await addOwn(page, 'Archiv', 'archive.org');
  await page.evaluate(() => document.querySelector('.row[data-row="Archiv"] .card')._select());
  await page.waitForTimeout(700);
  check('archive.org: film se přehrává v aplikaci', ownLog.some((x) => x.endsWith('film%201.mp4')) && !!(await vid()), ownLog);
  await page.keyboard.press('Escape');
  check('bez chyb v konzoli', errs.length === 0, errs);
  await page.close();
}

async function android(browser, base, video) {
  console.log('Mobilní aplikace (Android)');
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => {
    if (!sessionStorage.x) { localStorage.clear(); sessionStorage.x = 1; }
    window.__a = [];
    window.VideotekaAndroid = { getApps: () => JSON.stringify([{ id: 'com.netflix.mediaclient', name: 'Netflix' }]),
      launch: (p) => { window.__a.push('launch ' + p); return true; }, openUrl: (u, p) => { window.__a.push('open ' + u); return true; }, exit: () => window.__a.push('exit') };
  });
  await mock(page, {});
  const ownLog = await mockOwn(page, video);
  await page.goto(base + '/index.html');
  await page.waitForTimeout(1200);
  check('bez klíče jen uvítání', await page.evaluate(() => !!document.querySelector('[data-fid="need-keys"]') && document.querySelectorAll('#screen-home .row').length === 1));
  await page.tap('[data-fid="need-keys"]');
  await page.waitForTimeout(400);
  check('uvítání vede na kartu Klíče', await page.evaluate(() => document.querySelectorAll('#screen-settings .scard .minput').length === 4));
  await page.fill('.scard .minput >> nth=0', 'k');
  await page.fill('.scard .minput >> nth=2', 'k');
  await page.tap('[data-fid="set-keys-save"]');
  await page.waitForTimeout(3000);
  const r = await rows(page);
  check('po vložení klíče se zobrazí kategorie', r.includes('Krimi') && r.includes('Služby'), r);
  await page.evaluate(() => document.querySelector('.card[data-fid^="tr-"]').click());
  await page.waitForTimeout(1500);
  check('přepnutí popisu do angličtiny', await page.evaluate(() => !!document.querySelector('[data-fid="d-ovlang"]')));
  check('tlačítko Trailer', await select(page, 'd-trailer'));
  await page.waitForTimeout(300);
  check('trailer se přehrává v aplikaci', await page.evaluate(() => { const f = document.querySelector('.trailer iframe'); return !!f && f.src.includes('/embed/abc123'); }));
  await page.evaluate(() => window.videotekaBack());
  check('Zpět zavře trailer a zůstane v detailu', await page.evaluate(() => !document.querySelector('.trailer')) && await active(page) === 'screen-detail');
  await page.evaluate(() => document.querySelector('#screen-detail .btn.play').click());
  await page.waitForTimeout(500);
  check('přehrání otevře titul ve službě', await page.evaluate(() => window.__a.some((x) => x.indexOf('open https://sluzba.example/title/') === 0)), await page.evaluate(() => window.__a));
  await select(page, 'nav-home');
  await page.waitForTimeout(500);
  await addOwn(page, 'Seznam', 'https://seznam.example/filmy.m3u');
  check('seznam M3U: řádek bez neplatných adres', await page.evaluate(() => Array.prototype.map.call(document.querySelectorAll('.row[data-row="Seznam"] .ctitle'), (e) => e.textContent).join('|')) === 'Film ze seznamu');
  await page.evaluate(() => document.querySelector('.row[data-row="Seznam"] .card')._select());
  await page.waitForTimeout(700);
  check('seznam M3U: přehrání v aplikaci', await page.evaluate(() => { const v = document.querySelector('.player video'); return !!v && v.controls && v.currentTime > 0; }));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/m.png' });
  await page.evaluate(() => window.videotekaBack());
  check('Zpět zavře přehrávač', await page.evaluate(() => !document.querySelector('.player')));
  await select(page, 'nav-settings');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('[data-fid^="set-del-own"]')._select());
  await select(page, 'nav-home');
  await page.waitForTimeout(500);
  await addOwn(page, 'Webové kino', 'web.example');
  check('web služby: nalezeny jen volně nabízené filmy', await page.evaluate(() => Array.prototype.map.call(document.querySelectorAll('.row[data-row="Webové kino"] .ctitle'), (e) => e.textContent).sort().join('|')) === 'Prosté video (1999) (1999)|Stíny nad Prahou (2021)|Z mapy',
    await page.evaluate(() => Array.prototype.map.call(document.querySelectorAll('.row[data-row="Webové kino"] .ctitle'), (e) => e.textContent)));
  check('web služby: robots.txt se respektuje', !ownLog.some((x) => x.includes('/tajne')) && ownLog.includes('web /e'), ownLog);
  await page.evaluate(() => document.querySelector('.row[data-row="Webové kino"] .card')._select());
  await page.waitForTimeout(700);
  check('web služby: film se přehrává v aplikaci', await page.evaluate(() => { const v = document.querySelector('.player video'); return !!v && v.src.startsWith('https://web.example/v/') && v.currentTime > 0; }));
  await page.evaluate(() => window.videotekaBack());
  await page.unroute('https://web.example/**');
  await page.route('https://web.example/**', (r) => r.abort());
  await select(page, 'nav-settings');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('[data-fid^="set-scan-own"]')._select());
  await page.waitForTimeout(600);
  await select(page, 'nav-home');
  await page.waitForTimeout(600);
  check('web služby: při výpadku zůstane poslední nabídka', await page.evaluate(() => document.querySelectorAll('.row[data-row="Webové kino"] .ctitle').length) === 3);
  await select(page, 'nav-settings');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('[data-fid^="set-del-own"]')._select());
  await select(page, 'nav-home');
  await page.waitForTimeout(500);
  await select(page, await addOwn(page, 'Pokus', 'sluzba.example/pokus'));
  check('vlastní služba se otevře odkazem', await page.evaluate(() => window.__a.includes('open https://sluzba.example/pokus')), await page.evaluate(() => window.__a));
  await page.evaluate(() => document.querySelector('.card[data-fid^="tr-"]').click());
  await page.waitForTimeout(800);
  check('tlačítka Zpět a Domů v detailu', await page.evaluate(() => !!document.querySelector('#screen-detail [data-fid="nav-back"]') && !!document.querySelector('#screen-detail [data-fid="nav-home"]')));
  check('bez chyb v konzoli', errs.length === 0, errs);
  await ctx.close();
}

async function web(browser, base, video) {
  console.log('Webová verze (iPhone)');
  const ctx = await browser.newContext({ ...devices['iPhone 14'] });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('promitarna.keys', JSON.stringify({ tmdbKey: 'k' }));
    window.__opened = [];
    window.open = (u) => {
      if (u) window.__opened.push(u);
      return { close: () => {}, location: { set href(v) { window.__opened.push(v); } } };
    };
  });
  await mock(page, {});
  await mockOwn(page, video);
  await page.goto(base + '/index.html');
  await page.waitForTimeout(2500);
  check('mobilní rozvržení a webový režim', await page.evaluate(() => document.documentElement.className.includes('mobile') && window.PromitarnaUpdate.web === true));
  check('značky pro přidání na plochu', await page.evaluate(() => !!document.querySelector('link[rel="manifest"]') && !!document.querySelector('link[rel="apple-touch-icon"]')));
  const r = await rows(page);
  check('kategorie', r.includes('Krimi'), r);
  await page.evaluate(() => document.querySelector('[data-fid="tile-netflix"]').click());
  check('dlaždice otevře web služby', await page.evaluate(() => window.__opened.includes('https://www.netflix.com/')), await page.evaluate(() => window.__opened));
  await select(page, await addOwn(page, 'Pokus', 'sluzba.example/pokus'));
  check('vlastní služba se otevře odkazem', await page.evaluate(() => window.__opened.includes('https://sluzba.example/pokus')), await page.evaluate(() => window.__opened));
  await page.evaluate(() => document.querySelector('.card[data-fid^="tr-"]').click());
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__opened = []; document.querySelector('#screen-detail .btn.play').click(); });
  await page.waitForTimeout(300);
  check('přehrání bez klíče Watchmode otevře službu', await page.evaluate(() => window.__opened.length === 1 && /^https:\/\//.test(window.__opened[0])), await page.evaluate(() => window.__opened));
  check('bez chyb v konzoli', errs.length === 0, errs);
  await ctx.close();
}

(async () => {
  const srv = await serve();
  const base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch();
  const only = process.argv[2];
  const video = await makeVideo(browser);
  try {
    if (!only || only === 'tv') await tv(browser, base, video);
    if (!only || only === 'android') await android(browser, base, video);
    if (!only || only === 'web') await web(browser, base, video);
  } finally {
    await browser.close();
    srv.close();
  }
  console.log(failed ? '\nNEPROŠLO: ' + failed : '\nVše prošlo.');
  process.exit(failed ? 1 : 0);
})();
