#!/usr/bin/env node
// Launch Blender headless to (re)build a TYNE CITY asset.
//
//   npm run assets:blender                         # build + export + renders for the default asset
//   npm run assets:blender -- --asset NAME --no-render
//   npm run assets:blender -- --library [NAME ...]  # game library: props, character, landmarks
//   npm run assets:blender -- --viewport           # also capture a real Blender viewport screenshot (opens a window)
//
// Blender is located from $BLENDER_EXE, then tools/blender/blender.config.json.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const config = JSON.parse(readFileSync(join(here, 'blender.config.json'), 'utf8'));
const blender = process.env.BLENDER_EXE || config.blender;
if (!existsSync(blender)) {
  console.error(`Blender not found at "${blender}". Install Blender ${config.version} or set BLENDER_EXE.`);
  process.exit(1);
}

const args = process.argv.slice(2);
const viewport = args.includes('--viewport');
const passThrough = args.filter((a) => a !== '--viewport');
const asset = passThrough[passThrough.indexOf('--asset') + 1] && passThrough.includes('--asset')
  ? passThrough[passThrough.indexOf('--asset') + 1] : config.defaultAsset;

function run(label, blenderArgs) {
  console.log(`\n> ${label}`);
  const started = Date.now();
  const result = spawnSync(blender, blenderArgs, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const reportLines = out.split(/\r?\n/).filter((l) => l.startsWith('TYNE_REPORT '));
  if (result.status !== 0) {
    console.error(out.split(/\r?\n/).slice(-40).join('\n'));
    process.exit(result.status ?? 1);
  }
  for (const l of reportLines) console.log(l.slice('TYNE_REPORT '.length));
  console.log(`  done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

if (args.includes('--library')) {
  const names = args.filter((a) => !a.startsWith('--'));
  run(`Build library ${names.join(' ')}`, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', join(here, 'build_library.py'), '--', ...names]);
  process.exit(0);
}
run(`Build ${asset}`, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', join(here, 'build_asset.py'), '--', '--asset', asset, ...passThrough]);
if (viewport) {
  run('Viewport screenshot', [
    join(here, 'build', `${asset}.blend`), '--window-geometry', '0', '0', '1600', '1000',
    '--python', join(here, 'viewport_screenshot.py'), '--', '--asset', asset,
  ]);
}
