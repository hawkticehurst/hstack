import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addedFileHunk, gateKind, parseDiff, scanGates, TAGS } from '../skills/preflight/scripts/gates.mjs';

const diff = (path, header, ...lines) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, header, ...lines].join('\n');
const tagsFor = (text, commits) => {
	const result = scanGates(parseDiff(text), commits);
	return Object.fromEntries(result.tagged.map(t => [t.path, t.tags]));
};

test('flags skipped, focused, and deleted tests', () => {
	const tags = tagsFor([
		diff('src/a.test.ts', '@@ -10,3 +10,3 @@', "-\ttest('saves', () => {", "+\ttest.skip('saves', () => {", '\t\tassert.ok(x);'),
		diff('src/b.test.ts', '@@ -1,2 +1,2 @@', "-suite('b', () => {", "+suite.only('b', () => {"),
	].join('\n'));
	assert.deepEqual(tags['src/a.test.ts'], ['RH-1']);
	assert.deepEqual(tags['src/b.test.ts'], ['RH-1']);
});

test('flags loosened assertions and raised timeouts but not tightened ones', () => {
	const tags = tagsFor([
		diff('src/c.test.ts', '@@ -5,2 +5,2 @@', '-\tassert.strictEqual(items.length, 3);', '+\tassert.ok(items.length > 0);'),
		diff('src/d.test.ts', '@@ -1,1 +1,1 @@', '-\tthis.timeout(2000);', '+\tthis.timeout(20000);'),
		diff('src/e.test.ts', '@@ -1,1 +1,1 @@', '-\tthis.timeout(20000);', '+\tthis.timeout(2000);'),
	].join('\n'));
	assert.deepEqual(tags['src/c.test.ts'], ['RH-15?']);
	assert.deepEqual(tags['src/d.test.ts'], ['RH-15']);
	assert.equal(tags['src/e.test.ts'], undefined);
});

test('flags suppressions, swallowed errors, and environment sniffing in product code', () => {
	const tags = tagsFor(diff('src/vs/editor/foo.ts', '@@ -1,1 +1,4 @@', ' const a = 1;', '+// @ts-ignore', '+try { run(); } catch { }', "+if (process.env.CI) { return; }"));
	assert.deepEqual(tags['src/vs/editor/foo.ts'].sort(), ['RH-12', 'RH-13', 'RH-16']);
});

test('flags CI bypasses and skip-ci commits', () => {
	const result = scanGates(parseDiff(diff('.github/workflows/ci.yml', '@@ -3,1 +3,2 @@', '   - run: npm test', '+    continue-on-error: true')), [
		{ sha: 'abc1234567', subject: 'Tweak [skip ci]' },
		{ sha: 'def1234567', subject: 'Normal commit' },
	]);
	assert.deepEqual(result.tagged[0].tags, ['RH-14']);
	assert.deepEqual(result.commits.map(c => c.sha), ['abc1234567']);
});

test('tags a snapshot changed without its owning test, and lists untagged gate hunks', () => {
	const result = scanGates([
		...parseDiff(diff('src/__snapshots__/view.test.ts.snap', '@@ -1,1 +1,1 @@', '-old', '+new')),
		...parseDiff(diff('src/other.test.ts', '@@ -1,1 +1,2 @@', ' a', '+\tassert.equal(b, 2);')),
	]);
	assert.deepEqual(result.tagged.map(t => [t.path, t.tags]), [['src/__snapshots__/view.test.ts.snap', ['RH-3']]]);
	assert.deepEqual(result.listed.map(l => l.path), ['src/other.test.ts']);
});

test('ignores ordinary product changes and new tests', () => {
	const result = scanGates([
		...parseDiff(diff('src/vs/base/common/x.ts', '@@ -1,1 +1,2 @@', ' a', '+const b = compute(a);')),
		addedFileHunk('src/x.test.ts', "suite('x', () => {\n\ttest('y', () => assert.equal(1, 1));\n});\n"),
	]);
	assert.equal(result.tagged.length, 0);
	assert.deepEqual(result.listed.map(l => l.path), ['src/x.test.ts']);
});

test('ignores renamed tests and shell-looking text in TypeScript', () => {
	const result = scanGates(parseDiff([
		diff('src/f.test.ts', '@@ -1,1 +1,1 @@', "-\ttest('old name', () => {", "+\ttest('new name', () => {"),
		diff('src/g.ts', '@@ -1,1 +1,2 @@', ' a', "+const enabled = configured || true;", "+const hint = 'commit with --no-verify to skip hooks';"),
	].join('\n')));
	assert.equal(result.tagged.length, 0);
});

test('flags shell bypasses in scripts and a multi-line empty catch', () => {
	const tags = tagsFor([
		diff('build/lint.sh', '@@ -1,1 +1,1 @@', '-npm run lint', '+npm run lint || true'),
		diff('src/h.ts', '@@ -1,1 +1,5 @@', ' a', '+try {', '+\trun();', '+} catch (e) {', '+\t// ignore', '+}'),
	].join('\n'));
	assert.deepEqual(tags['build/lint.sh'], ['RH-14']);
	assert.deepEqual(tags['src/h.ts'], ['RH-16']);
});

test('classifies Vite, Oxlint, Rust, and vite-hooks files as config', () => {
	for (const path of ['vite.config.ts', 'web/vite.config.mjs', 'vite.config.cjs', '.oxlintrc.json', 'oxlint.config.ts', 'Cargo.toml', 'crates/core/Cargo.toml', 'clippy.toml', 'deny.toml', 'rust-toolchain', 'rust-toolchain.toml', '.vite-hooks/pre-commit']) {
		assert.equal(gateKind(path), 'config', path);
	}
	for (const path of ['src/vite.config.helper.ts', 'Cargo.lock', 'docs/clippy.toml.md', 'rust-toolchain.json', '.vite-hooks/nested/hook', 'vite.config.json']) {
		assert.equal(gateKind(path), undefined, path);
	}
});

test('flags Oxlint and Rust allow suppressions, but not lookalikes', () => {
	const tags = tagsFor([
		diff('src/a.ts', '@@ -1,1 +1,2 @@', ' a', '+// oxlint-disable-next-line no-unused-vars'),
		diff('src/lib.rs', '@@ -1,1 +1,2 @@', ' a', '+#[allow(dead_code)]'),
		diff('src/main.rs', '@@ -1,1 +1,2 @@', ' a', '+#![allow(clippy::unwrap_used)]'),
		diff('src/ok.rs', '@@ -1,1 +1,3 @@', ' a', '+let allow = permissions.allow(user);', '+#[derive(Debug)]'),
	].join('\n'));
	assert.deepEqual(tags['src/a.ts'], ['RH-13']);
	assert.deepEqual(tags['src/lib.rs'], ['RH-13']);
	assert.deepEqual(tags['src/main.rs'], ['RH-13']);
	assert.equal(tags['src/ok.rs'], undefined);
});

test('flags an added #[ignore] on a Rust integration test, with or without a reason', () => {
	const tags = tagsFor([
		diff('tests/api.rs', '@@ -1,2 +1,3 @@', ' #[test]', '+#[ignore]', ' fn saves() {}'),
		diff('tests/db.rs', '@@ -1,2 +1,3 @@', ' #[test]', '+#[ignore = "flaky on CI"]', ' fn loads() {}'),
		diff('tests/new.rs', '@@ -1,1 +1,3 @@', ' a', '+#[test]', '+fn added() { assert_eq!(1, 1); }'),
	].join('\n'));
	assert.deepEqual(tags['tests/api.rs'], ['RH-1']);
	assert.deepEqual(tags['tests/db.rs'], ['RH-1']);
	assert.equal(tags['tests/new.rs'], undefined);
});

test('flags shell bypasses in vite-hooks but not in ordinary config', () => {
	const tags = tagsFor([
		diff('.vite-hooks/pre-commit', '@@ -1,1 +1,1 @@', '-vp check', '+vp check || true'),
		diff('Cargo.toml', '@@ -1,1 +1,2 @@', ' [package]', '+description = "never fails || true"'),
	].join('\n'));
	assert.deepEqual(tags['.vite-hooks/pre-commit'], ['RH-14']);
	assert.equal(tags['Cargo.toml'], undefined);
});

test('flags relaxed lint rules and disabled type or strict checks in config paths', () => {
	assert.equal(TAGS['RH-13c'], 'rule relaxed');
	const tags = tagsFor([
		diff('eslint.config.mjs', '@@ -1,1 +1,1 @@', "-\t'no-console': 'error',", "+\t'no-console': 'off',"),
		diff('.oxlintrc.json', '@@ -1,1 +1,1 @@', '-    "no-debugger": "error"', '+    "no-debugger": "warn"'),
		diff('Cargo.toml', '@@ -1,2 +1,3 @@', ' [lints.clippy]', '+unwrap_used = "allow"', ' pedantic = "warn"'),
		diff('vite.config.ts', '@@ -1,1 +1,2 @@', ' export default {', '+\tlint: { typeCheck: false },'),
		diff('tsconfig.json', '@@ -1,1 +1,1 @@', '-    "strict": true,', '+    "strict": false,'),
	].join('\n'));
	assert.deepEqual(tags['eslint.config.mjs'], ['RH-13c']);
	assert.deepEqual(tags['.oxlintrc.json'], ['RH-13c']);
	assert.deepEqual(tags['Cargo.toml'], ['RH-13c']);
	assert.deepEqual(tags['vite.config.ts'], ['RH-13c']);
	assert.deepEqual(tags['tsconfig.json'], ['RH-13c']);
});

test('does not tag tightened rules, removed relaxations, or relaxed-looking text outside config', () => {
	const result = scanGates(parseDiff([
		diff('eslint.config.mjs', '@@ -1,1 +1,1 @@', "-\t'no-console': 'off',", "+\t'no-console': 'error',"),
		diff('tsconfig.json', '@@ -1,1 +1,1 @@', '-    "strict": false,', '+    "strict": true,'),
		diff('vite.config.ts', '@@ -1,1 +1,2 @@', ' export default {', '+\tlint: { typeCheck: true, strictness: false },'),
		diff('src/flags.ts', '@@ -1,1 +1,3 @@', ' a', "+const mode = { level: 'off', policy: 'allow' };", '+const opts = { "strict": false, typeCheck: false };'),
		diff('Cargo.toml', '@@ -1,1 +1,2 @@', ' [package]', '+version = "0.2.0"'),
	].join('\n')));
	assert.equal(result.tagged.length, 0);
	assert.deepEqual(result.listed.map(l => l.path).sort(), ['Cargo.toml', 'eslint.config.mjs', 'tsconfig.json', 'vite.config.ts']);
});

test('flags @effect/vitest skipped, focused, and deleted tests', () => {
	const tags = tagsFor([
		diff('src/a.story.test.ts', '@@ -1,3 +1,3 @@', "-\tit.effect('saves', () =>", "+\tit.effect.skip('saves', () =>", '\t\tEffect.void);'),
		diff('src/b.play.test.ts', '@@ -1,3 +1,3 @@', "-\tit.scoped('loads', () =>", "+\tit.scoped.only('loads', () =>", '\t\tEffect.void);'),
		diff('src/c.scene.test.ts', '@@ -1,3 +1,1 @@', "-\tit.live('runs', () => {", '-\t\treturn Effect.void;', '-\t});'),
	].join('\n'));
	assert.deepEqual(tags['src/a.story.test.ts'], ['RH-1']);
	assert.deepEqual(tags['src/b.play.test.ts'], ['RH-1']);
	assert.deepEqual(tags['src/c.scene.test.ts'], ['RH-1']);
});

test('flags removed @effect/ui assertions and relaxed Story/Scene end checks', () => {
	const tags = tagsFor([
		diff('src/editor.story.test.ts', '@@ -10,3 +10,2 @@', ' \ts.send(RequestedSave());', '-\ts.expectExact(SaveNote);', ' \ts.resolve(SaveNote, SucceededSaveNote());'),
		diff('src/editor.scene.test.ts', '@@ -4,2 +4,2 @@', '-\tconst s = yield* HtmlScene.make(NoteEditor, { note });', '+\tconst s = HtmlScene.start(NoteEditor, { note });'),
		diff('src/race.story.test.ts', '@@ -8,1 +8,2 @@', ' \ts.send(RequestedSave());', '+\ts.keepPending(SaveNote);'),
		// Brand-new start() for assert.throws is not a downgrade from make().
		diff('src/throws.scene.test.ts', '@@ -1,1 +1,3 @@', ' a', '+\tconst refused = HtmlScene.start(NotesIndex, {});', '+\tassert.throws(() => refused.drop(pinned, {}));'),
	].join('\n'));
	assert.deepEqual(tags['src/editor.story.test.ts'], ['RH-1?']);
	assert.deepEqual(tags['src/editor.scene.test.ts'], ['RH-15?']);
	assert.deepEqual(tags['src/race.story.test.ts'], ['RH-15?']);
	assert.equal(tags['src/throws.scene.test.ts'], undefined);
});

test('flags Effect error swallowing and disabled Effect UI compiler flags', () => {
	assert.equal(gateKind('metro.config.ts'), 'config');
	assert.equal(gateKind('tstyche.json'), 'config');
	assert.equal(gateKind('tstyche.config.json'), 'config');
	assert.equal(gateKind('.cargo/config.toml'), 'config');
	assert.equal(gateKind('src/types.tst.ts'), 'test');
	const tags = tagsFor([
		diff('src/commands.ts', '@@ -1,1 +1,2 @@', ' a', '+const load = save().pipe(Effect.ignore);'),
		diff('src/cause.ts', '@@ -1,1 +1,2 @@', ' a', '+const load = save().pipe(Effect.ignoreCause);'),
		diff('src/worker.ts', '@@ -1,1 +1,2 @@', ' a', '+const run = sync().pipe(Effect.catchTag("SyncError", () => Effect.void));'),
		diff('src/multiline.ts', '@@ -1,1 +1,4 @@', ' a', '+const run = sync().pipe(', '+\tEffect.catch(() =>', '+\t\tEffect.void', '+\t));'),
		diff('src/fallback.ts', '@@ -1,1 +1,2 @@', ' a', '+const x = fetchDoc().pipe(Effect.orElseSucceed(() => null));'),
		diff('src/idb.ts', '@@ -1,1 +1,2 @@', ' a', '+const fonts = await restoreFonts().catch(() => []);'),
		diff('tsconfig.json', '@@ -1,2 +1,2 @@', '-    "exactOptionalPropertyTypes": true,', '+    "exactOptionalPropertyTypes": false,'),
		diff('packages/core/tsconfig.json', '@@ -1,2 +1,2 @@', '-    "noUncheckedIndexedAccess": true,', '+    "noUncheckedIndexedAccess": false,'),
		diff('packages/a/tsconfig.json', '@@ -1,2 +1,2 @@', '-    "strictNullChecks": true,', '+    "strictNullChecks": false,'),
		diff('packages/b/tsconfig.json', '@@ -1,2 +1,2 @@', '-    "noImplicitAny": true,', '+    "noImplicitAny": false,'),
		diff('packages/c/tsconfig.json', '@@ -1,2 +1,1 @@', '-    "strict": true,', '     "target": "ES2022"'),
		// Proper typed error handling in Effect is not tagged.
		diff('src/good.ts', '@@ -1,1 +1,2 @@', ' a', '+const run = save().pipe(Effect.catch((e) => Effect.fail(new SaveError({ cause: e }))));'),
	].join('\n'));
	assert.deepEqual(tags['src/commands.ts'], ['RH-16']);
	assert.deepEqual(tags['src/cause.ts'], ['RH-16']);
	assert.deepEqual(tags['src/worker.ts'], ['RH-16']);
	assert.deepEqual(tags['src/multiline.ts'], ['RH-16']);
	assert.deepEqual(tags['src/fallback.ts'], ['RH-16']);
	assert.deepEqual(tags['src/idb.ts'], ['RH-16']);
	assert.deepEqual(tags['tsconfig.json'], ['RH-13c']);
	assert.deepEqual(tags['packages/core/tsconfig.json'], ['RH-13c']);
	assert.deepEqual(tags['packages/a/tsconfig.json'], ['RH-13c']);
	assert.deepEqual(tags['packages/b/tsconfig.json'], ['RH-13c']);
	assert.deepEqual(tags['packages/c/tsconfig.json'], ['RH-13c']);
	assert.equal(tags['src/good.ts'], undefined);
});

test('handles lint severity direction, array/numeric off forms, and avoids config false positives', () => {
	const tags = tagsFor([
		// Should tag: array off, numeric 0, Cargo deny -> warn.
		diff('.oxlintrc.json', '@@ -1,1 +1,2 @@', ' {', '+    "no-console": ["off", { "allow": ["warn"] }]'),
		diff('eslint.config.mjs', '@@ -1,1 +1,2 @@', ' rules: {', "+\t'no-alert': 0,"),
		diff('crates/a/Cargo.toml', '@@ -1,2 +1,2 @@', ' [lints.clippy]', '-pedantic = "deny"', '+pedantic = "warn"'),
		// Should NOT tag: new warn rule (VS Code pattern), off -> warn tightening, Vite logLevel, Playwright trace, new Cargo warn, Cargo dep bump.
		diff('eslint.config.js', '@@ -1,1 +1,3 @@', ' rules: {', "+\t'local/code-import-patterns': 'warn',", "-\t'no-console': 'off',", "+\t'no-console': 'warn',"),
		diff('vite.config.ts', '@@ -1,1 +1,2 @@', ' export default {', "+\tlogLevel: 'warn',"),
		diff('playwright.config.ts', '@@ -1,1 +1,2 @@', ' use: {', "+\ttrace: 'off',"),
		diff('Cargo.toml', '@@ -1,3 +1,4 @@', ' [lints.clippy]', '+pedantic = "warn"', ' [dependencies]', '-tokio-retry = "0.3"', '+tokio-retry = "0.4"'),
	].join('\n'));
	assert.deepEqual(tags['.oxlintrc.json'], ['RH-13c']);
	assert.deepEqual(tags['eslint.config.mjs'], ['RH-13c']);
	assert.deepEqual(tags['crates/a/Cargo.toml'], ['RH-13c']);
	assert.equal(tags['eslint.config.js'], undefined);
	assert.equal(tags['vite.config.ts'], undefined);
	assert.equal(tags['playwright.config.ts'], undefined);
	assert.equal(tags['Cargo.toml'], undefined);
});

test('skips prose files for RH-4, RH-12, and RH-16 and ignores generic .sent() calls', () => {
	const tags = tagsFor([
		diff('AGENTS.md', '@@ -1,1 +1,4 @@', ' # Guide', '+Never use `Effect.ignore` or `process.env.CI` or `throw new Error("todo")`'),
		diff('docs/standards.md', '@@ -1,1 +1,2 @@', ' # Standards', '+Avoid `Effect.orElseSucceed` outside boundaries.'),
		diff('src/socket.test.ts', '@@ -1,2 +1,1 @@', '-\tsocket.sent(payload);', ' \tassert.equal(ok, true);'),
	].join('\n'));
	assert.equal(tags['AGENTS.md'], undefined);
	assert.equal(tags['docs/standards.md'], undefined);
	assert.equal(tags['src/socket.test.ts'], undefined);
});

test('flags Rust unit-test #[ignore], removed #[test], removed assert_eq!, #[expect], and cfg_attr allow', () => {
	const tags = tagsFor([
		diff('src/parser.rs', '@@ -10,2 +10,3 @@', ' #[test]', '+#[ignore]', ' fn parses() {}'),
		diff('src/lexer.rs', '@@ -10,3 +10,1 @@', '-#[test]', '-fn lexes() {}', ' fn other() {}'),
		diff('tests/api.rs', '@@ -5,3 +5,2 @@', ' fn checks() {', '-\tassert_eq!(a, b);', ' }'),
		diff('src/lints.rs', '@@ -1,1 +1,3 @@', ' a', '+#[expect(dead_code)]', '+#[cfg_attr(test, allow(unused))]'),
	].join('\n'));
	assert.deepEqual(tags['src/parser.rs'], ['RH-1']);
	assert.deepEqual(tags['src/lexer.rs'], ['RH-1']);
	assert.deepEqual(tags['tests/api.rs'], ['RH-1?']);
	assert.deepEqual(tags['src/lints.rs'], ['RH-13']);
});
