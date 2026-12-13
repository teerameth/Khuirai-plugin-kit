import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, caseClash } from '../tools/check.mjs';

const STARTER = new URL('../plugin/', import.meta.url).pathname;
function copyStarter() {
  const dir = mkdtempSync(join(tmpdir(), 'kr-check-'));
  cpSync(STARTER, dir, { recursive: true });
  return dir;
}

test('the starter plugin passes with no errors or warnings', () => {
  assert.deepEqual(check(STARTER), { errors: [], warnings: [] });
});

test('flags network, storage, inline script and outside URLs', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, 'bad.js'), "fetch('https://tracker.example/x'); localStorage.setItem('id', 1); new WebSocket('wss://x');");
  writeFileSync(join(dir, 'index.html'), '<html><script>alert(1)</script><img src="https://cdn.example/a.png"><button onclick="x()"></button></html>');
  writeFileSync(join(dir, 'style.css'), "@font-face { src: url('https://fonts.example/f.woff2'); }");
  const { errors } = check(dir);
  for (const needle of ['fetch()', 'persistent storage', 'WebSocket', 'inline <script>', 'outside URL in markup', 'inline event handler', 'outside URL in CSS']) {
    assert.ok(errors.some(e => e.includes(needle)), `expected an error mentioning ${needle}: ${errors.join('\n')}`);
  }
});

test('commented-out code is not flagged', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, 'ok.js'), "// fetch('https://x.example')\n/* localStorage */\nconsole.log(1);");
  assert.deepEqual(check(dir).errors, []);
});

test('manifest rules: id, version, capabilities, no contact details', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, 'khuirai-plugin.json'), JSON.stringify({ id: 'Bad Id', name: 'x', version: '1', capabilities: ['game.transport.v1'], contact: 'a@b.c' }));
  const { errors } = check(dir);
  assert.ok(errors.some(e => e.startsWith('manifest id')));
  assert.ok(errors.some(e => e.startsWith('manifest version')));
  assert.ok(errors.some(e => e.startsWith('manifest capabilities')));
  assert.ok(errors.some(e => e.includes('contact details')));
});

test('hidden files and disallowed types are rejected', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, '.env'), 'SECRET=1');
  writeFileSync(join(dir, 'run.sh'), 'echo');
  const { errors } = check(dir);
  assert.ok(errors.some(e => e.startsWith('.env')));
  assert.ok(errors.some(e => e.startsWith('run.sh')));
});

test('innerHTML is a warning, not an error', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, 'ui.js'), "el.innerHTML = '<b>hi</b>';");
  const { errors, warnings } = check(dir);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some(w => w.includes('HTML injection')));
});

test('a // inside a string does not hide banned code after it', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, 'sneaky.js'), "var u = '//'; localStorage.x = 1;");
  assert.ok(check(dir).errors.some(e => e.includes('persistent storage')));
});

test('navigation writes are flagged, reads are not', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, 'nav.js'), "var here = location.href; if (location.href === here) {}");
  assert.deepEqual(check(dir).errors, []);
  writeFileSync(join(dir, 'nav.js'), "location.href = 'https://x.example'; top.location.reload();");
  assert.ok(check(dir).errors.some(e => e.includes('navigation')));
});

test('protocol-relative fetch, remote import and scripted SVG are flagged', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, 'net.js'), "fetch('//x.example/a'); import('https://cdn.example/m.js');");
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const { errors } = check(dir);
  assert.ok(errors.some(e => e.includes('fetch()')));
  assert.ok(errors.some(e => e.includes('import from')));
  assert.ok(errors.some(e => e.startsWith('icon.svg')));
});

test('manifest must list web among platforms', () => {
  const dir = copyStarter();
  const manifest = JSON.parse(readFileSync(join(dir, 'khuirai-plugin.json'), 'utf8'));
  writeFileSync(join(dir, 'khuirai-plugin.json'), JSON.stringify({ ...manifest, platforms: ['android'] }));
  assert.ok(check(dir).errors.some(e => e.startsWith('manifest platforms')));
});

test('plugin ids must be hostname labels', () => {
  const dir = copyStarter();
  const manifest = JSON.parse(readFileSync(join(dir, 'khuirai-plugin.json'), 'utf8'));
  for (const id of ['dice_v2', 'dice-', 'Dice']) {
    writeFileSync(join(dir, 'khuirai-plugin.json'), JSON.stringify({ ...manifest, id }));
    assert.ok(check(dir).errors.some(e => e.startsWith('manifest id')), id);
  }
});

test('reserved ids, try- prefix and macOS metadata are refused', () => {
  for (const id of ['try-dice', 'admin']) {
    const dir = copyStarter();
    const m = JSON.parse(readFileSync(join(dir, 'khuirai-plugin.json'), 'utf8'));
    writeFileSync(join(dir, 'khuirai-plugin.json'), JSON.stringify({ ...m, id }));
    assert.ok(check(dir).errors.some(e => e.includes('id')), id);
  }
  const dir = copyStarter();
  mkdirSync(join(dir, '__MACOSX'));
  writeFileSync(join(dir, '__MACOSX', 'x.txt'), 'x');
  assert.ok(check(dir).errors.some(e => e.includes('__MACOSX')));
});

test('a bare .DS_Store gives exactly one error', () => {
  const dir = copyStarter();
  writeFileSync(join(dir, '.DS_Store'), 'x');
  const { errors } = check(dir);
  assert.deepEqual(errors.filter(e => e.startsWith('.DS_Store')), ['.DS_Store: macOS metadata — remove it before zipping']);
  assert.equal(errors.length, 1, errors.join('\n'));
});

test('only the root index.html may be HTML, and .md is not a bundle file', () => {
  // The plugin host serves neither; refuse them so nothing changes between try-out and approval.
  for (const name of ['about.html', 'sub/index.html', 'README.md', 'docs/notes.md']) {
    const dir = copyStarter();
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), '<p>x</p>');
    const { errors } = check(dir);
    assert.ok(errors.some(e => e.startsWith(name)), `${name}: ${errors.join('\n')}`);
  }
});

test('file names follow the hosting rule (letters, digits, . _ @ -)', () => {
  for (const name of ['my file.png', 'a+b.js', 'ไทย.png', '_x.js', 'img/a b/c.png']) {
    const dir = copyStarter();
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), 'x');
    const { errors } = check(dir);
    assert.ok(errors.some(e => e.startsWith(name) && e.includes('letters A-Z, digits')), `${name}: ${errors.join('\n')}`);
  }
  const dir = copyStarter();
  mkdirSync(join(dir, 'img'));
  writeFileSync(join(dir, 'img', 'a-b_c.d@2x.png'), 'x');
  assert.deepEqual(check(dir).errors, []);
});

test('names that differ only in letter case are refused', () => {
  // A case-insensitive disk cannot hold both, so the rule is tested on paths directly.
  assert.deepEqual(caseClash(['app.js', 'img/a.png', 'App.js']), ['app.js', 'App.js']);
  assert.deepEqual(caseClash(['img/a.png', 'IMG/b.png']), ['img', 'IMG']);
  assert.equal(caseClash(['img/a.png', 'img/b.png', 'index.html']), null);
});
