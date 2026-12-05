"use client";

import {useCallback,useEffect,useState} from "react";
import {formatUnits,isAddressEqual,type Address,type Hex} from "viem";
import {createEthereumJar} from "../../lib/ethereum-jar-types";
import {deliveryRoutes,sepoliaId} from "../../lib/delivery-types";
import {useWallet} from "../wallet";

type Jar = {address:Address;balance:string};
type Jars = {factory:Address|null;jars:Jar[];creation?:{state:"pending"|"failed"}|{state:"confirmed";address:Address}};

export function useEthereumJars(owner:Address,vault:Address,visible:boolean,revision:number) {
  const {sendTreasuryTransaction} = useWallet();
  const [data,setData] = useState<Jars>();
  const [busy,setBusy] = useState(false);
  const [hash,setHash] = useState<Hex>();
  const [pending,setPending] = useState(false);
  const [error,setError] = useState("");
  const request = useCallback(async (method:"GET"|"POST",signal?:AbortSignal,transaction?:Hex)=>{
    const query = transaction ? "?transaction="+transaction : "";
    const response = await fetch("/api/workspace/ethereum-jars"+query,{method,signal,cache:"no-store",headers:{"X-JarX-Account":owner}});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  },[owner]);
  useEffect(()=>{
    if (!visible) return;
    const controller = new AbortController();
    function read() {
      void request("GET",controller.signal,hash).then((result:Jars)=>{
        if (controller.signal.aborted) return;
        setData(result);
        if (result.creation?.state==="failed") setError("The Ethereum jar creation did not complete.");
        if (result.creation && result.creation.state!=="pending") setPending(false);
      }).catch(()=>{
        if (!controller.signal.aborted) setError("Couldn’t load Ethereum jars. Check the source network.");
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
      const call = createEthereumJar(data.factory,vault);
      const prepared = await request("POST");
      if (!isAddressEqual(call.to,prepared.to) || call.data!==prepared.data) throw new Error("The jar destination changed. Refresh and try again.");
      setHash(await sendTreasuryTransaction(owner,call.to,call.data,0n,sepoliaId));
      setPending(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t prepare the Ethereum jar.");
    } finally { setBusy(false); }
  }
  return {data,error,busy,hash,pending,create};
}

export function EthereumJarPicker({controller,value,onChange,allowWallet=false,disabled=false}:{
  controller:ReturnType<typeof useEthereumJars>;value:Address|undefined;onChange:(value:Address|undefined)=>void;allowWallet?:boolean;disabled?:boolean;
}) {
  const {data,error,busy,hash,pending,create} = controller;
  return <div className="vault-actions desk-ethereum-jar-picker">
    {Boolean(data?.jars.length) && <label>{allowWallet ? "Ethereum USDC source" : "Ethereum fee jar"}
      <select disabled={disabled} value={value ?? ""} onChange={event=>onChange(event.target.value as Address || undefined)}>
        <option value="">{allowWallet ? "Connected wallet" : "Choose an Ethereum jar"}</option>
        {data?.jars.map(jar=><option key={jar.address} value={jar.address}>
          {jar.address.slice(0,8)}…{jar.address.slice(-4)} · {formatUnits(BigInt(jar.balance),6)} test USDC
        </option>)}
      </select>
    </label>}
    {data?.factory && <button type="button" disabled={disabled || busy || pending} onClick={()=>void create()}>
      {pending ? "Waiting for Ethereum confirmation…" : "Create Ethereum jar in 1Shot"}
    </button>}
    {data && !data.factory && <p>The Ethereum Sepolia jar factory needs a verified deployment.</p>}
    {hash && <a className="treasury-link" href={deliveryRoutes["ethereum-base"].sourceExplorer+hash}
      target="_blank" rel="noreferrer">Jar creation receipt ↗</a>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
