// Which jobs does a change need? Paths are relative to app/.
// node scripts/ci/affected.ts [--all | --full] [file... | -]     (- : NUL-separated names on stdin)
//   --all   everything, whatever changed (manual request, beta)
//   --full  everything, unless only documentation changed (before a merge to main)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

/** Test file -> every file it reaches, itself included. */
export type Graph = Record<string, string[]>;
export interface Jobs { core: boolean; tests: string[]; rust: boolean; deps: boolean }

// These need the macOS sandbox, so Linux cannot run them. A new test file is not listed here,
// so it runs on Linux and fails loudly there if it needs the sandbox.
export const MAC_ONLY = [
  'test/agent-leftovers.test.ts',
  'test/agent-runs.test.ts',
  'test/agents.test.ts',
  'test/claude-sign-in.test.ts',
  'test/claude-worker.test.ts',
  'test/connections-server.test.ts',
  'test/connections.test.ts',
  'test/engine-steps.test.ts',
  'test/engine.test.ts',
  'test/hostile-check.test.ts',
  'test/hostile-worker.test.ts',
  'test/key-rule.test.ts',
  'test/main.test.ts',
  'test/process.test.ts',
  'test/sandbox.test.ts',
  'test/server.test.ts',
];

export const everything = (graph: Graph): Jobs => ({ core: true, tests: Object.keys(graph).sort(), rust: true, deps: true });
export const nothing = (jobs: Jobs) => !jobs.core && !jobs.rust && !jobs.deps;

export function affected(changed: string[], graph: Graph): Jobs {
  const tests = new Set<string>();
  let core = false, rust = false, deps = false;
  const allTests = () => { core = true; for (const test of Object.keys(graph)) tests.add(test); };

  for (const file of changed) {
    // Markdown beside Rust sources can be compiled in with include_str!.
    if (/^desktop\/(src|vendor)\//.test(file)) {
      rust = true;
      if (file.endsWith('/Cargo.toml')) deps = true;
    } else if (file.endsWith('.md') || file.startsWith('licenses/')) continue;
    else if (file.startsWith('desktop/')) {
      rust = true;
      if (/^desktop\/Cargo\.(toml|lock)$/.test(file)) deps = true;
    } else if (['package.json', 'package-lock.json', '.npmrc'].includes(file)) { allTests(); deps = true; }
    else if (file === 'deps-allow.json' || file === 'scripts/deps-check.ts') deps = true;
    else if (file === 'tsconfig.json') allTests();
    else if (file.startsWith('web/')) core = true; // type check and web build; no test imports it
    else if (file.startsWith('src/') || file.startsWith('test/')) {
      const hits = Object.keys(graph).filter((test) => graph[test]!.includes(file));
      if (hits.length === 0) allTests(); // new, deleted or unimported: cannot tell
      else { core = true; for (const test of hits) tests.add(test); }
    } else return everything(graph); // unknown, including CI itself
  }
  return { core, tests: [...tests].sort(), rust, deps };
}

/** Follows every quoted path to a .ts/.tsx file: imports, and also files a test spawns. */
export function scan(root: string): Graph {
  const direct = (file: string) => [...readFileSync(join(root, file), 'utf8').matchAll(/['"]([^'"\n]+\.tsx?)['"]/g)]
    .map((match) => posix.join(dirname(file), match[1]!))
    .filter((path) => statSync(join(root, path), { throwIfNoEntry: false })?.isFile());
  const tests = existsSync(join(root, 'test'))
    ? readdirSync(join(root, 'test'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.test.ts'))
    : [];
  return Object.fromEntries(tests.map((name) => {
    const reached = new Set([`test/${name}`]);
    for (const file of reached) for (const next of direct(file)) reached.add(next); // a Set grows while iterated
    return [`test/${name}`, [...reached]];
  }));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const files = args.flatMap((arg) => (arg === '-' ? readFileSync(0, 'utf8').split('\0') : arg.startsWith('--') ? [] : [arg])).filter(Boolean);
  const graph = scan(join(import.meta.dirname, '../..'));
  let jobs = affected(files, graph);
  if (args.includes('--all') || (args.includes('--full') && !nothing(jobs))) jobs = everything(graph);
  // key=value lines, as $GITHUB_OUTPUT wants them. `tests` is all that is affected, `linux_tests` what Linux can run.
  console.log(`core=${jobs.core}\nrust=${jobs.rust}\ndeps=${jobs.deps}`);
  console.log(`full=${jobs.tests.length > 0 && jobs.tests.length === Object.keys(graph).length}`);
  console.log(`tests=${jobs.tests.join(' ')}`);
  console.log(`linux_tests=${jobs.tests.filter((test) => !MAC_ONLY.includes(test)).join(' ')}`);
}
