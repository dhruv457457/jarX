import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { createPublicClient, createTestClient, createWalletClient, encodeAbiParameters, erc20Abi, http, keccak256, parseEther, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { artifact, bootstrap } from "../scripts/deploy-base.mjs";
import { createTreasuryData, testUsdc } from "../lib/treasury-types";

export async function browserChain(port:number, directory:string, collector:ReturnType<typeof privateKeyToAccount>) {
  const child = spawn("anvil",["--silent","--host","127.0.0.1","--port",String(port),"--chain-id","84532","--accounts","0",
    "--disable-min-priority-fee","--base-fee","1000"],{stdio:"ignore",windowsHide:true});
  const url = "http://127.0.0.1:"+port;
  const transport = http(url,{retryCount:0});
  const client = createPublicClient({chain:baseSepolia,transport,cacheTime:0,pollingInterval:150});
  const test = createTestClient({chain:baseSepolia,mode:"anvil",transport});
  const sponsor = privateKeyToAccount(generatePrivateKey());
  try {
    let ready=false;
    for(let i=0;i<60 && !ready;i++){
      ready=await client.getChainId().then(id=>id===84532).catch(()=>false);
      if(!ready) await delay(100);
    }
    assert.ok(ready);
    await test.setBalance({address:sponsor.address,value:parseEther("10")});
    await test.setBalance({address:collector.address,value:parseEther("1")});
    const token=await artifact("TestSettlementAsset");
    await test.setCode({address:testUsdc,bytecode:token.deployedBytecode.object});
    const registry=await bootstrap({client,account:sponsor,resource:testUsdc,directory,confirmations:1});
    const wallet=createWalletClient({account:collector,chain:baseSepolia,transport});
    return {url, registry, close:()=>child.kill(), async fundVault(vault:Address, amount:bigint){
      // Initialize a balance because the copied fixture runtime never ran its constructor.
      const slot = keccak256(encodeAbiParameters([{ type:"address" }, { type:"uint256" }], [sponsor.address, 0n]));
      await test.setStorageAt({ address:testUsdc, index:slot, value:toHex(amount, { size:32 }) });
      const payer = createWalletClient({ account:sponsor, chain:baseSepolia, transport });
      const hash = await payer.writeContract({ address:testUsdc, abi:erc20Abi, functionName:"transfer", args:[vault, amount] });
      assert.equal((await client.waitForTransactionReceipt({hash})).status, "success");
    }, async submit(tx:{from:Address;to:Address;data:Hex}){
      assert.equal(tx.from,collector.address);
      if (tx.data === createTreasuryData) assert.equal(tx.to,registry.collectorFactory.address);
      const hash=await wallet.sendTransaction({to:tx.to,data:tx.data});
      await client.waitForTransactionReceipt({hash});
      await test.mine({blocks:2});
      return hash;
    }};
  } catch(error) {child.kill();throw error;}
}
