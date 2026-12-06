"use client";

import { useEffect, useSyncExternalStore } from "react";

export const workspaceSections = [
  { id: "overview", label: "Overview", icon: "vault" },
  { id: "fee-sources", label: "Fee sources", icon: "jar" },
  { id: "agents", label: "Agents", icon: "pulse" },
  { id: "activity", label: "Activity", icon: "clock" },
] as const;

type Section = (typeof workspaceSections)[number]["id"];
export type WorkspaceView = Section | "basket-sale" | "swap-demo" | "delivery" | "setup" | "help";

const viewAnchors: Record<string, WorkspaceView> = {
  "vault-balance-title": "overview",
  "market-chart-title": "overview",
  "source-workbench-title": "swap-demo",
  "jar-settlement": "basket-sale",
  "jar-settlement-title": "basket-sale",
  "buyer-review-title": "agents",
  "treasury-agent-title": "agents",
  "managed-jars-title": "agents",
  "operations-chat-title": "agents",
  "settlement-comparison": "agents",
  "agent-rex": "agents",
  "agent-prices": "agents",
  "agent-delivery": "agents",
  "dashboard-transfers": "activity",
  "dashboard-receipts-title": "activity",
  "treasury-activity": "activity",
  "delivery-title": "delivery",
  "arc-to-base": "delivery",
  "arc-base-delivery-title": "delivery",
  "ethereum-to-base": "delivery",
  "ethereum-base-delivery-title": "delivery",
  "conversion-title": "delivery",
  "routing-title": "setup",
};
const views = new Set<string>([...workspaceSections.map(section => section.id), "basket-sale", "swap-demo", "delivery", "setup", "help"]);

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const readHash = () => window.location.hash.slice(1);
const initialHash = () => "";

export function useWorkspaceLocation() {
  const anchor = useSyncExternalStore(subscribe, readHash, initialHash);
  const view = views.has(anchor) ? anchor as WorkspaceView : viewAnchors[anchor] ?? "overview";
  const primary = (view === "swap-demo" || view === "basket-sale") ? "fee-sources" : view === "delivery" ? "activity" : view;
  return { anchor, view, primary };
}

export function useWorkspaceFocus(anchor: string, enabled: boolean) {
  useEffect(() => {
    if (!anchor || !enabled || anchor === "treasury-main") return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(anchor);
      if (!target?.getClientRects().length) return;
      const heading = target.matches("h1,h2,h3") ? target : target.querySelector<HTMLElement>("h1,h2,h3") ?? target;
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      if (views.has(anchor) || ["jar-settlement", "jar-settlement-title", "buyer-review-title", "treasury-agent-title", "agent-rex", "agent-prices", "agent-delivery", "settlement-comparison", "arc-to-base", "ethereum-to-base", "delivery-title"].includes(anchor)) window.scrollTo({ top: 0, behavior: "instant" });
      else heading.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [anchor, enabled]);
}
