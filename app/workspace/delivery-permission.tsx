"use client";

import {useCallback,useEffect,useState,type FormEvent} from "react";
import {formatUnits,isAddressEqual,parseUnits,type Address,type Hex} from "viem";
import {permissionCall,type DeliveryPermission,type IncomingDecision,type PermissionRoute} from "../../lib/delivery-permission-types";
import {deliveryRoutes} from "../../lib/delivery-types";
import type {TreasuryRule} from "../../lib/treasury-policy";
import {useWallet} from "../wallet";

type Read = {contract:Address|null;rule:TreasuryRule|null;permission:DeliveryPermission|null;decisions?:IncomingDecision[]};
const endpoint = "/api/workspace/delivery-permission";

export function DeliveryAuthorization({owner,route="base-ethereum",vault,initiallyOpen=false}: {owner:Address;route?:PermissionRoute;vault?:Address;initiallyOpen?:boolean}) {
  const incoming = route === "ethereum-base";
  const network = deliveryRoutes[route];
  const {sendTreasuryTransaction} = useWallet();
  const [open,setOpen] = useState(initiallyOpen);
  const [data,setData] = useState<Read|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [hash,setHash] = useState<Hex|null>(null);
  const request = useCallback(async (body?:Record<string,unknown>,signal?:AbortSignal)=>{
    const response = await fetch(incoming ? endpoint+"?route=ethereum-base" : endpoint,{method:body ? "POST" : "GET",signal,
      headers:{"X-JarX-Account":owner,"Content-Type":"application/json"},body:body ? JSON.stringify(body) : undefined});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  },[owner,incoming]);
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
  const recipient = incoming ? vault : rule?.enabled ? rule.deliveryRecipient : undefined;
  const active = Boolean(grant && grant.expiresAt > Date.now()/1000 && BigInt(grant.remaining)>0n);
  const matched = Boolean(active && grant && recipient && isAddressEqual(grant.recipient,recipient));

  async function send(action:"authorize"|"fund"|"revoke",limit?:bigint,hours?:number,feeBps?:number) {
    if (!contract || !grant || busy) return;
    setBusy(true);setError("");
    try {
      const prepared = await request({action,limit:limit?.toString(),hours,feeBps});
      if (!isAddressEqual(prepared.contract,contract) || (action === "authorize" &&
          (!recipient || !isAddressEqual(prepared.recipient,recipient) || BigInt(prepared.limit)!==limit ||
             prepared.fee!==(incoming ? feeBps : rule?.maxCostBps) || Math.abs(prepared.expiry-Date.now()/1000-(hours??0)*3600)>120)) ||
          (action === "fund" && (!matched || !recipient || !isAddressEqual(prepared.recipient,recipient) ||
            BigInt(prepared.limit)!==BigInt(grant.remaining)))) {
        throw new Error("The permission changed. Wait for the latest balance and review it again.");
      }
      const call = permissionCall(contract,action,prepared.recipient,BigInt(prepared.limit),prepared.expiry,prepared.fee,route);
      if (!isAddressEqual(call.to,prepared.to) || call.data!==prepared.data) throw new Error("The wallet call differs from the permission you reviewed.");
      setHash(await sendTreasuryTransaction(owner,call.to,call.data,0n,network.sourceChain));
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
    const fee = String(form.get("fee") ?? "");
    if (incoming && (!/^\d{1,3}(\.\d{1,2})?$/.test(fee) || Number(fee)<0.01 || Number(fee)>100)) {
      setError("Choose a maximum cost from 0.01% to 100%.");return;
    }
    void send("authorize",parseUnits(limit,6),Number(form.get("hours")),incoming ? Number(parseUnits(fee,2)) : undefined);
  }
  return <details className="contract-details" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{incoming ? "Automatic settlement to Base" : "Automatic delivery permission"}</summary>
    <p>{incoming ? "Authorize the agent to deliver Ethereum Sepolia test USDC to your Base payout vault. The grant limits total spending, cost and expiry."
      : "Set an on-chain spending cap for one Ethereum Sepolia recipient. 1Shot signs permission changes. The agent can send while the delivery worker is running."}</p>
    {data && !contract && <p>{incoming ? "Automatic settlement needs a verified Ethereum Sepolia permission deployment." : "Automatic delivery is unavailable in this workspace."}</p>}
    {contract && grant && <>
      <p>{active ? <>Authorized for <code>{grant.recipient}</code> until {new Date(grant.expiresAt*1000).toLocaleString()}.</> : "No active permission."}</p>
      {active && <p>Remaining cap <strong>{formatUnits(BigInt(grant.remaining),6)} test USDC</strong> · Token allowance {formatUnits(BigInt(grant.allowance),6)} test USDC</p>}
      {active && incoming && <p>Maximum cost {formatUnits(BigInt(grant.maxFeeBps),2)}%</p>}
      {active && !matched && <p>Automatic delivery is paused until the saved rule and authorized recipient match.</p>}
      {(active || grant.expiresAt !== 0) && <div className="vault-actions">
        {matched && BigInt(grant.allowance)<BigInt(grant.remaining) && <button type="button" disabled={busy} onClick={()=>void send("fund")}>Approve capped USDC in 1Shot</button>}
        <button type="button" disabled={busy} onClick={()=>void send("revoke")}>Revoke on {network.sourceName}</button>
      </div>}
      {recipient ? <form className="swap-form" onSubmit={authorize}>
        <p>Recipient <code>{recipient}</code></p>
        <label>Spending cap in test USDC<input name="limit" inputMode="decimal" defaultValue={incoming ? "5" : formatUnits(BigInt(rule!.maximum),6)} required /></label>
        {incoming && <label>Maximum cost (%)<input name="fee" inputMode="decimal" defaultValue="2" required /></label>}
        <label>Permission expires after<select name="hours" defaultValue="24"><option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option></select></label>
        <button type="submit" className="workspace-secondary" disabled={busy}>{active ? "Replace permission in 1Shot" : "Authorize in 1Shot"}</button>
      </form> : <p>Save an enabled <a href="#treasury-agent-title">payout rule</a> with an Ethereum Sepolia recipient first.</p>}
    </>}
    {incoming && Boolean(data?.decisions?.length) && <div>
      <h3>Settlement decisions</h3>
      <ul>{data?.decisions?.map((decision,index)=><li key={decision.checkedAt+":"+index}>
        <time dateTime={new Date(decision.checkedAt).toISOString()}>{new Date(decision.checkedAt).toLocaleString()}</time>
        {" · "}{decision.reason}
        {decision.amount && <p>Amount {formatUnits(BigInt(decision.amount),6)} test USDC
          {decision.circleFee && <> · Circle up to {formatUnits(BigInt(decision.circleFee),6)} test USDC</>}
          {decision.gasCost && <> · Estimated gas {formatUnits(BigInt(decision.gasCost),6)} test USDC</>}
        </p>}
        {decision.sourceHash && <>{" · "}<a href={network.sourceExplorer+decision.sourceHash} target="_blank" rel="noreferrer">Source receipt ↗</a></>}
      </li>)}</ul>
    </div>}
    {hash && <p role="status"><a className="treasury-link" href={network.sourceExplorer+hash} target="_blank" rel="noreferrer">View permission transaction ↗</a></p>}
    {error && <p role="alert" className="setup-error">{error}</p>}
  </details>;
}
