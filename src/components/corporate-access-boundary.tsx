"use client";

import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from "react";
import type {ControlEnvironment, ControlLeaseDenialReason} from "@/lib/control-lease-monitor";
import ServiceUnavailable from "./service-unavailable";

type CorporateAccess = {environment: ControlEnvironment; block: (reason?: ControlLeaseDenialReason) => void};
const CorporateAccessContext = createContext<CorporateAccess | null>(null);

export function useCorporateAccess(): CorporateAccess {
  const access = useContext(CorporateAccessContext);
  if (!access) throw new Error("Corporate access boundary is missing.");
  return access;
}

export default function CorporateAccessBoundary({children, environment, referenceCode}:{
  children: ReactNode;
  environment: ControlEnvironment;
  referenceCode: string;
}) {
  const [blocked, setBlocked] = useState(false);
  const [supportReference] = useState(referenceCode);
  const blockReason = useRef<ControlLeaseDenialReason | null>(null);
  const recoveryAttempted = useRef(false);
  // Deliberately latched for this document load. A later renewal cannot reopen a
  // revoked session; the user reloads after Control has reactivated the service.
  const block = useCallback((reason: ControlLeaseDenialReason = "revoked") => {
    // Preserve the first failure, except that an explicit denial always wins.
    if (blockReason.current !== "revoked") {
      blockReason.current = reason === "revoked" ? reason : blockReason.current ?? reason;
    }
    setBlocked(true);
  }, []);
  const access = useMemo(() => ({environment, block}), [environment, block]);

  useEffect(() => {
    let wasHidden = document.visibilityState === "hidden";
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        wasHidden = true;
        return;
      }
      if (!wasHidden) return;
      wasHidden = false;
      // Run after every listener of this visibility event, including the
      // monitor's expiry check. This owner survives the business UI unmount.
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        if (document.visibilityState !== "visible" || recoveryAttempted.current ||
            blockReason.current !== "expired") return;
        recoveryAttempted.current = true;
        // A new document must pass Control's SSR decision. Never reset this
        // boundary or trust a delayed renewal to restore the existing tree.
        window.location.reload();
      }, 0);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      clearTimeout(resumeTimer);
    };
  }, []);

  if (blocked) return <ServiceUnavailable referenceCode={supportReference}/>;
  return <CorporateAccessContext.Provider value={access}>{children}</CorporateAccessContext.Provider>;
}
