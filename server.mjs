// Optional Claude relay. Nothing is sent on startup or import.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const address = '127.0.0.1:4173';
const assets = new Map([
  ['index.html', 'text/html'],
  ['ledger.js', 'text/javascript'],
  ['dashboard.js', 'text/javascript'],
  ['dashboard.css', 'text/css'],
]);

export function createDashboard(env = process.env, request = fetch) {
  return createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (req.headers.host !== address) return send(403, { error: 'Use the loopback address.' });
    const asset = req.url === '/' ? 'index.html' : req.url.slice(1);
    if (req.method === 'GET' && assets.has(asset)) {
      try {
        return send(200, await readFile(new URL(asset, import.meta.url)), assets.get(asset));
      } catch {
        return send(404, { error: 'Missing dashboard file.' });
      }
    }
    if (req.method !== 'POST' || req.url !== '/insights') return send(404, { error: 'Unknown route.' });
    if (req.headers.origin !== 'http://' + address || req.headers['content-type'] !== 'application/json')
      return send(403, { error: 'Use the dashboard to request insights.' });
    if (!env.ANTHROPIC_API_KEY || !env.ANTHROPIC_MODEL)
      return send(503, { error: 'Set ANTHROPIC_API_KEY and ANTHROPIC_MODEL before starting the server.' });
    let prompt;
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 64000) return send(413, { error: 'Reduce the size of the summary.' });
      }
      prompt = JSON.parse(body).prompt;
      if (typeof prompt !== 'string' || !prompt.trim()) throw Error();
    } catch {
      return send(400, { error: 'Provide a text summary.' });
    }
    try {
      const response = await request('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
        headers: {
          'content-type': 'application/json',
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: env.ANTHROPIC_MODEL,
          max_tokens: 1200,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!response.ok)
        return send(502, {
          error: 'Claude returned ' + response.status + '. Check your API access, model and limits.',
        });
      const { content } = await response.json();
      const text = content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n');
      if (!text) throw Error();
      return send(200, { text });
    } catch {
      return send(502, { error: 'Claude was unavailable. Check your connection or try again later.' });
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  createDashboard().listen(4173, '127.0.0.1', () => console.log('Open http://127.0.0.1:4173'));
