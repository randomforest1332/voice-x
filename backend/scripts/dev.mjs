// One-command dev: open an ngrok tunnel, inject its public URL as
// PUBLIC_BASE_URL, and start the NestJS app in watch mode. On exit, the tunnel
// is torn down. Run with: `npm run dev`.
//
// The ngrok URL changes every restart (free tier), so re-import your phone
// number in the UI after each restart — the Voice webhook URL changes with it.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ngrok from '@ngrok/ngrok';

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = join(__dirname, '..', '.env');

// Minimal .env reader so the script can find NGROK_AUTHTOKEN / PORT without a
// dependency. Does not override values already present in the environment.
function loadEnv(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return;
  }
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trimStart().startsWith('#')) continue;
    const key = m[1];
    if (process.env[key] !== undefined) continue;
    process.env[key] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

loadEnv(envPath);

// The ngrok free tier allows only one online session, so stray agents from
// earlier runs cause "endpoint already online" errors. Clear them first.
// Disable with DEV_KILL_NGROK=false if you run ngrok separately on purpose.
function killStrayNgrok() {
  if ((process.env.DEV_KILL_NGROK ?? 'true').toLowerCase() === 'false') return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/IM', 'ngrok.exe', '/F'], { stdio: 'ignore' });
    } else {
      spawnSync('pkill', ['-f', 'ngrok'], { stdio: 'ignore' });
    }
  } catch {
    // best effort
  }
}

const PORT = parseInt(process.env.PORT ?? '3001', 10);
const authtoken = process.env.NGROK_AUTHTOKEN;

if (!authtoken) {
  console.error(
    '\n✖ NGROK_AUTHTOKEN is not set in backend/.env.\n' +
      '  Add it (get one at https://dashboard.ngrok.com) or use `npm run start:dev`\n' +
      '  and set PUBLIC_BASE_URL manually.\n',
  );
  process.exit(1);
}

let child = null;
let shuttingDown = false;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await ngrok.disconnect();
  } catch {
    // ignore
  }
  if (child && !child.killed) child.kill('SIGINT');
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

try {
  killStrayNgrok();
  const listener = await ngrok.forward({ addr: PORT, authtoken, proto: 'http' });
  const url = listener.url();

  console.log('\n──────────────────────────────────────────────────────────────');
  console.log(`  ngrok tunnel:   ${url}  →  http://localhost:${PORT}`);
  console.log(`  Voice webhook:  ${url}/api/telephony/voice`);
  console.log(`  Media stream:   ${url.replace(/^http/, 'ws')}/api/telephony/media`);
  console.log('  Import a Twilio number pointed at this URL. If the URL ever');
  console.log('  changes between restarts, just re-import the number.');
  console.log('──────────────────────────────────────────────────────────────\n');

  child = spawn('nest', ['start', '--watch'], {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, PUBLIC_BASE_URL: url },
  });

  child.on('exit', (code) => void shutdown(code ?? 0));
} catch (err) {
  const message = err?.message ?? String(err);
  console.error(`\n✖ Failed to start ngrok tunnel: ${message}`);
  if (/already online|ERR_NGROK_334|simultaneous/i.test(message)) {
    console.error(
      '  Another ngrok session is online for your account. Close it (or run\n' +
        '  `pkill -f ngrok`) and retry. The ngrok free tier allows one session.',
    );
  }
  console.error('');
  await shutdown(1);
}
