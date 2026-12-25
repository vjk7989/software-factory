/**
 * macOS sandbox for checks: a Seatbelt profile run by /usr/bin/sandbox-exec.
 *
 * Adapted from Mastra, packages/core/src/workspace/sandbox/native-sandbox/seatbelt.ts
 * (Apache License 2.0, licenses/Apache-2.0-mastra.txt).
 * Changed: no Keychain or trust services; no writes to the shared temp folders, only to the
 * given roots, which cannot themselves be moved or removed; no reading where sign-ins are kept;
 * network always denied; no options
 * for read-only, extra paths or a shell; no profile marker.
 */
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const MACH_SERVICES = [
  'com.apple.distributed_notifications@Uv3',
  'com.apple.logd',
  'com.apple.system.logger',
  'com.apple.system.notification_center',
  'com.apple.system.opendirectoryd.libinfo',
  'com.apple.system.opendirectoryd.membership',
  'com.apple.bsd.dirhelper',
];

// Opening a device for writing needs file-write-data as well as file-ioctl.
const DEVICES = ['/dev/null', '/dev/zero', '/dev/random', '/dev/urandom', '/dev/tty'];

// Where sign-ins and keys are kept, in the home folder. Checks may not read them.
const SECRETS = [
  '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.netrc', '.git-credentials', '.npmrc',
  '.config/gh', '.config/gcloud', '.config/git/credentials',
  '.claude', '.claude.json', '.codex', '.pi', '.local/share/opencode', 'Library/Keychains',
];

/** The same folders where a variable has moved them. */
function movedSecrets(): [string, string][] {
  const { CLAUDE_CONFIG_DIR, CODEX_HOME, XDG_CONFIG_HOME, XDG_DATA_HOME } = process.env;
  const found: [string, string][] = [];
  const add = (base: string | undefined, ...names: string[]) => {
    if (base) for (const name of names) found.push([resolve(base), name]);
  };
  add(CLAUDE_CONFIG_DIR, '');
  add(CODEX_HOME, '');
  add(XDG_CONFIG_HOME, 'gh', 'gcloud', 'git/credentials');
  add(XDG_DATA_HOME, 'opencode');
  return found;
}

/** A path that may not exist yet, with every link in it resolved as far as it does. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** An SBPL string: only backslash and double quote are special. */
function quote(path: string): string {
  return `"${path.replace(/[\\"]/g, '\\$&')}"`;
}

/** The command to run instead of `command`. `writable` folders must exist. */
export function sandboxed(command: string[], options: { writable: string[] }): string[] {
  if (process.platform !== 'darwin') throw new Error('checks need the macOS sandbox');
  // Seatbelt matches real paths (/tmp is /private/tmp).
  const roots = options.writable.map((path) => quote(realpathSync.native(path)));
  const secrets = [...SECRETS.map((name): [string, string] => [homedir(), name]), ...movedSecrets()];
  const profile = [
    '(version 1)',
    '(deny default)',
    '(allow process-exec)',
    '(allow process-fork)',
    '(allow process-info* (target same-sandbox))',
    '(allow signal (target same-sandbox))',
    `(allow mach-lookup ${MACH_SERVICES.map((name) => `(global-name "${name}")`).join(' ')})`,
    '(allow ipc-posix-shm)',
    '(allow ipc-posix-sem)',
    '(allow user-preference-read)',
    '(allow sysctl-read)',
    ...DEVICES.map((device) => `(allow file-ioctl file-write-data (literal "${device}"))`),
    '(allow file-read*)',
    // Both spellings: a secret folder may itself be a link to somewhere else.
    ...secrets.flatMap(([base, name]) => [join(real(base), name), real(join(base, name))])
      .map((path) => `(deny file-read* file-write* (subpath ${quote(path)}))`),
    ...roots.map((root) => `(allow file-write* (subpath ${root}))`),
    // Later rules win: a root cannot be renamed, removed or replaced.
    ...roots.map((root) => `(deny file-write-unlink (literal ${root}))`),
    '(deny network*)',
  ].join('\n');
  return ['/usr/bin/sandbox-exec', '-p', profile, ...command];
}
