import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Exercise the actual TypeScript module without requiring a browser or Firestore.
const source = readFileSync(new URL("../src/lib/control-lease-monitor.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const { createControlLeaseMonitor } = await import(
  "data:text/javascript;base64," + Buffer.from(compiled).toString("base64")
);

function fixture(environment = "production") {
  let wall = 1_000_000, monotonic = 0, nextTimer = 0;
  const timers = new Map();
  const events = [];
  const reasons = [];
  const monitor = createControlLeaseMonitor({
    environment,
    now: () => wall,
    monotonicNow: () => monotonic,
    onAllowed: () => events.push("allowed"),
    onDenied: (reason) => { events.push("denied"); reasons.push(reason); },
    schedule(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { due: monotonic + delay, callback });
      return () => timers.delete(id);
    },
  });
  function advance(milliseconds, wallMilliseconds = milliseconds, runTimers = true) {
    wall += wallMilliseconds;
    monotonic += milliseconds;
    if (!runTimers) return;
    for (let attempts = 0; attempts < 100; attempts++) {
      const next = [...timers].find(([, timer]) => timer.due <= monotonic);
      if (!next) return;
      timers.delete(next[0]);
      next[1].callback();
    }
    assert.fail("Timer did not settle");
  }
  const snapshot = (overrides = {}) => ({
    fromCache: false, hasPendingWrites: false, exists: true,
    active: true, appId: "corporate", environment, expiresAtMs: wall + 30_000,
    ...overrides,
  });
  return { monitor, events, reasons, timers, advance, snapshot };
}

test("requires a server-confirmed lease within ten seconds", () => {
  const f = fixture();
  f.advance(9_999);
  assert.deepEqual(f.events, []);
  f.advance(1);
  assert.deepEqual(f.events, ["denied"]);
  assert.deepEqual(f.reasons, ["unavailable"]);
  assert.equal(f.timers.size, 0);
});

test("cached and optimistic leases cannot grant access or extend bootstrap", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot({ fromCache: true }));
  f.advance(9_000);
  f.monitor.receive(f.snapshot({ hasPendingWrites: true }));
  assert.deepEqual(f.events, []);
  f.advance(1_000);
  assert.deepEqual(f.events, ["denied"]);
});

test("fresh confirmation allows once and a later revocation latches until reload", () => {
  const f = fixture();
  const active = f.snapshot();
  f.monitor.receive(active);
  f.monitor.receive(active);
  assert.deepEqual(f.events, ["allowed"]);
  f.monitor.receive(f.snapshot({ active: false }));
  f.monitor.receive(f.snapshot());
  f.monitor.fail();
  f.advance(60_000);
  assert.deepEqual(f.events, ["allowed", "denied"]);
  assert.equal(f.timers.size, 0);
  const reload = fixture();
  reload.monitor.receive(reload.snapshot());
  assert.deepEqual(reload.events, ["allowed"]);
  reload.monitor.stop();
});

for (const [name, invalid] of [
  ["missing document", { exists: false }],
  ["inactive lease", { active: false }],
  ["truthy non-boolean active flag", { active: "true" }],
  ["different application", { appId: "supply" }],
  ["different environment", { environment: "preview" }],
  ["missing expiration", { expiresAtMs: null }],
  ["invalid expiration", { expiresAtMs: NaN }],
  ["infinite expiration", { expiresAtMs: Infinity }],
  ["expired lease", { expiresAtMs: 999_999 }],
  ["expiration at current time", { expiresAtMs: 1_000_000 }],
]) {
  test(`denies a server-confirmed ${name}`, () => {
    const f = fixture();
    f.monitor.receive(f.snapshot(invalid));
    f.monitor.receive(f.snapshot());
    assert.deepEqual(f.events, ["denied"]);
    assert.equal(f.timers.size, 0);
  });
}

test("preview sessions accept only their own environment", () => {
  const f = fixture("preview");
  f.monitor.receive(f.snapshot());
  f.monitor.receive(f.snapshot({ environment: "production" }));
  assert.deepEqual(f.events, ["allowed", "denied"]);
});

test("expires at the deadline without another snapshot", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot({ expiresAtMs: 1_005_000 }));
  f.advance(4_999);
  assert.deepEqual(f.events, ["allowed"]);
  f.advance(1);
  assert.deepEqual(f.events, ["allowed", "denied"]);
  assert.deepEqual(f.reasons, ["expired"]);
});

test("cached leases cannot renew a confirmed lease", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.advance(29_000);
  f.monitor.receive(f.snapshot({ fromCache: true }));
  f.monitor.receive(f.snapshot({ hasPendingWrites: true }));
  f.advance(1_000);
  assert.deepEqual(f.events, ["allowed", "denied"]);
});

test("a repeated expiry cannot restart its deadline after a wall-clock rollback", () => {
  const f = fixture();
  const original = f.snapshot();
  f.monitor.receive(original);
  f.advance(20_000, -100_000);
  f.monitor.receive(original);
  f.advance(9_999);
  assert.deepEqual(f.events, ["allowed"]);
  f.advance(1);
  assert.deepEqual(f.events, ["allowed", "denied"]);
});

test("a genuinely newer server lease renews without repeating onAllowed", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.advance(20_000);
  f.monitor.receive(f.snapshot());
  f.advance(29_999);
  assert.deepEqual(f.events, ["allowed"]);
  f.advance(1);
  assert.deepEqual(f.events, ["allowed", "denied"]);
});

test("a shorter server lease shortens the effective deadline", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.advance(5_000);
  f.monitor.receive(f.snapshot({ expiresAtMs: 1_008_000 }));
  f.advance(3_000);
  assert.deepEqual(f.events, ["allowed", "denied"]);
});

test("a far-future server expiration is capped at thirty monotonic seconds", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot({ expiresAtMs: 9_000_000 }));
  f.advance(30_000, 0);
  assert.deepEqual(f.events, ["allowed", "denied"]);
});

test("a lifecycle check catches expiration when the browser delayed the timer", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.advance(31_000, 31_000, false);
  assert.deepEqual(f.events, ["allowed"]);
  f.monitor.checkExpiry();
  assert.deepEqual(f.events, ["allowed", "denied"]);
  assert.equal(f.timers.size, 0);
});

test("a late renewal cannot undo an elapsed lease before the timer ran", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.advance(31_000, 31_000, false);
  f.monitor.receive(f.snapshot());
  assert.deepEqual(f.events, ["allowed", "denied"]);
});

test("listener failure denies once and ignores later active snapshots", () => {
  const f = fixture();
  f.monitor.fail();
  f.monitor.fail();
  f.monitor.receive(f.snapshot());
  assert.deepEqual(f.events, ["denied"]);
  assert.deepEqual(f.reasons, ["revoked"]);
  assert.equal(f.timers.size, 0);
});

test("an explicit revocation at a delayed deadline takes precedence over expiration", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.advance(31_000, 31_000, false);
  f.monitor.receive(f.snapshot({ active: false }));
  f.monitor.receive(f.snapshot());
  assert.deepEqual(f.events, ["allowed", "denied"]);
  assert.deepEqual(f.reasons, ["revoked"]);
});

test("a connection failure is not misclassified as a recoverable lease expiration", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.monitor.fail("unavailable");
  f.monitor.receive(f.snapshot());
  assert.deepEqual(f.events, ["allowed", "denied"]);
  assert.deepEqual(f.reasons, ["unavailable"]);
});

test("cleanup cancels deadlines and ignores callbacks after unmount", () => {
  const f = fixture();
  f.monitor.receive(f.snapshot());
  f.monitor.stop();
  f.monitor.stop();
  f.advance(60_000);
  f.monitor.receive(f.snapshot({ active: false }));
  f.monitor.fail();
  f.monitor.checkExpiry();
  assert.deepEqual(f.events, ["allowed"]);
  assert.equal(f.timers.size, 0);
});
