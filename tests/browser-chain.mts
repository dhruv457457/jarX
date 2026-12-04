import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { createPublicClient, createTestClient, createWalletClient, decodeFunctionData, encodeAbiParameters, encodeFunctionData, erc20Abi, http, isAddressEqual, keccak256, parseAbi, parseEther, toFunctionSelector, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { artifact, bootstrap } from "../scripts/deploy-base.mjs";
import { createTreasuryData, testUsdc, vaultAbi } from "../lib/treasury-types";
import { weth } from "../lib/swap-types";

export async function browserChain(port:number, directory:string, collector:ReturnType<typeof privateKeyToAccount>) {
  const child = spawn("anvil",["--silent","--host","127.0.0.1","--port",String(port),"--chain-id","84532","--accounts","0",
    "--hardfork","prague","--disable-min-priority-fee","--base-fee","1000"],{stdio:"ignore",windowsHide:true});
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
    const token=await artifact("TestSettlementAsset");
    await test.setCode({address:testUsdc,bytecode:token.deployedBytecode.object});
    await test.setCode({address:weth,bytecode:token.deployedBytecode.object});
    const registry=await bootstrap({client,account:sponsor,resource:testUsdc,directory,confirmations:1});
    const wallet=createWalletClient({account:collector,chain:baseSepolia,transport});
    const payer=createWalletClient({ account:sponsor, chain:baseSepolia, transport });
    const relayArtifact=await artifact("TestSponsoredSetup");
    const deployment=await payer.deployContract({
      abi:relayArtifact.abi, bytecode:relayArtifact.bytecode.object, args:[testUsdc,registry.collectorFactory.address],
    });
    const relay=(await client.waitForTransactionReceipt({hash:deployment})).contractAddress;
    assert.ok(relay);
    async function seedTestUsdc(address:Address, amount:bigint) {
      const slot = keccak256(encodeAbiParameters([{ type:"address" }, { type:"uint256" }], [address, 0n]));
      await test.setStorageAt({ address:testUsdc, index:slot, value:toHex(amount, { size:32 }) });
    }
    await seedTestUsdc(collector.address,1_000_000n);
    return {url, registry, close:()=>child.kill(), async buyJar(jar:Address, releaser:Address){
      const amount = 25_000_000n;
      await seedTestUsdc(sponsor.address,amount);
      const amountSlot = keccak256(encodeAbiParameters([{ type:"address" }, { type:"uint256" }], [jar, 0n]));
      await test.setStorageAt({address:weth,index:amountSlot,value:toHex(200_000_000_000n,{size:32})});
      const approval = await payer.writeContract({address:testUsdc,abi:erc20Abi,functionName:"approve",args:[releaser,amount]});
      assert.equal((await client.waitForTransactionReceipt({hash:approval})).status,"success");
      const releaseAbi=parseAbi(["function release(uint256,address[],address,uint256)"]);
      const hash=await payer.writeContract({address:releaser,abi:releaseAbi,functionName:"release",args:[0n,[weth],sponsor.address,0n]});
      assert.equal((await client.waitForTransactionReceipt({hash})).status,"success");
      await test.mine({blocks:2});
      return hash;
    }, async submit(tx:{from:Address;to:Address;data:Hex}){
      assert.ok(isAddressEqual(tx.from,collector.address));
      let hash:Hex;
      if (tx.data === createTreasuryData) {
        assert.ok(isAddressEqual(tx.to,registry.collectorFactory.address));
        assert.equal(await client.getBalance({address:collector.address}),0n);
        const authorization=await wallet.signAuthorization({contractAddress:relay});
        hash=await payer.sendTransaction({
          to:collector.address, data:toFunctionSelector("createWithFee()"), authorizationList:[authorization],
        });
        assert.ok(isAddressEqual((await client.waitForTransactionReceipt({hash})).from,sponsor.address));
        assert.equal(await client.getBalance({address:collector.address}),0n);
        assert.equal(await client.readContract({
          address:testUsdc, abi:erc20Abi, functionName:"balanceOf", args:[sponsor.address],
        }),1_000_000n);
        await test.setBalance({address:collector.address,value:parseEther("1")});
      } else {
        const { functionName,args } = decodeFunctionData({abi:vaultAbi,data:tx.data});
        assert.equal(functionName,"withdraw");
        if (functionName !== "withdraw") throw new Error("Expected a withdrawal");
        hash=await payer.sendTransaction({ to:collector.address,
          data:encodeFunctionData({abi:parseAbi(["function claimVault(address,uint256)"]),functionName:"claimVault",args:[tx.to,args[0]]}),
        });
      }
      assert.equal((await client.waitForTransactionReceipt({hash})).status,"success");
      await test.mine({blocks:2});
      return hash;
    }};
  } catch(error) {child.kill();throw error;}
}
