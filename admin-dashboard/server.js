const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1] in process.env) continue;
    process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
}

const PORT = Number(process.env.PORT || 8788);
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_USER = process.env.ADMIN_USER || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const WORKER_URL = (process.env.LICENSE_WORKER_URL || '').replace(/\/$/, '');
const WORKER_TOKEN = process.env.LICENSE_ADMIN_TOKEN || '';
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
const SESSION_TTL = 8 * 60 * 60 * 1000;
const sessions = new Map();

if (!ADMIN_USER || !ADMIN_PASSWORD || !WORKER_URL || !WORKER_TOKEN) {
  console.error('Isi ADMIN_USER, ADMIN_PASSWORD, LICENSE_WORKER_URL, dan LICENSE_ADMIN_TOKEN.');
  process.exit(1);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function equalSecret(left, right) {
  const leftHash = crypto.createHash('sha256').update(String(left)).digest();
  const rightHash = crypto.createHash('sha256').update(String(right)).digest();
  return crypto.timingSafeEqual(leftHash, rightHash);
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((part) => {
    const separator = part.indexOf('=');
    if (separator < 0) return ['', ''];
    return [part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())];
  }).filter(([key]) => key));
}

function getSession(request) {
  const id = parseCookies(request.headers.cookie).admin_session;
  const session = id && sessions.get(id);
  if (!session) return null;
  if (Date.now() - session.lastSeen > SESSION_TTL) {
    sessions.delete(id);
    return null;
  }
  session.lastSeen = Date.now();
  return { id, ...session };
}

function send(response, status, body, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    ...headers
  });
  response.end(body);
}

function redirect(response, location, headers = {}) {
  response.writeHead(303, { Location: location, 'Cache-Control': 'no-store', ...headers });
  response.end();
}

async function readForm(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 10_000) throw new Error('Form terlalu besar.');
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

function pageShell(title, content) {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)} · e-Rapor AutoFill</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, sans-serif; color: #202a35; background: #f4f6f3; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    header { padding: 18px max(20px, calc((100vw - 980px) / 2)); background: #245b49; color: #fff; }
    header strong { font-size: 15px; }
    main { width: min(980px, calc(100% - 32px)); margin: 28px auto 48px; }
    h1 { margin: 0 0 6px; font-size: 23px; }
    h2 { margin: 0 0 14px; font-size: 16px; }
    p { color: #536170; }
    .topline { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
    .topline p { margin: 0; font-size: 13px; }
    .panel { margin-top: 16px; padding: 20px; border: 1px solid #d5ddd7; border-radius: 6px; background: #fff; }
    .form-grid { display: grid; grid-template-columns: minmax(180px, 1fr) minmax(180px, 1fr) auto; align-items: end; gap: 12px; }
    label { display: block; margin-bottom: 5px; font-size: 12px; font-weight: 650; }
    input { width: 100%; min-height: 38px; padding: 8px 10px; border: 1px solid #aeb8c1; border-radius: 4px; font: inherit; }
    button { min-height: 38px; padding: 8px 12px; border: 1px solid #245b49; border-radius: 4px; color: #fff; background: #245b49; font: inherit; font-weight: 600; cursor: pointer; }
    button.secondary { color: #334155; border-color: #aeb8c1; background: #fff; }
    button.danger { color: #8e2922; border-color: #d6a6a2; background: #fff; }
    :focus-visible { outline: 3px solid #e0a82e; outline-offset: 2px; }
    .notice { margin: 0 0 14px; padding: 10px 12px; border-left: 3px solid #245b49; background: #edf4ef; font-size: 13px; }
    .notice.error { border-color: #a12b24; background: #fff1ef; color: #8e2922; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th, td { padding: 11px 10px; border-bottom: 1px solid #e3e8e4; vertical-align: middle; }
    th { color: #536170; font-size: 11px; font-weight: 650; }
    td { font-size: 13px; }
    td form { margin: 0; }
    .state { display: inline-block; padding: 3px 7px; border-radius: 3px; font-size: 11px; font-weight: 650; }
    .state.active { color: #1e5945; background: #e3f1e9; }
    .state.pending { color: #805700; background: #fff1d1; }
    .login { max-width: 380px; margin: 8vh auto; }
    .login .panel { padding: 24px; }
    .login label { margin-top: 14px; }
    .login button { width: 100%; margin-top: 18px; }
    .logout { flex: none; }
    .empty { padding: 18px 10px; color: #536170; text-align: center; }
    @media (max-width: 650px) {
      main { margin-top: 20px; }
      .topline { align-items: flex-start; }
      .form-grid { grid-template-columns: 1fr; }
      .form-grid button { width: 100%; }
      .panel { padding: 15px; }
      th, td { padding: 9px 7px; }
    }
  </style>
</head>
<body><header><strong>e-Rapor AutoFill <span aria-hidden="true">/</span> Admin</strong></header>${content}</body>
</html>`;
}

function loginPage(error = '') {
  return pageShell('Masuk admin', `<main class="login">
    <h1>Masuk admin</h1>
    <p>Kelola persetujuan lisensi pengguna.</p>
    ${error ? `<p class="notice error" role="alert">${escapeHtml(error)}</p>` : ''}
    <form class="panel" method="post" action="/login">
      <label for="username">Username</label>
      <input id="username" name="username" autocomplete="username" required>
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <button type="submit">Masuk</button>
    </form>
  </main>`);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(date);
}

async function workerRequest(path, method = 'GET', body) {
  const response = await fetch(`${WORKER_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${WORKER_TOKEN}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Worker mengembalikan HTTP ${response.status}.`);
  return result;
}

function dashboardPage(session, registrations, message = '', error = '') {
  const csrf = escapeHtml(session.csrf);
  const rows = registrations.length ? registrations.map((registration) => {
    const active = registration.active === 1;
    return `<tr>
      <td>${escapeHtml(registration.email)}</td>
      <td>${escapeHtml(registration.school)}</td>
      <td><span class="state ${active ? 'active' : 'pending'}">${active ? 'Aktif' : 'Trial / menunggu'}</span></td>
      <td>${escapeHtml(formatDate(registration.created_at))}</td>
      <td>${active
        ? `<form method="post" action="/revoke"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="email" value="${escapeHtml(registration.email)}"><button class="danger" type="submit">Cabut akses</button></form>`
        : `<form method="post" action="/approve"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="email" value="${escapeHtml(registration.email)}"><input type="hidden" name="school" value="${escapeHtml(registration.school)}"><button type="submit">Setujui</button></form>`}</td>
    </tr>`;
  }).join('') : '<tr><td class="empty" colspan="5">Belum ada pendaftar.</td></tr>';

  return pageShell('Dashboard lisensi', `<main>
    <div class="topline"><div><h1>Lisensi pengguna</h1><p>Persetujuan email membuka penggunaan tanpa batas trial 10 siswa.</p></div>
      <form class="logout" method="post" action="/logout"><input type="hidden" name="csrf" value="${csrf}"><button class="secondary" type="submit">Keluar</button></form>
    </div>
    ${message ? `<p class="notice" role="status">${escapeHtml(message)}</p>` : ''}
    ${error ? `<p class="notice error" role="alert">${escapeHtml(error)}</p>` : ''}
    <section class="panel" aria-labelledby="approve-title">
      <h2 id="approve-title">Setujui pembeli</h2>
      <form class="form-grid" method="post" action="/approve">
        <input type="hidden" name="csrf" value="${csrf}">
        <div><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required></div>
        <div><label for="school">Asal sekolah</label><input id="school" name="school" autocomplete="organization" required></div>
        <button type="submit">Setujui email</button>
      </form>
    </section>
    <section class="panel" aria-labelledby="list-title">
      <h2 id="list-title">Pendaftar (${registrations.length})</h2>
      <div class="table-wrap"><table><thead><tr><th>Email</th><th>Sekolah</th><th>Status</th><th>Terdaftar</th><th>Aksi</th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
  </main>`);
}

function cookieHeader(id, maxAge) {
  const secure = COOKIE_SECURE ? '; Secure' : '';
  return `admin_session=${encodeURIComponent(id)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

async function handle(request, response) {
  const url = new URL(request.url, 'http://localhost');
  const session = getSession(request);

  if (request.method === 'GET' && url.pathname === '/login') {
    return send(response, 200, loginPage());
  }

  if (request.method === 'POST' && url.pathname === '/login') {
    let form;
    try { form = await readForm(request); } catch (error) { return send(response, 400, loginPage(error.message)); }
    if (!equalSecret(form.username || '', ADMIN_USER) || !equalSecret(form.password || '', ADMIN_PASSWORD)) {
      return send(response, 401, loginPage('Username atau password salah.'));
    }
    const id = crypto.randomBytes(32).toString('hex');
    const csrf = crypto.randomBytes(32).toString('hex');
    sessions.set(id, { csrf, lastSeen: Date.now() });
    return redirect(response, '/', { 'Set-Cookie': cookieHeader(id, SESSION_TTL / 1000) });
  }

  if (!session) return redirect(response, '/login', { 'Set-Cookie': cookieHeader('', 0) });

  if (request.method === 'GET' && url.pathname === '/') {
    try {
      const result = await workerRequest('/admin/registrations');
      return send(response, 200, dashboardPage(session, result.registrations || [], url.searchParams.get('message') || ''));
    } catch (error) {
      return send(response, 502, dashboardPage(session, [], '', `Gagal mengambil data Worker: ${error.message}`));
    }
  }

  if (request.method === 'POST' && ['/approve', '/revoke', '/logout'].includes(url.pathname)) {
    let form;
    try { form = await readForm(request); } catch (error) { return send(response, 400, dashboardPage(session, [], '', error.message)); }
    if (!equalSecret(form.csrf || '', session.csrf)) return send(response, 403, dashboardPage(session, [], '', 'Sesi formulir tidak valid. Muat ulang halaman.'));

    if (url.pathname === '/logout') {
      sessions.delete(session.id);
      return redirect(response, '/login', { 'Set-Cookie': cookieHeader('', 0) });
    }

    try {
      if (url.pathname === '/approve') {
        await workerRequest('/admin/registrations/approve', 'POST', { email: form.email, school: form.school });
        return redirect(response, `/?message=${encodeURIComponent('Akses disetujui.')}`);
      }
      await workerRequest('/admin/registrations/revoke', 'POST', { email: form.email });
      return redirect(response, `/?message=${encodeURIComponent('Akses dicabut.')}`);
    } catch (error) {
      const result = await workerRequest('/admin/registrations').catch(() => ({ registrations: [] }));
      return send(response, 400, dashboardPage(session, result.registrations || [], '', error.message));
    }
  }

  return send(response, 404, pageShell('Tidak ditemukan', '<main><h1>Halaman tidak ditemukan</h1></main>'));
}

const server = http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    console.error(error);
    if (!response.headersSent) send(response, 500, pageShell('Kesalahan', '<main><h1>Terjadi kesalahan pada server.</h1></main>'));
    else response.end();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Dashboard admin berjalan di http://localhost:${PORT}`);
});
