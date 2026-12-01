import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runCmd(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', windowsHide: true });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

function resolveRustRunner() {
  const home = os.homedir();
  const rustc = process.platform === 'win32' && fs.existsSync(path.join(home, '.cargo', 'bin', 'rustc.exe'))
    ? path.join(home, '.cargo', 'bin', 'rustc.exe')
    : 'rustc';
  const rustup = process.platform === 'win32' && fs.existsSync(path.join(home, '.cargo', 'bin', 'rustup.exe'))
    ? path.join(home, '.cargo', 'bin', 'rustup.exe')
    : 'rustup';
  return { rustc, rustup };
}

function compileAndTestRust(srcRel, outName) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ropilot-ag-test-'));
  const ext = process.platform === 'win32' ? '.exe' : '';
  const outExe = path.join(tmpDir, `${outName}${ext}`);
  const srcPath = path.join(ROOT, srcRel);
  const { rustc, rustup } = resolveRustRunner();

  try {
    let compile = spawnSync(rustc, ['--edition', '2021', '--test', '-D', 'warnings', srcPath, '-o', outExe], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (compile.status !== 0 && process.platform === 'win32') {
      compile = spawnSync(
        rustup,
        ['run', 'stable-x86_64-pc-windows-gnu', 'rustc', '--edition', '2021', '--test', '-D', 'warnings', srcPath, '-o', outExe],
        { encoding: 'utf8', windowsHide: true }
      );
    }
    if (compile.status !== 0) {
      throw new Error(`Failed compiling ${srcRel}:\n${compile.stderr || compile.stdout}`);
    }
    runCmd(outExe, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

console.log('1. Checking JavaScript syntax...');
runCmd(process.execPath, ['--check', path.join(ROOT, 'patcher', 'patch_asar.mjs')]);
runCmd(process.execPath, ['--check', path.join(ROOT, 'tests', 'run_tests.mjs')]);

console.log('2. Checking patcher assertions...');
const patcherSrc = fs.readFileSync(path.join(ROOT, 'patcher', 'patch_asar.mjs'), 'utf8');
assert.ok(patcherSrc.includes('btn-install-provider-antigravity'));
assert.ok(patcherSrc.includes('btn-auth-provider-antigravity'));
assert.ok(patcherSrc.includes('SeReal'));
assert.ok(patcherSrc.includes('get-agy-status'));
assert.ok(patcherSrc.includes('overwrite your Antigravity customization'));

console.log('3. Compiling and running Rust unit tests...');
compileAndTestRust(path.join('src', 'bridge.rs'), 'bridge_test');
compileAndTestRust(path.join('src', 'router.rs'), 'router_test');

console.log('All repository tests passed.');
