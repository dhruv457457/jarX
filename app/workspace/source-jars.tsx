"use client";

import {useCallback,useEffect,useState} from "react";
import {formatUnits,isAddressEqual,type Address,type Hex} from "viem";
import {createSourceJar} from "../../lib/source-jar-types";
import {deliveryRoutes,type SourceJarRoute} from "../../lib/delivery-types";
import {useWallet} from "../wallet";

type Jar = {address:Address;balance:string};
type Jars = {factory:Address|null;jars:Jar[];creation?:{state:"pending"|"failed"}|{state:"confirmed";address:Address}};

export function useSourceJars(owner:Address,vault:Address,route:SourceJarRoute,visible:boolean,revision:number) {
  const {sendTreasuryTransaction} = useWallet();
  const [data,setData] = useState<Jars>();
  const [busy,setBusy] = useState(false);
  const [hash,setHash] = useState<Hex>();
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const request = useCallback(async (method:"GET"|"POST",signal?:AbortSignal,transaction?:Hex)=>{
    const query = "?route="+route+(transaction ? "&transaction="+transaction : "");
    const response = await fetch("/api/workspace/fee-jars"+query,{method,signal,cache:"no-store",headers:{"X-JarX-Account":owner}});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  },[owner,route]);
  useEffect(()=>{
    if (!visible) return;
    const controller = new AbortController();
    function read() {
      void request("GET",controller.signal,hash).then((result:Jars)=>{
        if (controller.signal.aborted) return;
        setData(result);
        if (result.creation?.state==="failed") setError("Jar creation did not complete.");
        if (result.creation && result.creation.state!=="pending") setPending(false);
      }).catch(()=>{
        if (!controller.signal.aborted) setError("Couldn’t load fee jars. Check the source network.");
      });
    }
    read();
    const interval = pending ? setInterval(read,8000) : undefined;
    return ()=>{controller.abort();clearInterval(interval);};
  },[visible,request,revision,hash,pending]);
  async function create() {
    if (!data?.factory || busy || pending) return;
    setBusy(true);
    setError("");
    try {
      const call = createSourceJar(data.factory,vault);
      const prepared = await request("POST");
      if (!isAddressEqual(call.to,prepared.to) || call.data!==prepared.data) throw new Error("The jar destination changed. Refresh and try again.");
      setHash(await sendTreasuryTransaction(owner,call.to,call.data,0n,deliveryRoutes[route].sourceChain));
      setPending(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t prepare the fee jar.");
    } finally { setBusy(false); }
  }
  return {data,error,busy,hash,pending,create,route};
}

export function SourceJarPicker({controller,value,onChange,allowWallet=false,disabled=false}:{
  controller:ReturnType<typeof useSourceJars>;value:Address|undefined;onChange:(value:Address|undefined)=>void;allowWallet?:boolean;disabled?:boolean;
}) {
  const {data,error,busy,hash,pending,create,route} = controller;
  const {sourceName,sourceExplorer} = deliveryRoutes[route];
  return <div className="vault-actions desk-ethereum-jar-picker">
    {Boolean(data?.jars.length) && <label>{sourceName} {allowWallet ? "USDC source" : "fee jar"}
      <select disabled={disabled} value={value ?? ""} onChange={event=>onChange(event.target.value as Address || undefined)}>
        <option value="">{allowWallet ? "Connected wallet" : "Choose a fee jar"}</option>
        {data?.jars.map(jar=><option key={jar.address} value={jar.address}>
          {jar.address.slice(0,8)}…{jar.address.slice(-4)} · {formatUnits(BigInt(jar.balance),6)} test USDC
        </option>)}
      </select>
    </label>}
    {data?.factory && <button type="button" disabled={disabled || busy || pending} onClick={()=>void create()}>
      {pending ? "Waiting for confirmation…" : `Create ${sourceName} jar in 1Shot`}
    </button>}
    {data && !data.factory && <p>The {sourceName} jar factory needs a verified deployment.</p>}
    {hash && <a className="treasury-link" href={sourceExplorer+hash}
      target="_blank" rel="noreferrer">Jar creation receipt ↗</a>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
