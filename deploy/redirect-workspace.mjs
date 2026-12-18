import {createServer} from 'node:http';

const meridianOrigin = 'https://meridian-retail-intelligence.onrender.com';

createServer((request, response) => {
  const incoming = new URL(meridianOrigin);
  const [pathname, ...query] = (request.url ?? '/').split('?');
  incoming.pathname = pathname;
  incoming.search = query.join('?');
  response.setHeader('Cache-Control', 'no-store');

  if (incoming.pathname === '/api/health') {
    response.writeHead(200, {'Content-Type': 'application/json'}).end('{"status":"ok"}');
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(410, {'Content-Type': 'application/json'}).end('{"error":"Open the main Meridian site to continue."}');
    return;
  }
  response.writeHead(302, {Location: incoming.href}).end();
}).listen(Number(process.env.PORT) || 3000, '0.0.0.0');
