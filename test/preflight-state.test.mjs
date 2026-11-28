import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skills/preflight/scripts/preflight-state.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'preflight-test-'));
after(() => rmSync(root, { recursive: true, force: true }));

let work;
let upstream;
let findingsCount = 0;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const state = (cwd, ...args) => spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
const write = (cwd, path, text) => {
	mkdirSync(dirname(join(cwd, path)), { recursive: true });
	writeFileSync(join(cwd, path), text);
};
const findings = rows => {
	const path = join(root, `findings-${findingsCount++}.json`);
	writeFileSync(path, JSON.stringify(rows));
	return path;
};
const lines = (n, last = n) => Array.from({ length: n }, (_, i) => (i + 1 === n ? last : i + 1)).join('\n') + '\n';

function clone(dir) {
	git(root, 'clone', '-q', join(root, 'origin.git'), dir);
	git(dir, 'config', 'user.email', 't@t');
	git(dir, 'config', 'user.name', 't');
	return dir;
}

function pushUpstream(edit) {
	git(upstream, 'pull', '-q', 'origin', 'main');
	edit(upstream);
	git(upstream, 'commit', '-qam', 'upstream');
	git(upstream, 'push', '-q', 'origin', 'HEAD:main');
	git(work, 'fetch', '-q');
	git(work, 'rebase', '-q', 'origin/main');
}

beforeEach(() => {
	rmSync(root, { recursive: true, force: true });
	mkdirSync(root);
	git(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
	work = clone(join(root, 'work'));
	write(work, 'src/big.ts', lines(995));
	write(work, 'src/other.ts', 'a\n');
	write(work, 'unrelated.txt', 'z\n');
	write(work, 'run.sh', 'echo\n');
	git(work, 'add', '-A');
	git(work, 'commit', '-qm', 'base');
	git(work, 'push', '-q', 'origin', 'HEAD:main');
	git(work, 'remote', 'set-head', 'origin', 'main');
	git(work, 'checkout', '-qb', 'feature');
	upstream = clone(join(root, 'upstream'));
});

describe('size', () => {
	test('splits prod and tests and flags a file crossing 1000 lines', () => {
		write(work, 'src/big.ts', lines(1005));
		git(work, 'add', 'src/big.ts');
		write(work, 'src/other.ts', 'a\nb\n');
		write(work, 'src/foo.test.ts', 'one\ntwo\nthree\n');
		const out = state(work, 'size').stdout;
		assert.match(out, /files: 3 changed \(1 untracked\)/);
		assert.match(out, /prod \+11 -0, tests \+3 -0/);
		assert.match(out, /src\/big\.ts: 995 -> 1005 lines \(crossed 1000\)/);
	});
});

describe('save and check', () => {
	test('check fails without a record', () => {
		const result = state(work, 'check');
		assert.equal(result.status, 1);
		assert.match(result.stderr, /no preflight review recorded/);
	});

	test('ready is refused while a should finding is open', () => {
		write(work, 'src/other.ts', 'changed\n');
		const result = state(work, 'save', '--verdict', 'ready', '--findings', findings([{ id: 'trim-1', reviewer: 'trim', severity: 'should', outcome: 'open' }]));
		assert.equal(result.status, 2);
		assert.match(result.stderr, /open: trim-1/);
	});

	test('a fix verdict never passes check', () => {
		write(work, 'src/other.ts', 'changed\n');
		assert.equal(state(work, 'save', '--verdict', 'fix').status, 0);
		const result = state(work, 'check');
		assert.equal(result.status, 1);
		assert.match(result.stderr, /verdict is fix/);
	});

	test('stays fresh across a commit, a reverted edit, and a rebase onto unrelated changes', () => {
		write(work, 'src/other.ts', 'changed\n');
		write(work, 'src/new.ts', 'new\n');
		assert.equal(state(work, 'save', '--verdict', 'ready').status, 0);
		assert.equal(state(work, 'check').status, 0);

		git(work, 'add', '-A');
		git(work, 'commit', '-qm', 'feature');
		assert.equal(state(work, 'check').status, 0, 'commit keeps it fresh');

		write(work, 'src/other.ts', 'changed again\n');
		assert.equal(state(work, 'check').status, 1, 'an edit makes it stale');
		write(work, 'src/other.ts', 'changed\n');
		assert.equal(state(work, 'check').status, 0, 'reverting the edit makes it fresh again');

		pushUpstream(dir => write(dir, 'unrelated.txt', 'y\n'));
		assert.equal(state(work, 'check').status, 0, 'rebase onto an unrelated change keeps it fresh');
	});

	test('goes stale when upstream changes a reviewed file', () => {
		write(work, 'src/big.ts', lines(995, 'feature'));
		git(work, 'commit', '-qam', 'feature');
		assert.equal(state(work, 'save', '--verdict', 'ready').status, 0);
		pushUpstream(dir => write(dir, 'src/big.ts', 'upstream\n' + lines(995).split('\n').slice(1).join('\n')));
		assert.equal(state(work, 'check').status, 1);
	});

	test('goes stale when a symlink is retargeted, and handles dangling links', () => {
		write(work, 'one.txt', 'same\n');
		write(work, 'two.txt', 'same\n');
		symlinkSync('one.txt', join(work, 'link'));
		assert.equal(state(work, 'save', '--verdict', 'ready').status, 0);
		rmSync(join(work, 'link'));
		symlinkSync('two.txt', join(work, 'link'));
		assert.equal(state(work, 'check').status, 1, 'same content, different target');
		rmSync(join(work, 'link'));
		symlinkSync('missing.txt', join(work, 'link'));
		assert.equal(state(work, 'save', '--verdict', 'ready').status, 0, 'dangling link');
		assert.equal(state(work, 'check').status, 0);
	});

	test('goes stale when a changed file mode changes', () => {
		write(work, 'run.sh', 'echo hi\n');
		assert.equal(state(work, 'save', '--verdict', 'ready').status, 0);
		chmodSync(join(work, 'run.sh'), 0o755);
		assert.equal(state(work, 'check').status, 1);
		chmodSync(join(work, 'run.sh'), 0o644);
		assert.equal(state(work, 'check').status, 0);
	});

	test('records are per worktree and history is shared', () => {
		const other = join(root, 'other');
		git(work, 'worktree', 'add', '-q', '-b', 'two', other, 'origin/main');
		write(other, 'g.txt', 'y\n');
		const rows = findings([{ id: 'bug-1', reviewer: 'correctness,tests', severity: 'blocker', outcome: 'fixed' }]);
		assert.equal(state(other, 'save', '--verdict', 'ready', '--findings', rows).status, 0);
		assert.equal(state(other, 'check').status, 0);
		assert.equal(state(work, 'check').status, 1);
		const stats = state(work, 'stats').stdout;
		assert.match(stats, /^correctness\s+1\s+1/m);
		assert.match(stats, /^tests\s+1\s+1/m);
	});
});

describe('snapshot and delta', () => {
	test('gates tags an untracked skipped test and a staged ts-ignore', () => {
		write(work, 'src/other.ts', '// @ts-ignore\na\n');
		git(work, 'add', 'src/other.ts');
		write(work, 'src/new.test.ts', "suite.skip('x', () => {});\n");
		const out = state(work, 'gates').stdout;
		assert.match(out, /^gate hunks: 2 tagged/);
		assert.match(out, /\[RH-13\] src\/other\.ts:1/);
		assert.match(out, /\[RH-1\] src\/new\.test\.ts:1/);
	});

	test('delta shows edits since the snapshot without touching the index', () => {
		write(work, 'src/other.ts', 'staged\n');
		git(work, 'add', 'src/other.ts');
		const before = git(work, 'status', '--porcelain');
		const tree = state(work, 'snapshot', '--base', 'origin/main').stdout.trim();
		assert.equal(git(work, 'status', '--porcelain'), before);
		write(work, 'src/new.ts', 'new\n');
		const delta = state(work, 'delta', tree).stdout;
		assert.match(delta, /diff --git a\/src\/new\.ts/);
		assert.doesNotMatch(delta, /src\/other\.ts/);
	});
});

describe('finding classes', () => {
	const history = () => join(work, '.git', 'hstack', 'preflight-history.jsonl');
	const historyRows = () => readFileSync(history(), 'utf8').trim().split('\n').map(line => JSON.parse(line));

	test('saves class, path, and preexisting outcomes, and leaves class absent when not given', () => {
		write(work, 'src/other.ts', 'changed\n');
		const rows = findings([
			{ id: 'bug-1', reviewer: 'correctness', severity: 'should', outcome: 'preexisting', class: 'missing-null-check', path: 'src/other.ts', title: 'null deref' },
			{ id: 'nit-1', reviewer: 'tests', severity: 'nit', outcome: 'fixed' },
		]);
		assert.equal(state(work, 'save', '--verdict', 'ready', '--findings', rows).status, 0, 'preexisting does not block ready');
		const [classed, plain] = historyRows();
		assert.equal(classed.outcome, 'preexisting');
		assert.equal(classed.class, 'missing-null-check');
		assert.equal(classed.path, 'src/other.ts');
		assert.equal('class' in plain, false);
		assert.equal('path' in plain, false);
		assert.match(state(work, 'stats').stdout, /preexist/);
	});

	test('rejects a class that is not a lowercase kebab-case slug', () => {
		write(work, 'src/other.ts', 'changed\n');
		for (const bad of ['Missing-Null', 'missing_null', '-leading', 'trailing-', 'double--dash', 'has space', 7]) {
			const result = state(work, 'save', '--verdict', 'fix', '--findings', findings([{ id: 'x-1', reviewer: 'r', severity: 'nit', outcome: 'open', class: bad }]));
			assert.equal(result.status, 2, String(bad));
			assert.match(result.stderr, /class must be a lowercase kebab-case slug/);
		}
		assert.equal(existsSync(history()), false, 'nothing is written for a rejected ledger');
	});

	test('classes reports nothing without history, and exits 0 when no class meets --min', () => {
		const empty = state(work, 'classes');
		assert.equal(empty.status, 0);
		assert.match(empty.stdout, /no review history yet/);
		write(work, 'src/other.ts', 'changed\n');
		state(work, 'save', '--verdict', 'fix', '--findings', findings([{ id: 'a-1', reviewer: 'r', severity: 'nit', outcome: 'open', class: 'once-only' }]));
		const result = state(work, 'classes');
		assert.equal(result.status, 0);
		assert.match(result.stdout, /no finding classes seen 2\+ times \(1 classes in range\)/);
	});

	test('classes groups by class, excludes rejected, deduplicates re-saves, and validates --min/--days', () => {
		write(work, 'src/other.ts', 'changed\n');
		const finding = (id, cls, outcome, path, title) => ({ id, reviewer: 'correctness', severity: 'should', outcome, class: cls, path, title });
		state(work, 'save', '--verdict', 'fix', '--findings', findings([
			finding('a-1', 'swallowed-error', 'open', 'src/a.ts', 'empty catch in load'),
			finding('b-1', 'missing-null-check', 'fixed', 'src/b.ts', 'null user'),
			finding('c-1', 'zz-rare', 'open', 'src/c.ts', 'rare'),
			{ id: 'd-1', reviewer: 'tests', severity: 'nit', outcome: 'fixed', title: 'no class' },
		]));
		// Re-saving a-1 as fixed on the same branch collapses into 1 finding; rejected a-3 is excluded.
		state(work, 'save', '--verdict', 'ready', '--findings', findings([
			finding('a-1', 'swallowed-error', 'fixed', 'src/a.ts', 'empty catch in load'),
			finding('a-2', 'swallowed-error', 'preexisting', 'src/a.ts', 'empty catch in save'),
			finding('a-3', 'swallowed-error', 'rejected', 'src/z.ts', 'false positive'),
			finding('a-4', 'swallowed-error', 'fixed', 'src/y.ts', 'empty catch in sync'),
			finding('b-2', 'missing-null-check', 'declined', 'src/b.ts', 'null team'),
		]));
		const result = state(work, 'classes');
		assert.equal(result.status, 0);
		assert.equal(result.stdout, [
			'finding classes seen 2+ times: 2',
			'',
			'swallowed-error: 3 findings (fixed 2, preexisting 1)',
			'  paths: src/a.ts, src/y.ts',
			'  - empty catch in sync',
			'  - empty catch in save',
			'  - empty catch in load',
			'',
			'missing-null-check: 2 findings (fixed 1, declined 1)',
			'  paths: src/b.ts',
			'  - null team',
			'  - null user',
			'',
		].join('\n'));
		const all = state(work, 'classes', '--min', '1').stdout;
		assert.match(all, /classes seen 1\+ times: 3/);
		assert.ok(all.indexOf('missing-null-check') < all.indexOf('zz-rare'), 'ties sort by name');
		assert.equal(state(work, 'classes', '--min', '0').status, 2);
		assert.equal(state(work, 'classes', '--min', 'two').status, 2);
		assert.equal(state(work, 'classes', '--days', 'abc').status, 2);
		assert.equal(state(work, 'stats', '--days', '0').status, 2);
		assert.equal(state(work, 'stats', '--days', '-5').status, 2);
	});

	test('classes ties sort by name and --days drops old rows and bad lines', () => {
		mkdirSync(dirname(history()), { recursive: true });
		const old = '2000-01-01T00:00:00Z';
		const now = new Date().toISOString();
		const row = (time, cls) => JSON.stringify({ time, id: 'x', reviewer: 'r', severity: 'nit', outcome: 'open', class: cls });
		appendFileSync(history(), [row(now, 'beta'), row(now, 'beta'), row(now, 'alpha'), row(now, 'alpha'), row(old, 'beta'), 'not json', row(now, 'Bad Class'), row(now, 'Bad Class')].join('\n') + '\n');
		const all = state(work, 'classes').stdout;
		assert.match(all, /^beta: 3 findings/m);
		assert.ok(all.indexOf('beta:') < all.indexOf('alpha:'));
		assert.doesNotMatch(all, /Bad Class/);
		const recent = state(work, 'classes', '--days', '30').stdout;
		assert.ok(recent.indexOf('alpha: 2') < recent.indexOf('beta: 2'), 'equal counts sort by name');
	});
});

describe('save-verify and check-verify', () => {
	const verifyRecord = () => JSON.parse(readFileSync(join(work, '.git', 'hstack', 'verify.json'), 'utf8'));

	test('check-verify reports missing without a record', () => {
		const result = state(work, 'check-verify');
		assert.equal(result.status, 1);
		assert.match(result.stderr, /missing: no live verification recorded/);
	});

	test('a pass is fresh, shares the review fingerprint, and goes stale after an edit', () => {
		write(work, 'src/other.ts', 'changed\n');
		const saved = state(work, 'save-verify', '--verdict', 'pass', '--skill', 'run', '--notes', 'clicked through login');
		assert.equal(saved.status, 0, saved.stderr);
		const record = verifyRecord();
		assert.deepEqual(Object.keys(record), ['version', 'base', 'mergeBase', 'fingerprint', 'verdict', 'skill', 'notes', 'savedAt']);
		assert.equal(record.base, 'origin/main');
		assert.equal(record.mergeBase, git(work, 'merge-base', 'HEAD', 'origin/main').trim());
		assert.equal(record.skill, 'run');
		assert.equal(record.notes, 'clicked through login');
		assert.equal(state(work, 'save', '--verdict', 'ready').status, 0);
		assert.equal(JSON.parse(readFileSync(join(work, '.git', 'hstack', 'preflight.json'), 'utf8')).fingerprint, record.fingerprint, 'same fingerprint as save');

		const fresh = state(work, 'check-verify');
		assert.equal(fresh.status, 0, fresh.stderr);
		assert.match(fresh.stdout, /fresh pass verification .* \(run\)/);

		git(work, 'commit', '-qam', 'feature');
		assert.equal(state(work, 'check-verify').status, 0, 'commit keeps it fresh');
		write(work, 'src/other.ts', 'changed again\n');
		const stale = state(work, 'check-verify');
		assert.equal(stale.status, 1);
		assert.match(stale.stderr, /stale: the change differs from the pass verification/);
	});

	test('pass-notes passes, fail does not, and an unknown verdict is a usage error', () => {
		write(work, 'src/other.ts', 'changed\n');
		assert.equal(state(work, 'save-verify', '--verdict', 'pass-notes', '--notes', 'slow first paint').status, 0);
		assert.equal(state(work, 'check-verify').status, 0);
		assert.equal(verifyRecord().skill, null);

		assert.equal(state(work, 'save-verify', '--verdict', 'fail', '--notes', 'button does nothing').status, 0);
		const failed = state(work, 'check-verify');
		assert.equal(failed.status, 1);
		assert.match(failed.stderr, /fail: latest verification verdict is fail \(button does nothing\)/);

		const bad = state(work, 'save-verify', '--verdict', 'ready');
		assert.equal(bad.status, 2);
		assert.match(bad.stderr, /--verdict must be one of pass, pass-notes, fail/);
		assert.equal(verifyRecord().verdict, 'fail', 'a refused save keeps the previous record');
	});

	test('verification records are per worktree', () => {
		const other = join(root, 'other');
		git(work, 'worktree', 'add', '-q', '-b', 'two', other, 'origin/main');
		write(other, 'g.txt', 'y\n');
		assert.equal(state(other, 'save-verify', '--verdict', 'pass').status, 0);
		assert.equal(state(other, 'check-verify').status, 0);
		assert.match(state(work, 'check-verify').stderr, /missing/);
	});
});
