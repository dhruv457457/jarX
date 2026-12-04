import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import { createPublicClient, createTestClient, createWalletClient, decodeFunctionData, encodeAbiParameters, encodeFunctionData, erc20Abi, http, isAddressEqual, keccak256, parseAbi, parseEther, toFunctionSelector, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { artifact, bootstrap } from "../scripts/deploy-base.mjs";
import { createTreasuryData, testUsdc, vaultAbi } from "../lib/treasury-types";
import { swapQuoter, weth } from "../lib/swap-types";
import {tokenMessenger} from "../lib/delivery-types";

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
    // Fixed cost fixtures for the browser flow. Production reads the Base oracle and Uniswap.
    await test.setCode({address:"0x420000000000000000000000000000000000000F",bytecode:"0x600160005260206000f3"});
    await test.setCode({address:swapQuoter,bytecode:"0x600160005260806000f3"});
    const registry=await bootstrap({client,account:sponsor,resource:testUsdc,directory,confirmations:1});
    const wallet=createWalletClient({account:collector,chain:baseSepolia,transport});
    const payer=createWalletClient({ account:sponsor, chain:baseSepolia, transport });
    await test.setCode({address:tokenMessenger,bytecode:"0x00"});
    const permissionBuild=await artifact("TreasuryDeliveryPermission");
    const permissionHash=await payer.deployContract({abi:permissionBuild.abi,bytecode:permissionBuild.bytecode.object,
      args:[testUsdc,tokenMessenger,sponsor.address]});
    const permission=(await client.waitForTransactionReceipt({hash:permissionHash})).contractAddress;
    assert.ok(permission);
    const permissionCode=await client.getCode({address:permission});
    assert.ok(permissionCode);
    await writeFile(join(directory,"delivery-permission-base-sepolia.json"),JSON.stringify({chainId:84532,
      address:permission,operator:sponsor.address,codeHash:keccak256(permissionCode)}));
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
    return {url, registry, close:()=>child.kill(), async seedBasket(jar:Address) {
      await seedTestUsdc(collector.address,25_000_000n);
      const amountSlot = keccak256(encodeAbiParameters([{ type:"address" }, { type:"uint256" }], [jar, 0n]));
      await test.setStorageAt({address:weth,index:amountSlot,value:toHex(200_000_000_000n,{size:32})});
    }, async fundBuyer(address:Address) {
      await seedTestUsdc(address,2_000_000n);
      await test.setBalance({address,value:parseEther("1")});
    }, async submit(tx:{from:Address;to:Address;data:Hex}, signer = collector){
      if (!isAddressEqual(signer.address,collector.address)) {
        assert.ok(isAddressEqual(tx.from,signer.address));
        const buyer = createWalletClient({account:signer,chain:baseSepolia,transport});
        const hash = await buyer.sendTransaction({to:tx.to,data:tx.data});
        assert.equal((await client.waitForTransactionReceipt({hash})).status,"success");
        await test.mine({blocks:2});
        return hash;
      }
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
      } else if (isAddressEqual(tx.to,permission) || tx.data.startsWith(toFunctionSelector("approve(address,uint256)")) ||
                 tx.data.startsWith(toFunctionSelector("release(uint256,address[],address,uint256)")) ||
                 tx.data.startsWith(toFunctionSelector("setConfig(address,address,uint256,uint256)"))) {
        hash=await wallet.sendTransaction({to:tx.to,data:tx.data});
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
