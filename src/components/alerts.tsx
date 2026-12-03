"use client";

import { useEffect } from "react";
import { api, sf } from "@/lib/client/api";
import { getWatch, pushAlert, setStatus, useWatch } from "@/lib/client/watch";
import type { EntrySummary } from "@/lib/log/view";
import type { TokenDetail } from "@/lib/stonkfun/types";
import { toast } from "./toasts";

function announce(id: string, title: string, body: string, href: string) {
  if (getWatch().feed.some((alert) => alert.id === id)) return;
  pushAlert({ id, title, body, href });
  toast({ title, body, href, tone: "mint" });
  if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState !== "visible") {
    try {
      new Notification(title, { body, tag: id });
    } catch {}
  }
}

/** Listens for new seals (live, from the log) and for watched coins graduating. Mounted once. */
export function AlertsListener() {
  const watch = useWatch();
  const wantsStream = watch.alerts.sealed || (watch.alerts.creators && watch.creators.length > 0);
  const wantsGraduations = watch.alerts.graduations && watch.coins.length > 0;

  useEffect(() => {
    if (!wantsStream) return;
    const source = new EventSource("/api/v1/stream");
    source.addEventListener("entry", (event) => {
      let entry: EntrySummary;
      try {
        entry = JSON.parse((event as MessageEvent<string>).data);
      } catch {
        return;
      }
      if (entry.type !== "launch.attest" || !entry.mint) return;
      const current = getWatch();
      const byWatched = !!entry.creator && current.creators.includes(entry.creator);
      if (byWatched && current.alerts.creators) {
        announce(`seal:${entry.seq}`, "A creator you watch sealed a launch", entry.label ?? entry.mint, `/token/${entry.mint}`);
      } else if (current.alerts.sealed) {
        announce(`seal:${entry.seq}`, "New sealed launch", entry.label ?? entry.mint, `/token/${entry.mint}`);
      }
    });
    return () => source.close();
  }, [wantsStream]);

  useEffect(() => {
    if (!wantsGraduations) return;
    let stopped = false;
    const check = async () => {
      for (const mint of getWatch().coins.slice(0, 20)) {
        if (stopped) return;
        try {
          const { token } = await api<TokenDetail>(sf("v1", `tokens/${mint}`));
          const before = getWatch().statuses[mint];
          if (before && before !== "graduated" && token.status === "graduated") {
            announce(`grad:${mint}`, `${token.name} graduated`, `${token.symbol} left its bonding curve.`, `/token/${mint}`);
          }
          setStatus(mint, token.status);
        } catch {
          // A missed check is retried on the next round.
        }
      }
    };
    check();
    const timer = setInterval(check, 90_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [wantsGraduations, watch.coins.length]);

  return null;
}
