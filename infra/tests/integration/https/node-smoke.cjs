// Read CA settings as the actual application runtime does at process startup.
const assert = require('node:assert/strict');
const tls = require('node:tls');

const host = process.argv[2];
const port = Number(process.argv[3] || 443);
assert.ok(host, 'Pass the public HTTPS hostname');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');

function handshake(options = {}) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({host, port, servername: host,
      rejectUnauthorized: true, ...options});
    socket.setTimeout(10000, () => socket.destroy(new Error('TLS timeout')));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      const result = {tls: socket.getProtocol(), authorized: socket.authorized};
      socket.end();
      resolve(result);
    });
  });
}

(async () => {
  const result = await handshake();
  assert.equal(result.authorized, true);
  await assert.rejects(handshake({servername: 'unknown.lan'}),
    {code: 'ERR_TLS_CERT_ALTNAME_INVALID'});
  // An explicit empty CA list ignores the normal roots and NODE_EXTRA_CA_CERTS.
  await assert.rejects(handshake({ca: []}), error =>
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
      'SELF_SIGNED_CERT_IN_CHAIN'].includes(error.code));
  assert.ok(tls.rootCertificates.length > 50, 'Public CA roots missing');
  console.log(JSON.stringify({host, runtime: 'node', ...result,
    public_roots: tls.rootCertificates.length, negative_checks: 'passed'}));
})().catch(error => { console.error(error); process.exitCode = 1; });
