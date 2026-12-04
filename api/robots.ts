import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPublicOriginFromHeaders } from '../server/app.ts';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const origin = getPublicOriginFromHeaders(req.headers);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.end(`User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`);
}
