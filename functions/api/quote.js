// POST /api/quote: saves uploads to R2 and emails a quote request with signed download links.
const MAX_TOTAL = 50 * 1024 * 1024, MAX_FILES = 10;
const OK_EXT = /\.(stl|3mf|step|stp|obj|pdf|png|jpe?g|gif|webp|heic|heif)$/i;
const clean = (v, n) => String(v ?? '').trim().slice(0, n);
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });

export async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestPost({ request, env }) {
  let form;
  try { form = await request.formData(); } catch { return json({ error: 'bad request' }, 400); }
  if (form.get('_gotcha')) return json({ ok: true }); // honeypot: pretend success

  const name = clean(form.get('name'), 100), email = clean(form.get('email'), 200);
  const phone = clean(form.get('phone'), 40), desc = clean(form.get('description'), 4000);
  const has = clean(form.get('has'), 60), material = clean(form.get('material'), 80);
  const qty = clean(form.get('quantity'), 6) || '1';
  if (!name || !desc || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'missing fields' }, 400);

  const files = form.getAll('files').filter(f => f && typeof f === 'object' && f.size > 0);
  if (files.length > MAX_FILES) return json({ error: 'too many files' }, 413);
  if (files.reduce((a, f) => a + f.size, 0) > MAX_TOTAL) return json({ error: 'files too large' }, 413);
  if (files.some(f => !OK_EXT.test(f.name))) return json({ error: 'file type not allowed' }, 415);

  const id = new Date().toISOString().slice(0, 10) + '-' + crypto.randomUUID().slice(0, 8);
  const origin = new URL(request.url).origin, links = [];
  try {
    for (const f of files) {
      const safe = f.name.replace(/[^\w.\-]+/g, '_').slice(-80);
      const key = `quotes/${id}/${safe}`;
      await env.UPLOADS.put(key, await f.arrayBuffer(), { httpMetadata: { contentType: f.type || 'application/octet-stream' } });
      const t = await sign(env.SIGNING_SECRET, key);
      links.push(`${safe} (${(f.size / 1048576).toFixed(1)} MB)\n${origin}/api/file?k=${encodeURIComponent(key)}&t=${t}`);
    }
    const text = [`New quote request ${id}`, '', `Name: ${name}`, `Email: ${email}`, `Phone: ${phone || '-'}`,
      `Has: ${has}`, `Material: ${material}`, `Quantity: ${qty}`, '', 'Description:', desc, '',
      files.length ? 'Files:\n' + links.join('\n\n') : 'No files attached.'].join('\n');
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: 'MR Technology Quotes <onboarding@resend.dev>', to: [env.NOTIFY_EMAIL],
        reply_to: email, subject: `Quote request: ${name} (${id})`, text })
    });
    if (!r.ok) throw new Error('email failed ' + r.status);
  } catch (e) {
    console.error(e);
    return json({ error: 'server error' }, 502);
  }
  return json({ ok: true });
}
