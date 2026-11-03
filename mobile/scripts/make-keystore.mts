// Creates the release signing key (mobile/sharelite-release.keystore) and
// mobile/keystore.properties with a random password. Both are gitignored:
// back them up. Without them no update can be installed over the app.
//
//   node scripts/make-keystore.mts
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const storeFile = 'sharelite-release.keystore';
const props = join(root, 'keystore.properties');

if (existsSync(join(root, storeFile)) || existsSync(props)) {
  console.error('A chave de assinatura já existe; nada a fazer.');
  process.exit(0);
}

const javaHome =
  process.env.JAVA_HOME ??
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Android', 'Android Studio', 'jbr');
const keytool = join(javaHome, 'bin', process.platform === 'win32' ? 'keytool.exe' : 'keytool');
const password = randomBytes(24).toString('base64url');

const result = spawnSync(
  keytool,
  [
    '-genkeypair',
    '-keystore',
    storeFile,
    '-alias',
    'sharelite',
    '-keyalg',
    'RSA',
    '-keysize',
    '4096',
    '-validity',
    '10000',
    '-storepass',
    password,
    '-keypass',
    password,
    '-dname',
    'CN=ShareLite',
  ],
  { cwd: root, stdio: 'inherit' },
);
if (result.status !== 0) process.exit(result.status ?? 1);

writeFileSync(
  props,
  `storeFile=${storeFile}\nstorePassword=${password}\nkeyAlias=sharelite\nkeyPassword=${password}\n`,
  { mode: 0o600 },
);
console.log(`Criados ${storeFile} e keystore.properties. Faça backup dos dois.`);
