import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('CSP enforces strict local-only processing without external network exfiltration', () => {
  const cspMatch = indexHtml.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(cspMatch, 'Missing Content-Security-Policy meta tag in index.html');
  const csp = cspMatch[1];

  assert.match(csp, /default-src\s+'self'/);
  assert.match(csp, /connect-src\s+'self'\s+blob:/);
  assert.match(csp, /object-src\s+'none'/);
  assert.match(csp, /form-action\s+'none'/);
  assert.doesNotMatch(csp, /https?:/, 'CSP must not whitelist external HTTP origins');
});

test('Zero external CDN scripts or stylesheets in index.html', () => {
  const scriptSrcs = [...indexHtml.matchAll(/<script[^>]+src="([^"]+)"/gi)].map((m) => m[1]);
  const styleHrefs = [...indexHtml.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/gi)].map((m) => m[1]);

  assert.ok(scriptSrcs.length >= 8, 'Expected modular local script tags');
  for (const src of [...scriptSrcs, ...styleHrefs]) {
    assert.doesNotMatch(src, /^https?:\/\//i, `External dependency forbidden in offline suite: ${src}`);
    const cleanRel = src.split('?')[0];
    assert.ok(fs.existsSync(path.join(root, cleanRel)), `Missing local asset referenced in HTML: ${cleanRel}`);
  }
});

test('PDF engine disables eval and bundles local worker, CMaps, fonts and WASM directories', () => {
  const engineCode = fs.readFileSync(path.join(root, 'js', 'pdf-engine.js'), 'utf8');
  assert.match(engineCode, /isEvalSupported:\s*false/);

  const requiredPaths = [
    'js/vendor/pdfjs/pdf.min.mjs',
    'js/vendor/pdfjs/pdf.worker.min.mjs',
    'js/vendor/pdfjs/cmaps',
    'js/vendor/pdfjs/standard_fonts',
    'js/vendor/pdfjs/wasm',
    'js/vendor/pdf-lib.min.js',
    'js/vendor/jszip.min.js',
  ];
  for (const rel of requiredPaths) {
    assert.ok(fs.existsSync(path.join(root, rel)), `Required offline engine asset missing: ${rel}`);
  }
});

test('All application JavaScript modules parse without syntax errors', () => {
  const jsDir = path.join(root, 'js');
  const ownModules = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
  assert.ok(ownModules.length >= 8, 'Expected Studio PRO own JS modules');

  for (const file of ownModules) {
    const source = fs.readFileSync(path.join(jsDir, file), 'utf8');
    assert.doesNotThrow(() => new vm.Script(source, { filename: file }), `Syntax error in ${file}`);
  }
});
