export type ControlEnvironment = "production" | "preview";
export type ControlLeaseDenialReason = "revoked" | "expired" | "unavailable";

export type ControlLeaseSnapshot = {
  fromCache: boolean;
  hasPendingWrites: boolean;
  exists: boolean;
  active?: unknown;
  appId?: unknown;
  environment?: unknown;
  expiresAtMs?: number | null;
};

type MonitorOptions = {
  environment: ControlEnvironment;
  onAllowed: () => void;
  onDenied: (reason: ControlLeaseDenialReason) => void;
  now?: () => number;
  monotonicNow?: () => number;
  schedule?: (callback: () => void, delayMs: number) => () => void;
};

const MAX_LEASE_MS = 30_000;
const FIRST_SERVER_SNAPSHOT_MS = 10_000;

/** UI companion to the authoritative Firestore rules; never grants data access. */
export function createControlLeaseMonitor(options: MonitorOptions) {
  const now = options.now ?? Date.now;
  const monotonicNow = options.monotonicNow ?? (() => performance.now());
  const schedule = options.schedule ?? ((callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  });
  let stopped = false;
  let denied = false;
  let confirmed = false;
  let greatestConfirmedExpiry = -Infinity;
  let wallDeadline = now() + FIRST_SERVER_SNAPSHOT_MS;
  let monotonicDeadline = monotonicNow() + FIRST_SERVER_SNAPSHOT_MS;
  let cancelTimer: (() => void) | undefined;

  function deny(reason: ControlLeaseDenialReason = "revoked") {
    if (stopped || denied) return;
    denied = true;
    cancelTimer?.();
    cancelTimer = undefined;
    options.onDenied(reason);
  }

  function checkExpiry() {
    if (stopped || denied) return;
    const remaining = Math.min(wallDeadline - now(), monotonicDeadline - monotonicNow());
    if (remaining <= 0) return deny(confirmed ? "expired" : "unavailable");
    cancelTimer?.();
    cancelTimer = schedule(checkExpiry, remaining);
  }

  function receive(snapshot: ControlLeaseSnapshot) {
    if (stopped || denied) return;
    const expiry = snapshot.expiresAtMs;
    // An explicit server revocation takes precedence even if its delivery
    // coincides with the local deadline. It must never trigger auto-recovery.
    if (!snapshot.fromCache && !snapshot.hasPendingWrites &&
        (!snapshot.exists || snapshot.active !== true || snapshot.appId !== "corporate" ||
         snapshot.environment !== options.environment || typeof expiry !== "number" ||
         !Number.isFinite(expiry))) {
      return deny("revoked");
    }
    checkExpiry();
    if (denied) return;
    // Cached or optimistic events cannot establish or extend authorization.
    if (snapshot.fromCache || snapshot.hasPendingWrites) return;
    if (typeof expiry !== "number" || expiry <= now()) return deny("expired");

    const remaining = Math.min(MAX_LEASE_MS, expiry - now());
    if (expiry > greatestConfirmedExpiry) {
      greatestConfirmedExpiry = expiry;
      wallDeadline = expiry;
      monotonicDeadline = monotonicNow() + remaining;
    } else {
      // Replayed metadata must not restart the clock; a shorter current lease
      // can only shorten the deadline, never extend it.
      wallDeadline = Math.min(wallDeadline, expiry);
      monotonicDeadline = Math.min(monotonicDeadline, monotonicNow() + remaining);
    }
    checkExpiry();
    if (!denied && !confirmed) {
      confirmed = true;
      options.onAllowed();
    }
  }

  checkExpiry();
  return {
    receive,
    checkExpiry,
    fail: deny,
    stop() {
      stopped = true;
      cancelTimer?.();
      cancelTimer = undefined;
    },
  };
}
