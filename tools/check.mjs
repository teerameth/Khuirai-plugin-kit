#!/usr/bin/env node
// Pre-submission check for a KhuiRai HTML5 plugin folder.
//   node tools/check.mjs [plugin-folder]      (default: plugin/)
// Catches what the hosting policy would block anyway (so you find out locally) and what the
// privacy review rejects. Passing it is required, not sufficient: a human still reviews.
import { readFileSync, readdirSync, lstatSync, existsSync } from 'node:fs';
import { join, relative, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The id becomes the plugin's own hostname label, so no underscore and no edge hyphen.
const ID_RE = /^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const RESERVED_IDS = new Set(['www', 'api', 'admin', 'app', 'assets', 'cdn', 'mail', 'plugins', 'static']);
const MAX_FILES = 500;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const CAPABILITIES = new Set(['send', 'publish', 'state.read', 'state.write', 'audio.volume']);
const LAYOUTS = new Set(['overlay', 'immersive']);
// No .md: the plugin host never serves it. Only the root index.html may be HTML (checked below).
const ALLOWED_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg',
  '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.ogg', '.wav', '.m4a', '.webm', '.mp4', '.wasm', '.txt']);
// What the plugin host accepts for every folder and file name, and for the whole path.
export const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/;
export const MAX_PATH_BYTES = 512;
const SOFT_BYTES = 5 * 1024 * 1024;
const HARD_BYTES = 20 * 1024 * 1024;

// [pattern, message] — each is a privacy or hosting-policy failure.
const CODE_RULES = [
  [/\bfetch\s*\(\s*['"`](?:https?:)?\/\//, 'fetch() to an outside address — bundles may only load their own files'],
  [/\bimport\s*(?:\(\s*|[\w*{}\s,]+from\s*)['"`](?:https?:)?\/\//, 'import from an outside address — bundle the module'],
  [/\bXMLHttpRequest\b/, 'XMLHttpRequest — use the bridge, not the network'],
  [/\bnew\s+WebSocket\b/, 'WebSocket — plugins cannot open their own connections; use send/publish'],
  [/\bEventSource\b/, 'EventSource — plugins cannot open their own connections'],
  [/\bsendBeacon\b/, 'navigator.sendBeacon — no analytics or beacons'],
  [/\bRTCPeerConnection\b/, 'RTCPeerConnection — no peer connections outside the room'],
  [/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\bdocument\.cookie\b|\bcaches\.open\b/,
    'persistent storage — every plugin shares one origin, so anything stored is readable by other plugins; keep data in room state'],
  [/\beval\s*\(|\bnew\s+Function\s*\(/, 'eval / new Function — blocked by the bundle policy'],
  [/\bgetUserMedia\b|\bgeolocation\b/, 'microphone, camera or location access — denied to plugins'],
  [/\bwindow\.open\s*\(|\blocation\.(?:assign|replace)\s*\(|\blocation(?:\.href)?\s*=(?!=)|\btop\.location\b/,
    'navigation or pop-ups — a plugin must stay inside its frame'],
  [/\bimportScripts\s*\(\s*['"`]https?:/, 'importScripts from an outside address'],
];
const MARKUP_RULES = [
  [/<script\b(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i, 'inline <script> — move it into a .js file loaded with <script src>'],
  [/\b(?:src|href|action|poster|data)\s*=\s*["']\s*(?:https?:)?\/\//i, 'outside URL in markup — ship the file inside the bundle'],
  [/\son[a-z]+\s*=\s*["']/i, 'inline event handler attribute (onclick=…) — use addEventListener in a .js file'],
  [/<(?:iframe|object|embed|form)\b/i, 'iframe/object/embed/form — not allowed in a plugin'],
];
const CSS_RULES = [
  [/url\(\s*["']?\s*(?:https?:)?\/\//i, 'outside URL in CSS — ship fonts and images inside the bundle'],
  [/@import\s+(?:url\()?\s*["']?\s*(?:https?:)?\/\//i, 'outside @import in CSS'],
];

function walk(dir, root = dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = lstatSync(full);
    const rel = relative(root, full).split('\\').join('/');
    if (stat.isSymbolicLink()) out.push({ rel, symlink: true });
    else if (stat.isDirectory()) walk(full, root, out);
    else out.push({ rel, full, size: stat.size });
  }
  return out;
}

/** Why the plugin host would refuse `rel` as a file path, or null. */
export function nameProblem(rel) {
  if (Buffer.byteLength(rel, 'utf8') > MAX_PATH_BYTES) return `path longer than ${MAX_PATH_BYTES} bytes`;
  for (const segment of rel.split('/')) {
    if (!SEGMENT_RE.test(segment)) {
      return `the name ${JSON.stringify(segment)} may use only letters A-Z, digits and . _ @ - ` +
        '(starting with a letter or digit); the plugin host refuses anything else';
    }
  }
  return null;
}

/** The first two paths (files or the folders they imply) that differ only in letter case, or null. */
export function caseClash(paths) {
  const seen = new Map();
  for (const path of paths) {
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const name = parts.slice(0, i).join('/');
      const key = name.toLowerCase();
      const other = seen.get(key);
      if (other === undefined) seen.set(key, name);
      else if (other !== name) return [other, name];
    }
  }
  return null;
}

/** Removes comments but keeps strings, so a '//' inside a string cannot hide the code after it. */
function stripComments(js) {
  let out = '';
  for (let i = 0; i < js.length; i++) {
    const c = js[i], n = js[i + 1];
    if (c === '"' || c === "'" || c === '`') {
      const start = i;
      for (i++; i < js.length && js[i] !== c; i++) if (js[i] === '\\') i++;
      out += js.slice(start, i + 1);
    } else if (c === '/' && n === '/') {
      while (i < js.length && js[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && n === '*') {
      const end = js.indexOf('*/', i + 2);
      i = end === -1 ? js.length : end + 1;
      out += ' ';
    } else out += c;
  }
  return out;
}

export function check(dir) {
  const errors = [];
  const warnings = [];
  if (!existsSync(dir)) return { errors: [`folder not found: ${dir}`], warnings };
  const files = walk(dir);
  const names = files.map(f => f.rel);

  if (!names.includes('index.html')) errors.push('index.html is missing at the bundle root');
  if (!names.includes('khuirai-plugin.json')) errors.push('khuirai-plugin.json is missing (see docs/submitting.md)');

  if (files.length > MAX_FILES) errors.push(`${files.length} files; the limit is ${MAX_FILES}`);
  if (names.some(n => n.split('/').includes('__MACOSX'))) errors.push('__MACOSX/ metadata folder — remove it before zipping');
  let total = 0;
  for (const f of files) {
    if (f.symlink) { errors.push(`${f.rel}: symbolic links are not allowed`); continue; }
    total += f.size;
    if (f.rel.split('/').some(part => part.startsWith('.'))) {
      // One error per hidden file: it is never served, so its type and name do not matter.
      errors.push(f.rel.split('/').pop() === '.DS_Store' ? `${f.rel}: macOS metadata — remove it before zipping` : `${f.rel}: hidden files are not allowed in a bundle`);
      continue;
    }
    if (f.rel.split('/').includes('__MACOSX')) continue;
    const badName = nameProblem(f.rel);
    if (badName) errors.push(`${f.rel}: ${badName}`);
    if (!ALLOWED_EXT.has(extname(f.rel).toLowerCase())) errors.push(`${f.rel}: file type not allowed`);
    else if (extname(f.rel).toLowerCase() === '.html' && f.rel !== 'index.html') {
      errors.push(`${f.rel}: only the root index.html may be an HTML page; the plugin host never serves other .html files`);
    }
    if (/\.map$/.test(f.rel)) warnings.push(`${f.rel}: source maps ship your source; fine, but intentional?`);

    const ext = extname(f.rel).toLowerCase();
    if (ext === '.svg') {
      // An SVG opened directly runs its scripts on the shared plugin origin.
      const svg = readFileSync(f.full, 'utf8');
      if (/<script\b|\son[a-z]+\s*=|<foreignObject\b|(?:href|src)\s*=\s*["']\s*(?:https?:|javascript:)?\/\//i.test(svg) || /javascript:/i.test(svg)) {
        errors.push(`${f.rel}: SVG with scripts, event handlers, foreignObject or outside links`);
      }
      continue;
    }
    if (!['.html', '.js', '.mjs', '.css'].includes(ext)) continue;
    const text = readFileSync(f.full, 'utf8');
    const rules = ext === '.html' ? MARKUP_RULES : ext === '.css' ? CSS_RULES : CODE_RULES;
    const subject = ext === '.js' || ext === '.mjs' ? stripComments(text) : text.replace(/<!--[\s\S]*?-->/g, '');
    for (const [pattern, message] of rules) if (pattern.test(subject)) errors.push(`${f.rel}: ${message}`);
    if ((ext === '.js' || ext === '.mjs') && /\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write/.test(subject)) {
      warnings.push(`${f.rel}: HTML injection API — never pass names, chat or payloads to it; prefer textContent`);
    }
    if (ext === '.html' && /<style\b/i.test(subject)) warnings.push(`${f.rel}: inline <style> is allowed, a .css file is easier to review`);
  }
  const clash = caseClash(names);
  if (clash) errors.push(`${clash[1]}: differs only in letter case from ${clash[0]}; rename one`);
  if (total > HARD_BYTES) errors.push(`bundle is ${(total / 1048576).toFixed(1)} MB; the limit is 20 MB`);
  else if (total > SOFT_BYTES) warnings.push(`bundle is ${(total / 1048576).toFixed(1)} MB; phones load it over mobile data — aim for under 5 MB`);

  if (names.includes('khuirai-plugin.json')) {
    let manifest = null;
    try { manifest = JSON.parse(readFileSync(join(dir, 'khuirai-plugin.json'), 'utf8')); }
    catch { errors.push('khuirai-plugin.json is not valid JSON'); }
    if (manifest) {
      if (!ID_RE.test(manifest.id ?? '')) errors.push('manifest id must match ' + ID_RE);
      else if (manifest.id.startsWith('try-')) errors.push('manifest id must not start with "try-" (reserved for try-out rooms)');
      else if (RESERVED_IDS.has(manifest.id)) errors.push(`manifest id "${manifest.id}" is reserved`);
      if (typeof manifest.name !== 'string' || !manifest.name || manifest.name.length > 120) errors.push('manifest name: 1–120 characters');
      if (!VERSION_RE.test(manifest.version ?? '')) errors.push('manifest version must be x.y.z');
      if (!Array.isArray(manifest.capabilities) || manifest.capabilities.some(c => !CAPABILITIES.has(c))) {
        errors.push('manifest capabilities: only ' + [...CAPABILITIES].join(', '));
      }
      if (!Array.isArray(manifest.platforms) || !manifest.platforms.includes('web') ||
          manifest.platforms.some(p => !['web', 'android', 'ios'].includes(p))) {
        errors.push('manifest platforms: must include "web"; allowed web, android, ios');
      }
      if (manifest.layout !== undefined && !LAYOUTS.has(manifest.layout)) errors.push('manifest layout: overlay or immersive');
      if (manifest.contact !== undefined) errors.push('manifest must not carry contact details; the portal shows the developer name you type at upload');
    }
  }

  const sdk = join(dir, 'khuirai-sdk.js');
  const canonical = fileURLToPath(new URL('../sdk/khuirai-sdk.js', import.meta.url));
  if (existsSync(sdk) && existsSync(canonical) && readFileSync(sdk, 'utf8') !== readFileSync(canonical, 'utf8')) {
    warnings.push('khuirai-sdk.js differs from sdk/khuirai-sdk.js — copy the current SDK unmodified');
  }
  return { errors, warnings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? 'plugin');
  const { errors, warnings } = check(dir);
  for (const w of warnings) console.log('warning  ' + w);
  for (const e of errors) console.log('error    ' + e);
  console.log(errors.length ? `\n✗ ${errors.length} error(s) in ${dir}` : `\n✓ ${dir} passes the automatic checks`);
  process.exit(errors.length ? 1 : 0);
}
