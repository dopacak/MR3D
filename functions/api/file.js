// GET /api/file?k=<key>&t=<signature>: serves an upload only if the signed link is valid.
import { sign } from './quote.js';

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url), key = u.searchParams.get('k') || '', t = u.searchParams.get('t') || '';
  if (!key.startsWith('quotes/') || key.includes('..')) return new Response('Not found', { status: 404 });
  const good = await sign(env.SIGNING_SECRET, key);
  if (t.length !== good.length || t !== good) return new Response('Not found', { status: 404 });
  const obj = await env.UPLOADS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  const name = key.split('/').pop();
  return new Response(obj.body, { headers: {
    'content-type': obj.httpMetadata?.contentType || 'application/octet-stream',
    'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'private, no-store' } });
}
