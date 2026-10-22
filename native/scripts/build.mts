// Builds build/Release/sharelite_audio.node with the MSVC toolchain from
// Visual Studio (Build Tools). No Python/node-gyp or CMake required.
//
//   node scripts/build.ts [--debug]
//
// The addon only uses N-API (ABI-stable), so one binary works in Node and in
// any Electron version. It links N-API from "node.exe" with /DELAYLOAD and a
// hook that redirects to the host executable (electron.exe, ShareLite.exe).
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const debug = process.argv.includes('--debug');

if (process.platform !== 'win32') {
  console.log('sharelite native audio is Windows-only; skipping build.');
  process.exit(0);
}

function findVcvars(): string {
  const vswhere = join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );
  if (!existsSync(vswhere)) throw new Error('vswhere.exe not found: install Visual Studio Build Tools (C++).');
  const installs = execFileSync(vswhere, [
    '-latest',
    '-products',
    '*',
    '-requires',
    'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property',
    'installationPath',
  ])
    .toString()
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  for (const dir of installs) {
    const vcvars = join(dir, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (existsSync(vcvars)) return vcvars;
  }
  throw new Error('vcvars64.bat not found: install the "Desktop development with C++" workload.');
}

/** One .def with every N-API symbol (node_api + js_native_api), bound to NODE.EXE. */
function writeDef(target: string): void {
  const defDir = join(dirname(require.resolve('node-api-headers/package.json')), 'def');
  const symbols = new Set<string>();
  for (const file of ['node_api.def', 'js_native_api.def']) {
    for (const line of readFileSync(join(defDir, file), 'utf8').split(/\r?\n/)) {
      const s = line.trim();
      if (s && !/^(NAME|EXPORTS)\b/.test(s)) symbols.add(s);
    }
  }
  writeFileSync(target, `NAME NODE.EXE\nEXPORTS\n${[...symbols].join('\n')}\n`);
}

const build = join(root, 'build');
const objDir = join(build, debug ? 'obj-debug' : 'obj');
const outDir = join(build, 'Release');
mkdirSync(objDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
writeDef(join(build, 'node.def'));

const napiInclude = join(dirname(require.resolve('node-api-headers/package.json')), 'include');
const addonApiInclude = (require('node-addon-api') as { include_dir: string }).include_dir;
const sources = readdirSync(join(root, 'src'))
  .filter((f) => f.endsWith('.cpp'))
  .map((f) => `"${join(root, 'src', f)}"`);

const defines = ['NAPI_VERSION=8', 'NAPI_CPP_EXCEPTIONS', 'UNICODE', '_UNICODE', 'NOMINMAX', '_WIN32_WINNT=0x0A00'];
const cflags = [
  '/nologo',
  '/c',
  '/std:c++17',
  '/EHsc',
  '/W3',
  '/utf-8',
  debug ? '/Od /Zi /MTd' : '/O2 /MT',
  ...defines.map((d) => `/D${d}`),
  `/I"${napiInclude}"`,
  `/I"${addonApiInclude}"`,
  `/Fo"${objDir}\\\\"`,
];
const libs = ['delayimp.lib', 'ole32.lib', 'avrt.lib', 'mmdevapi.lib', 'user32.lib', 'advapi32.lib'];
const output = join(outDir, 'sharelite_audio.node');

const script = [
  '@echo off',
  `call "${findVcvars()}" >nul || exit /b 1`,
  `lib /nologo /def:"${join(build, 'node.def')}" /out:"${join(build, 'node.lib')}" /machine:x64 >nul || exit /b 1`,
  `cl ${cflags.join(' ')} ${sources.join(' ')} || exit /b 1`,
  `link /nologo /DLL /OUT:"${output}" "${objDir}\\*.obj" "${join(build, 'node.lib')}" ${libs.join(' ')} /DELAYLOAD:node.exe ${debug ? '/DEBUG' : ''} || exit /b 1`,
].join('\r\n');
const cmdFile = join(build, 'build.cmd');
writeFileSync(cmdFile, script);

const result = spawnSync('cmd.exe', ['/d', '/c', cmdFile], { stdio: 'inherit' });
if (result.status !== 0) {
  console.error('native build failed');
  process.exit(result.status ?? 1);
}
console.log(`built ${output}`);
