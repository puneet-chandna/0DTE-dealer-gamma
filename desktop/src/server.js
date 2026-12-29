'use strict';

const { spawn } = require('node:child_process');

const READY = /(?:Ready|Already running) at (http:\/\/127\.0\.0\.1:\d+)/;

/**
 * Starts the bundled server and resolves with its address.
 * It watches our end of its input, so it stops with this app even if the app crashes.
 */
function startServer(program, args, { onExit = () => {}, timeout = 180_000 } = {}) {
  const child = spawn(program, [...args, '--with-parent', '--no-open'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  let address = null;
  let shared = false; // Another copy already serves the page, so ours steps aside and exits.

  const ready = new Promise((resolve, reject) => {
    const fail = (reason) => reject(new Error([reason, output.trim().slice(-1500)].filter(Boolean).join('\n\n')));
    const timer = setTimeout(() => { child.kill(); fail('The data server took too long to start.'); }, timeout);
    const read = (chunk) => {
      output = (output + chunk).slice(-8000);
      const match = !address && READY.exec(output);
      if (!match) return;
      address = match[1];
      clearTimeout(timer);
      shared = output.includes('Already running');
      resolve({ address, shared });
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.stderr.setEncoding('utf8').on('data', read);
    child.on('error', (error) => { clearTimeout(timer); fail(error.message); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!address) fail(`The data server stopped while starting (code ${code}).`);
      else if (!shared) onExit(code);
    });
  });

  const stop = () => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const force = setTimeout(() => child.kill('SIGKILL'), 8000);
    child.once('exit', () => { clearTimeout(force); resolve(); });
    child.stdin.end();
  });

  return { ready, stop };
}

/** Calls back once when a server started by another copy has stopped answering. Returns a way to stop watching. */
function watchShared(address, onGone, { every = 5000, misses = 3 } = {}) {
  let missed = 0;
  let timer = null;
  let watching = true;
  const check = async () => {
    const answered = await fetch(`${address}/health`, { signal: AbortSignal.timeout(every) }).then((reply) => reply.ok, () => false);
    if (!watching) return;
    missed = answered ? 0 : missed + 1;
    if (missed >= misses) { watching = false; onGone(); } else timer = setTimeout(check, every);
  };
  timer = setTimeout(check, every);
  return () => { watching = false; clearTimeout(timer); };
}

module.exports = { startServer, watchShared };
