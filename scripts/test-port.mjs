// Find a loopback port that is free on IPv4 and IPv6 so desktop tests can run
// while an installed app holds the default desktop port.
import net from 'node:net';

const DEFAULT_DESKTOP_PORT = 43117;

function tryListen(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', (error) => resolve({ ok: false, code: error.code || '' }));
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve({ ok: true }));
    });
  });
}

export async function findFreeTestPort() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const port = await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.once('error', reject);
      probe.listen({ port: 0, host: '127.0.0.1', exclusive: true }, () => {
        const address = probe.address();
        const selected = typeof address === 'object' && address ? address.port : 0;
        probe.close(() => resolve(selected));
      });
    });
    if (!port || port === DEFAULT_DESKTOP_PORT) continue;
    const ipv4 = await tryListen(port, '127.0.0.1');
    const ipv6 = await tryListen(port, '::1');
    const ipv6Unavailable = ipv6.code === 'EADDRNOTAVAIL' || ipv6.code === 'EAFNOSUPPORT';
    if (ipv4.ok && (ipv6.ok || ipv6Unavailable)) return port;
  }
  throw new Error('Could not find a free loopback port for desktop tests.');
}
