"use client";

import {useCallback,useEffect,useState,type FormEvent} from "react";
import {formatUnits,isAddressEqual,parseUnits,type Address,type Hex} from "viem";
import {permissionCall,type DeliveryPermission} from "../../lib/delivery-permission-types";
import type {TreasuryRule} from "../../lib/treasury-policy";
import {useWallet} from "../wallet";

type Read = {contract:Address|null;rule:TreasuryRule|null;permission:DeliveryPermission|null};
const endpoint = "/api/workspace/delivery-permission";

export function DeliveryAuthorization({owner}:{owner:Address}) {
  const {sendTreasuryTransaction} = useWallet();
  const [open,setOpen] = useState(false);
  const [data,setData] = useState<Read|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [hash,setHash] = useState<Hex|null>(null);
  const request = useCallback(async (body?:Record<string,unknown>,signal?:AbortSignal)=>{
    const response = await fetch(endpoint,{method:body ? "POST" : "GET",signal,
      headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},body:body ? JSON.stringify(body) : undefined});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  },[owner]);
  useEffect(()=>{
    if (!open) return;
    const controller = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await request(undefined,controller.signal);
        if (!controller.signal.aborted) setData(result);
      } catch { if (!controller.signal.aborted) setError("Couldn’t refresh the on-chain permission."); }
      if (!controller.signal.aborted) timer = setTimeout(poll,12_000);
    }
    void poll();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[open,hash,request]);
  const contract = data?.contract;
  const rule = data?.rule;
  const grant = data?.permission;
  const active = Boolean(grant && grant.expiresAt > Date.now()/1000 && BigInt(grant.remaining)>0n);
  const matched = Boolean(active && grant && rule?.enabled && rule.deliveryRecipient &&
    isAddressEqual(grant.recipient,rule.deliveryRecipient));

  async function send(action:"authorize"|"fund"|"revoke",limit?:bigint,hours?:number) {
    if (!contract || !grant || busy) return;
    setBusy(true);setError("");
    try {
      const prepared = await request({action,limit:limit?.toString(),hours});
      if (!isAddressEqual(prepared.contract,contract) || (action === "authorize" &&
          (!rule?.deliveryRecipient || !isAddressEqual(prepared.recipient,rule.deliveryRecipient) || BigInt(prepared.limit)!==limit ||
             prepared.fee!==rule.maxCostBps || Math.abs(prepared.expiry-Date.now()/1000-(hours??0)*3600)>120)) ||
          (action === "fund" && (!matched || BigInt(prepared.limit)!==BigInt(grant.remaining)))) {
        throw new Error("The permission changed. Wait for the latest balance and review it again.");
      }
      const call = permissionCall(contract,action,prepared.recipient,BigInt(prepared.limit),prepared.expiry,prepared.fee);
      if (!isAddressEqual(call.to,prepared.to) || call.data!==prepared.data) throw new Error("The wallet call differs from the permission you reviewed.");
      setHash(await sendTreasuryTransaction(owner,call.to,call.data));
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t submit this change."); }
    finally { setBusy(false); }
  }
  function authorize(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const limit = String(form.get("limit")??"");
    if (!/^\d{1,9}(\.\d{1,6})?$/.test(limit) || parseUnits(limit,6)<=0n) {
      setError("Enter a positive test USDC spending cap with up to six decimals.");return;
    }
    void send("authorize",parseUnits(limit,6),Number(form.get("hours")));
  }
  return <details className="contract-details" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Automatic delivery permission</summary>
    <p>Set an on-chain spending cap for one Ethereum Sepolia recipient. 1Shot signs permission changes. The agent can send while the delivery worker is running.</p>
    {data && !contract && <p>Automatic delivery is unavailable in this workspace.</p>}
    {contract && grant && <>
      <p>{active ? <>Authorized for <code>{grant.recipient}</code> until {new Date(grant.expiresAt*1000).toLocaleString()}.</> : "No active permission."}</p>
      {active && <p>Remaining cap <strong>{formatUnits(BigInt(grant.remaining),6)} test USDC</strong> · Token allowance {formatUnits(BigInt(grant.allowance),6)} test USDC</p>}
      {active && !matched && <p>Automatic delivery is paused until the saved rule and authorized recipient match.</p>}
      {(active || grant.expiresAt !== 0) && <div className="vault-actions">
        {matched && BigInt(grant.allowance)<BigInt(grant.remaining) && <button type="button" disabled={busy} onClick={()=>void send("fund")}>Approve capped USDC in 1Shot</button>}
        <button type="button" disabled={busy} onClick={()=>void send("revoke")}>Revoke on Base Sepolia</button>
      </div>}
      {rule?.enabled && rule.deliveryRecipient ? <form className="swap-form" onSubmit={authorize}>
        <p>Recipient <code>{rule.deliveryRecipient}</code></p>
        <label>Spending cap in test USDC<input name="limit" inputMode="decimal" defaultValue={formatUnits(BigInt(rule.maximum),6)} required /></label>
        <label>Permission expires after<select name="hours" defaultValue="24"><option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option></select></label>
        <button type="submit" className="workspace-secondary" disabled={busy}>{active ? "Replace permission in 1Shot" : "Authorize in 1Shot"}</button>
      </form> : <p>Save an enabled <a href="#treasury-agent-title">treasury agent rule</a> with an Ethereum Sepolia recipient first.</p>}
    </>}
    {hash && <p role="status"><a className="treasury-link" href={"https://sepolia.basescan.org/tx/"+hash} target="_blank" rel="noreferrer">View permission transaction ↗</a></p>}
    {error && <p role="alert" className="setup-error">{error}</p>}
  </details>;
}
