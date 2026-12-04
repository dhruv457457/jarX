"use client";

import { useEffect } from "react";

let initialization: Promise<void> | undefined;

async function startEffects() {
  document.documentElement.dataset.motion = matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "on";
  for (const file of ["basket", "trace", "field", "rex", "footer-art"]) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/" + file + ".js";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Could not load " + file));
      document.body.appendChild(script);
    });
  }
}

export function LandingEffects() {
  useEffect(() => {
    initialization ??= startEffects().catch(() => {
      document.documentElement.dataset.motion = "off";
    });
  }, []);
  return null;
}
