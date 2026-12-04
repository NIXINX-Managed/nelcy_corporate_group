"use client";

import {doc, onSnapshot, Timestamp, type Firestore} from "firebase/firestore";
import {createControlLeaseMonitor, type ControlEnvironment, type ControlLeaseDenialReason} from "./control-lease-monitor";

/** Called only after authentication and server-verified organization membership. */
export function watchControlLease({db, orgId, environment, onAllowed, onDenied}:{
  db: Firestore;
  orgId: string;
  environment: ControlEnvironment;
  onAllowed: () => void;
  onDenied: (reason: ControlLeaseDenialReason) => void;
}): () => void {
  const monitor = createControlLeaseMonitor({environment, onAllowed, onDenied});
  const unsubscribe = onSnapshot(doc(db, "organizations", orgId, "nixinxControl", "access"),
    {includeMetadataChanges: true},
    snapshot => {
      const lease = snapshot.data();
      monitor.receive({
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
        exists: snapshot.exists(),
        active: lease?.active,
        appId: lease?.appId,
        environment: lease?.environment,
        expiresAtMs: lease?.expiresAt instanceof Timestamp ? lease.expiresAt.toMillis() : null,
      });
    },
    error => monitor.fail(error.code === "permission-denied" || error.code === "unauthenticated"
      ? "revoked" : "unavailable"),
  );
  // Browser timers may be throttled while hidden. Check the existing deadline
  // immediately on return; neither visibility nor connectivity renews a lease.
  document.addEventListener("visibilitychange", monitor.checkExpiry);
  window.addEventListener("pageshow", monitor.checkExpiry);
  window.addEventListener("online", monitor.checkExpiry);
  return () => {
    monitor.stop();
    unsubscribe();
    document.removeEventListener("visibilitychange", monitor.checkExpiry);
    window.removeEventListener("pageshow", monitor.checkExpiry);
    window.removeEventListener("online", monitor.checkExpiry);
  };
}
