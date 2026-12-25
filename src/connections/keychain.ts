import type { ProviderId } from '../contract.ts';
import { run } from '../engine/process.ts';

const SERVICE = 'factory-app';
const TIMEOUT_MS = 30_000;

export interface Keychain {
  has(provider: ProviderId): Promise<boolean>;
  read(provider: ProviderId): Promise<string | null>;
  save(provider: ProviderId, key: string): Promise<void>;
  remove(provider: ProviderId): Promise<void>;
}

/** `file` is a keychain to use instead of the login Keychain. Nothing here returns or throws tool output. */
export function openKeychain(options: { security: string; file?: string | undefined; cwd: string }): Keychain {
  const { security, file, cwd } = options;
  // It is written into a `security -i` command line.
  if (file !== undefined && /["\\\n]/.test(file)) throw new Error('unusable keychain path');
  const call = (args: string[], input?: string) =>
    run([security, ...args], { cwd, keepStdout: true, signal: AbortSignal.timeout(TIMEOUT_MS), ...(input === undefined ? {} : { input }) });
  const item = (provider: ProviderId) => ['-s', SERVICE, '-a', provider];
  const where = file === undefined ? [] : [file];

  async function read(provider: ProviderId): Promise<string | null> {
    const { exitCode, stdout } = await call(['find-generic-password', ...item(provider), '-w', ...where]);
    return exitCode === 0 ? stdout.replace(/\n$/, '') || null : null;
  }
  // Without -w the secret is not printed.
  const has = async (provider: ProviderId) =>
    (await call(['find-generic-password', ...item(provider), ...where])).exitCode === 0;

  // One change at a time: two at once can both find no item, and the second add then fails.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = (change: () => Promise<void>): Promise<void> => {
    const next = last.then(change, change);
    last = next.catch(() => {});
    return next;
  };

  return {
    has,
    read,
    save: (provider, key) => inTurn(async () => {
      // On stdin, so the key is in no argument list; -X takes it as hex, so it needs no quoting.
      const hex = Buffer.from(key, 'ascii').toString('hex');
      const keychain = file === undefined ? '' : ` "${file}"`;
      await call(['-i'], `add-generic-password -U -s ${SERVICE} -a ${provider} -X ${hex}${keychain}\n`);
      // `security -i` does not report a failed command reliably.
      if ((await read(provider)) !== key) throw new Error('the key could not be saved in the Keychain');
    }),
    remove: (provider) => inTurn(async () => {
      await call(['delete-generic-password', ...item(provider), ...where]);
      if (await has(provider)) throw new Error('the key could not be removed from the Keychain');
    }),
  };
}
