const jsonHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: jsonHeaders });
}

async function readBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : null;
  } catch {
    return null;
  }
}

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
}

function normalizeSchool(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, 160);
}

function authorizeAdmin(request, env) {
  const expected = env.LICENSE_ADMIN_TOKEN;
  return Boolean(expected && request.headers.get('Authorization') === `Bearer ${expected}`);
}

async function register(request, env) {
  const body = await readBody(request);
  const email = normalizeEmail(body?.email);
  const school = normalizeSchool(body?.school);
  if (!email || !school) return json({ registered: false, error: 'Email dan asal sekolah wajib diisi dengan benar.' }, 400);

  const schoolNorm = school.toLocaleLowerCase('id-ID');
  const existing = await env.DB.prepare(
    'SELECT school_norm, active FROM registrations WHERE email = ? LIMIT 1'
  ).bind(email).first();

  if (existing && existing.school_norm !== schoolNorm) {
    return json({ registered: false, error: 'Email ini terdaftar dengan asal sekolah berbeda. Hubungi penjual.' }, 409);
  }

  if (!existing) {
    await env.DB.prepare(
      'INSERT INTO registrations (email, school, school_norm, active) VALUES (?, ?, ?, 0)'
    ).bind(email, school, schoolNorm).run();
  }

  return json({ registered: true, licensed: existing?.active === 1 });
}

async function approveRegistration(request, env) {
  if (!authorizeAdmin(request, env)) return json({ error: 'Tidak diizinkan.' }, 401);
  const body = await readBody(request);
  const email = normalizeEmail(body?.email);
  const school = normalizeSchool(body?.school);
  if (!email || !school) return json({ error: 'Email dan asal sekolah wajib diisi dengan benar.' }, 400);

  await env.DB.prepare(
    `INSERT INTO registrations (email, school, school_norm, active)
     VALUES (?, ?, ?, 1)
     ON CONFLICT(email) DO UPDATE SET school = excluded.school, school_norm = excluded.school_norm, active = 1`
  ).bind(email, school, school.toLocaleLowerCase('id-ID')).run();
  return json({ approved: true, email, school });
}

async function revokeRegistration(request, env) {
  if (!authorizeAdmin(request, env)) return json({ error: 'Tidak diizinkan.' }, 401);
  const body = await readBody(request);
  const email = normalizeEmail(body?.email);
  if (!email) return json({ error: 'Email tidak valid.' }, 400);

  const result = await env.DB.prepare('UPDATE registrations SET active = 0 WHERE email = ?').bind(email).run();
  if (!result.meta.changes) return json({ error: 'Email belum terdaftar.' }, 404);
  return json({ revoked: true, email });
}

async function listRegistrations(request, env) {
  if (!authorizeAdmin(request, env)) return json({ error: 'Tidak diizinkan.' }, 401);
  const result = await env.DB.prepare(
    'SELECT email, school, active, created_at FROM registrations ORDER BY created_at DESC, email ASC LIMIT 500'
  ).all();
  return json({ registrations: result.results || [] });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/v1/register') return register(request, env);
    if (request.method === 'GET' && url.pathname === '/admin/registrations') return listRegistrations(request, env);
    if (request.method === 'POST' && url.pathname === '/admin/registrations/approve') return approveRegistration(request, env);
    if (request.method === 'POST' && url.pathname === '/admin/registrations/revoke') return revokeRegistration(request, env);
    return json({ error: 'Endpoint tidak ditemukan.' }, 404);
  }
};
