import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGate, type Kind } from '../src/engine/gate.ts';

const calm = () => new AbortController().signal;
/** Long enough for every promise that can settle to have settled. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function gate() {
  const enter = createGate();
  const order: string[] = [];
  const leave: Record<string, () => void> = {};
  const abort: Record<string, () => void> = {};
  const ask = (name: string, kind: Kind) => {
    const stop = new AbortController();
    abort[name] = () => stop.abort(new Error(`stop ${name}`));
    return enter(kind, stop.signal).then((done) => { order.push(name); leave[name] = done; }, () => { order.push(`${name} gave up`); });
  };
  return { ask, order, leave, abort };
}

test('one kind shares, the other waits until the last one has left', async () => {
  const { ask, order, leave } = gate();
  void ask('check1', 'commands'); void ask('check2', 'commands'); void ask('key1', 'key');
  await settle();
  assert.deepEqual(order, ['check1', 'check2']);
  leave['check1']!();
  await settle();
  assert.equal(order.length, 2);
  leave['check2']!();
  await settle();
  assert.deepEqual(order, ['check1', 'check2', 'key1']);
});

test('in order of arrival: a later check does not pass a waiting key agent, nor the other way round', async () => {
  const { ask, order, leave } = gate();
  void ask('check1', 'commands'); void ask('key1', 'key'); void ask('check2', 'commands'); void ask('key2', 'key');
  await settle();
  for (const [name, next] of [['check1', 'key1'], ['key1', 'check2'], ['check2', 'key2']] as const) {
    assert.equal(order.at(-1), name);
    leave[name]!();
    await settle();
    assert.equal(order.at(-1), next);
  }
  assert.equal(order.length, 4);
});

test('alone means alone, beside its own kind too', async () => {
  const { ask, order, leave } = gate();
  void ask('key1', 'key'); void ask('alone1', 'alone'); void ask('alone2', 'alone'); void ask('check1', 'commands');
  await settle();
  for (const [name, next] of [['key1', 'alone1'], ['alone1', 'alone2'], ['alone2', 'check1']] as const) {
    assert.equal(order.at(-1), name);
    leave[name]!();
    await settle();
    assert.equal(order.at(-1), next);
  }
});

test('giving up while waiting takes only that one out of the line, and lets the next ones in', async () => {
  const { ask, order, leave, abort } = gate();
  void ask('check1', 'commands'); void ask('key1', 'key'); void ask('check2', 'commands'); void ask('key2', 'key');
  await settle();
  abort['key1']!();
  await settle();
  assert.deepEqual(order, ['check1', 'key1 gave up', 'check2']);
  abort['key2']!();
  await settle();
  leave['check1']!(); leave['check2']!();
  void ask('key3', 'key');
  await settle();
  assert.deepEqual(order.slice(3), ['key2 gave up', 'key3']);
});

test('a signal that was aborted before, or after it was let in, blocks nobody', async () => {
  const enter = createGate();
  await assert.rejects(enter('key', AbortSignal.abort(new Error('early'))));
  const stop = new AbortController();
  const leave = await enter('key', stop.signal);
  stop.abort();
  let inside = false;
  const waiting = enter('commands', calm()).then((done) => { inside = true; done(); });
  await settle();
  assert.equal(inside, false, 'the key agent is still there until it leaves');
  leave();
  await waiting;
  (await enter('key', calm()))();
});

test('3000 random arrivals, departures and give-ups: never two kinds at once, nobody left behind', async () => {
  const enter = createGate();
  let seed = 7;
  const random = (n: number) => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0; return (seed >>> 0) % n; };
  const inside = { commands: 0, key: 0, alone: 0 };
  const all: Promise<void>[] = [];
  for (let i = 0; i < 3000; i++) {
    const kind: Kind = random(2) ? 'commands' : random(4) ? 'key' : 'alone';
    const stop = new AbortController();
    all.push(enter(kind, stop.signal).then(async (leave) => {
      inside[kind]++;
      assert.ok(Object.values(inside).filter(Boolean).length === 1 && inside.alone <= 1);
      for (let n = random(3); n > 0; n--) await settle();
      inside[kind]--;
      leave();
    }, () => {}));
    if (random(5) === 0) setImmediate(() => stop.abort());
    if (random(4) === 0) await settle();
  }
  await Promise.all(all);
  assert.deepEqual(inside, { commands: 0, key: 0, alone: 0 });
});
