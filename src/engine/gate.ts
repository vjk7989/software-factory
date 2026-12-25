/**
 * What runs commands from the repository or the model never runs while an agent with an API key does
 * (SPEC.md, "No secret in a process a check can look at"). Holders of one kind share the gate, except
 * `alone`: an agent that does both. The others wait, served in order of arrival, so no kind can keep
 * another out for ever.
 */
export type Kind = 'commands' | 'key' | 'alone';

export function createGate(): (kind: Kind, signal: AbortSignal) => Promise<() => void> {
  const queue: { kind: Kind; grant: () => void }[] = [];
  let holding: Kind = 'commands';
  let holders = 0;

  function admit(): void {
    while (queue[0] && (holders === 0 || (queue[0].kind === holding && holding !== 'alone'))) {
      const next = queue.shift()!;
      holding = next.kind;
      holders++;
      next.grant();
    }
  }

  /** Resolves with the function that gives the gate back. Rejects at once when aborted while waiting. */
  return (kind, signal) =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const leave = () => {
        queue.splice(queue.indexOf(waiter), 1);
        reject(signal.reason);
        admit();
      };
      const waiter = {
        kind,
        grant: () => {
          signal.removeEventListener('abort', leave);
          resolve(() => {
            holders--;
            admit();
          });
        },
      };
      signal.addEventListener('abort', leave, { once: true });
      queue.push(waiter);
      admit();
    });
}
