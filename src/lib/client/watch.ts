"use client";

import { useSyncExternalStore } from "react";

/** Watchlists and alerts live in this browser only. No account, nothing on a server. */
export type Alert = { id: string; at: string; title: string; body: string; href: string; read?: boolean };
export type WatchState = {
  coins: string[];
  creators: string[];
  alerts: { sealed: boolean; creators: boolean; graduations: boolean };
  feed: Alert[];
  statuses: Record<string, string>;
};

const KEY = "sigil:watch";
const EMPTY: WatchState = { coins: [], creators: [], alerts: { sealed: false, creators: true, graduations: true }, feed: [], statuses: {} };

let state: WatchState = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<WatchState> | null;
    if (raw) state = { ...EMPTY, ...raw, alerts: { ...EMPTY.alerts, ...raw.alerts } };
  } catch {}
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY) return;
    loaded = false;
    load();
    listeners.forEach((listener) => listener());
  });
}

function update(next: (current: WatchState) => WatchState) {
  load();
  state = next(state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  load();
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useWatch(): WatchState {
  return useSyncExternalStore(subscribe, () => { load(); return state; }, () => EMPTY);
}

export const getWatch = (): WatchState => { load(); return state; };

const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value].slice(-200));

export const toggleCoin = (mint: string) => update((current) => ({ ...current, coins: toggle(current.coins, mint) }));
export const toggleCreator = (wallet: string) => update((current) => ({ ...current, creators: toggle(current.creators, wallet) }));
export const setAlert = (name: keyof WatchState["alerts"], on: boolean) =>
  update((current) => ({ ...current, alerts: { ...current.alerts, [name]: on } }));
export const pushAlert = (alert: Omit<Alert, "at">) =>
  update((current) =>
    current.feed.some((existing) => existing.id === alert.id)
      ? current
      : { ...current, feed: [{ ...alert, at: new Date().toISOString() }, ...current.feed].slice(0, 50) },
  );
export const markAlertsRead = () => update((current) => ({ ...current, feed: current.feed.map((alert) => ({ ...alert, read: true })) }));
export const clearAlerts = () => update((current) => ({ ...current, feed: [] }));
export const setStatus = (mint: string, status: string) =>
  update((current) => (current.statuses[mint] === status ? current : { ...current, statuses: { ...current.statuses, [mint]: status } }));
