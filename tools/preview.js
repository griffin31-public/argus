import {respond} from './site.js';
const port = Number(process.env.PORT || 8090);
if (!Number.isInteger(port) || port<1024 || port>65535) throw Error('Invalid preview port');
if (!await Bun.file('dist/index.html').exists()) throw Error('Run bun run build before preview');
const server = Bun.serve({
  hostname:'127.0.0.1', port,
  fetch(request) {
    const host = request.headers.get('host');
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return new Response('Forbidden',{status:403});
    return respond(request);
  },
});
console.log(`Argus website · http://localhost:${server.port} · loopback only`);
