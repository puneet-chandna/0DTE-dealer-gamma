'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { startServer } = require('./server');

const run = (code, options) => startServer(process.execPath, ['-e', code, '--'], options);
const UNTIL_CLOSED = "process.stdin.resume().on('end', () => process.exit(0));";

test('gives the address and stops when asked', async () => {
  let exit = null;
  const server = run(`console.log('Starting');console.log('Ready at http://127.0.0.1:8733');${UNTIL_CLOSED}`, { onExit: (code) => { exit = code; } });
  assert.deepEqual(await server.ready, { address: 'http://127.0.0.1:8733', shared: false });
  await server.stop();
  assert.equal(exit, 0);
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
