// Runs Gradle in android/ with the JDK and SDK that Android Studio installs,
// so a plain terminal works without setting JAVA_HOME/ANDROID_HOME by hand.
//
//   node scripts/gradle.mts assembleRelease
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const env = { ...process.env };

if (!env.JAVA_HOME) {
  const jbr = join(env.ProgramFiles ?? 'C:\\Program Files', 'Android', 'Android Studio', 'jbr');
  if (existsSync(jbr)) env.JAVA_HOME = jbr;
}
if (!env.ANDROID_HOME) {
  const sdk = join(env.LOCALAPPDATA ?? '', 'Android', 'Sdk');
  if (existsSync(sdk)) env.ANDROID_HOME = sdk;
}
if (!env.JAVA_HOME || !env.ANDROID_HOME) {
  console.error(
    'Android Studio (JDK + SDK) não encontrado. Instale o Android Studio ou defina JAVA_HOME e ANDROID_HOME.',
  );
  process.exit(1);
}

// Absolute path: cmd.exe may not search the working directory.
const gradlew = join(root, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const result = spawnSync(gradlew, [...process.argv.slice(2), '--console=plain'], {
  cwd: join(root, 'android'),
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
// The APK to hand out: mobile/release/ShareLite-<version>.apk
if (result.status === 0 && process.argv.includes('assembleRelease')) {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  const apk = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  mkdirSync(join(root, 'release'), { recursive: true });
  // Emulator builds (x86_64) get their own name so they are not handed out by mistake.
  const emulator = process.argv.some((arg) => arg.includes('reactNativeArchitectures=x86'));
  const out = join(root, 'release', `ShareLite-${version}${emulator ? '-emulator' : ''}.apk`);
  copyFileSync(apk, out);
  console.log(`APK: ${out}`);
}
process.exit(result.status ?? 1);
