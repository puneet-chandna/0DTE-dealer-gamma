'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const { startServer, watchShared } = require('./server');

const run = (code, options) => startServer(process.execPath, ['-e', code, '--'], options);
const UNTIL_CLOSED = "process.stdin.resume().on('end', () => process.exit(0));";

test('gives the address and stops when asked', async () => {
  let exits = 0;
  const server = run(`console.log('Starting');console.log('Ready at http://127.0.0.1:8733');${UNTIL_CLOSED}`, { onExit: () => { exits += 1; } });
  assert.deepEqual(await server.ready, { address: 'http://127.0.0.1:8733', shared: false });
  assert.equal(await server.stop(), 0);
  assert.equal(exits, 0, 'closing on request is not a crash');
});

test('reports a server that stops by itself', async () => {
  const code = await new Promise((resolve) => run("console.log('Ready at http://127.0.0.1:8733');setTimeout(() => process.exit(5), 50)", { onExit: resolve }));
  assert.equal(code, 5);
});

test('uses a server that is already running', async () => {
  let exits = 0;
  const server = run("console.log('Already running at http://127.0.0.1:8733')", { onExit: () => { exits += 1; } });
  assert.deepEqual(await server.ready, { address: 'http://127.0.0.1:8733', shared: true });
  await server.stop();
  assert.equal(exits, 0, 'stepping aside is not a crash');
});

test('passes on the reason when the server cannot start', async () => {
  await assert.rejects(run("console.error('database is locked');process.exit(3)").ready, /code 3[^]*database is locked/);
});

test('gives up on a server that never answers', async () => {
  await assert.rejects(run(UNTIL_CLOSED, { timeout: 200 }).ready, /too long/);
});

test('reports a missing program', async () => {
  await assert.rejects(startServer('/no/such/program', []).ready, /ENOENT/);
});

test('notices when a shared server closes, and not before', async (t) => {
  let answer = '{"app":"rehedge"}';
  const shared = http.createServer((_request, reply) => reply.end(answer));
  t.after(() => { shared.close(); shared.closeAllConnections(); });
  await new Promise((resolve) => shared.listen(0, '127.0.0.1', resolve));
  let gone = 0;
  let notice;
  const noticed = new Promise((resolve) => { notice = resolve; });
  const stopWatching = watchShared(`http://127.0.0.1:${shared.address().port}`, () => { gone += 1; notice(); }, { every: 20 });
  t.after(stopWatching);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(gone, 0);
  answer = '{"app":"something else"}'; // Another program has taken the port.
  await noticed;
  assert.equal(gone, 1);
});
