"use client";

import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import type { Dashboard } from "../../lib/dashboard";

const endpoint = "/api/workspace/operations";

export function useTreasuryOperations({owner,revision,onChecked}:{owner:Address;revision:number;onChecked:()=>void}) {
  const [data,setData] = useState<Dashboard|null>(null);
  const [error,setError] = useState("");
  const [status,setStatus] = useState("");
  const [checking,setChecking] = useState(false);
  const [retry,setRetry] = useState(0);
  const activeCheck = useRef<AbortController|null>(null);
  const version = useRef(0);

  useEffect(()=>()=>activeCheck.current?.abort(),[]);
  useEffect(()=>{
    const controller = new AbortController();
    async function read() {
      if (document.visibilityState === "hidden" || activeCheck.current) return;
      const id = ++version.current;
      try {
        const response = await fetch(endpoint,{headers:{"X-JarX-Account":owner},signal:controller.signal});
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!controller.signal.aborted && id===version.current) {
          setData(body.operations);
          setError("");
        }
      } catch {
        if (!controller.signal.aborted && id===version.current) setError("Treasury activity could not refresh.");
      }
    }
    void read();
    const timer = setInterval(()=>void read(),60_000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[owner,revision,retry]);

  async function check() {
    if (activeCheck.current) return;
    const controller = new AbortController();
    activeCheck.current = controller;
    version.current++;
    setChecking(true);
    setError("");
    setStatus("");
    try {
      const response = await fetch(endpoint,{
        method:"POST",headers:{"Content-Type":"application/json","X-JarX-Account":owner},
        body:JSON.stringify({action:"check"}),signal:controller.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      if (controller.signal.aborted) return;
      setData(body.operations);
      setStatus(body.unavailable.length ? "Couldn’t refresh: "+body.unavailable.join(", ")+". Other checks finished."
        : "Treasury checks updated.");
      onChecked();
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Couldn’t finish the treasury checks.");
    } finally {
      activeCheck.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  return { data, error, status, checking, check, refresh: () => setRetry(value=>value+1) };
}
