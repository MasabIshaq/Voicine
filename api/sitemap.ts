import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPublicOriginFromHeaders, renderSitemapXml } from '../server/app.ts';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = getPublicOriginFromHeaders(req.headers);
  const xml = await renderSitemapXml(origin, req.headers);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.end(xml);
}
