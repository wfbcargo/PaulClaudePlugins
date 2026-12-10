// TypeScript 7 is the native port: `require('typescript')` still resolves, but
// the JS entry exports only `{ version, versionMajorMinor }`. 0.1.1 took that
// for the compiler API and threw on `ts.ScriptTarget.Latest`, crashing `check`
// (and silently disabling the hooks, which swallow their own errors).
//
// These tests hand `check` a module shaped like TS 7 and require: no throw, a
// one-line notice, and the same findings as the other parser paths. The TS 5
// comparison runs against a real compiler when BOUNDARIES_TS5 names one, e.g.
//   BOUNDARIES_TS5=C:/path/to/node_modules/typescript npm test
// and is skipped otherwise, so the suite still needs nothing installed.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { makeRepo, cleanup, model, FOLDER_MAP } from './helpers.mjs';
import { check, containerFiles, pickTypeScript } from '../scripts/lib/rules.mjs';

after(cleanup);

const FAKE_TS7 = Object.freeze({ version: '7.0.2', versionMajorMinor: '7.0' });

// One violation (engine imports upward into orchestration, type-only) and one
// clean file (orchestration imports down into engine's surface).
const FIXTURE = {
  '.wiki/containers.yaml': FOLDER_MAP,
  'src/surface/api/index.ts': 'export const routes = 1;',
  'src/orchestration/auth/index.ts':
    '// import { x } from "../../surface/api/index";  (a comment, not an import)\n' +
    'import { find } from "../../engine/db/index";\nexport const login = find;',
  'src/orchestration/auth/domain/rule.ts': 'export const isValid = 1;',
  'src/orchestration/billing/index.ts': 'export const charge = 1;',
  'src/engine/db/index.ts':
    'import type { Login } from "../../orchestration/auth/index";\nexport const find: Login | null = null;',
  'src/engine/db/internal.ts': 'export const raw = 1;',
};

const shape = (r) => r.findings.map((f) => `${f.rule} ${f.file}:${f.line}`);

function run(files, ts, mapOverride) {
  const root = makeRepo(mapOverride ? { ...files, '.wiki/containers.yaml': mapOverride } : files);
  const m = model(root);
  return check(m, containerFiles(m), { ts });
}

test('a TS 7-shaped module is detected as having no compiler API', () => {
  const { ts, notice } = pickTypeScript(FAKE_TS7);
  assert.equal(ts, null);
  assert.match(notice, /typescript 7\.0\.2 has no JS compiler API/);
  assert.match(notice, /built-in scanner/);
  assert.ok(!notice.includes('\n'), 'the notice is one line');
});

test('check does not throw under TS 7 and reports the one violation', () => {
  const r = run(FIXTURE, FAKE_TS7);
  assert.deepEqual(shape(r), ['R1-direction src/engine/db/index.ts:1']);
  assert.equal(r.parser, 'scanner');
  assert.equal(r.notices.length, 1);
  assert.ok(r.scanned > 0);
});

test('TS 7 fallback gives the same findings as the scanner path', () => {
  assert.deepEqual(shape(run(FIXTURE, FAKE_TS7)), shape(run(FIXTURE, false)));
  assert.deepEqual(run(FIXTURE, false).notices, [], 'ts: false is a choice, not a fallback');
});

test('type_imports: ignore still works on the TS 7 fallback', () => {
  const map = FOLDER_MAP.replace('  language: typescript', '  language: typescript\n  type_imports: ignore');
  assert.deepEqual(shape(run(FIXTURE, FAKE_TS7, map)), []);
});

test('a TS 7 package installed in the project is found and survived', () => {
  // The real resolution path: `typescript` comes from the project's
  // node_modules, exactly as in a TS 7 repo.
  const root = makeRepo({
    ...FIXTURE,
    'node_modules/typescript/package.json': '{ "name": "typescript", "version": "7.0.2", "main": "version.cjs" }',
    'node_modules/typescript/version.cjs': 'module.exports = { version: "7.0.2", versionMajorMinor: "7.0" };',
  });
  const m = model(root);
  const r = check(m, containerFiles(m));
  assert.deepEqual(shape(r), ['R1-direction src/engine/db/index.ts:1']);
  assert.match(r.notices[0], /typescript 7\.0\.2/);
});

test('a compiler that passes the shape test but throws drops to the scanner', () => {
  const broken = {
    version: '9.9.9',
    createSourceFile() { throw new Error('boom'); },
    forEachChild() {}, isImportDeclaration() {}, isExportDeclaration() {},
    isStringLiteral() {}, isCallExpression() {}, isIdentifier() {},
    ScriptTarget: {}, ScriptKind: {}, SyntaxKind: {},
  };
  const r = run(FIXTURE, broken);
  assert.deepEqual(shape(r), ['R1-direction src/engine/db/index.ts:1']);
  assert.equal(r.parser, 'scanner');
  assert.match(r.notices[0], /threw on .*boom/);
});

const TS5 = process.env.BOUNDARIES_TS5;
test('TS 7 fallback gives the same findings as a real TS 5 compiler', { skip: !TS5 && 'set BOUNDARIES_TS5 to a typescript 5.x package dir' }, () => {
  const ts5 = createRequire(join(process.cwd(), 'x.js'))(TS5);
  assert.ok(pickTypeScript(ts5).ts, `${TS5} should expose the compiler API`);
  const viaTs5 = run(FIXTURE, ts5);
  assert.equal(viaTs5.parser, 'typescript');
  assert.deepEqual(shape(run(FIXTURE, FAKE_TS7)), shape(viaTs5));
  const map = FOLDER_MAP.replace('  language: typescript', '  language: typescript\n  type_imports: ignore');
  assert.deepEqual(shape(run(FIXTURE, FAKE_TS7, map)), shape(run(FIXTURE, ts5, map)));
});
