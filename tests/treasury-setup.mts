import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { createPublicClient, createWalletClient, createTestClient, erc20Abi, http, parseAbi, parseEther, type Address, type Hex } from "viem";
import { foundry } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bootstrap, artifact } from "../scripts/deploy-base.mjs";
import { recoverProof, setupData, validateRegistry, prepareSetup } from "../lib/treasury-chain";
import type { baseClient } from "../lib/treasury-chain";

const socket = createServer();
await new Promise<void>(resolve=>socket.listen(0,"127.0.0.1",resolve));
const port = (socket.address() as { port:number }).port;
await new Promise<void>(resolve=>socket.close(()=>resolve()));
const chain = spawn("anvil",["--host","127.0.0.1","--port",String(port),"--chain-id","31337","--accounts","0","--gas-price","1000000","--base-fee","1000000","--silent"],{stdio:"ignore",windowsHide:true});
const transport = http("http://127.0.0.1:"+port,{retryCount:0});
const client = createPublicClient({chain:foundry,transport,cacheTime:0,pollingInterval:100});
const test = createTestClient({chain:foundry,mode:"anvil",transport});
const sponsor = privateKeyToAccount(generatePrivateKey());
const collector = privateKeyToAccount(generatePrivateKey());
const second = privateKeyToAccount(generatePrivateKey());
const sponsorWallet = createWalletClient({chain:foundry,account:sponsor,transport});
async function transact(owner:typeof collector,to:Address,data:Hex) {
  const wallet = createWalletClient({chain:foundry,account:owner,transport});
  const hash = await wallet.sendTransaction({to,data});
  const receipt = await client.waitForTransactionReceipt({hash});
  assert.equal(receipt.status,"success");
  return receipt;
}
try {
  let ready=false;
  for (let attempt=0; attempt<50 && !ready; attempt++) {
    ready = await client.getChainId().then(id=>id===31337).catch(()=>false);
    if (!ready) await delay(100);
  }
  assert.ok(ready,"Local Anvil startup");
  for (const account of [sponsor,collector,second]) await test.setBalance({address:account.address,value:parseEther("10")});
  const asset = await artifact("TestSettlementAsset");
  const tokenHash = await sponsorWallet.deployContract({abi:asset.abi,bytecode:asset.bytecode.object});
  const resource = (await client.waitForTransactionReceipt({hash:tokenHash})).contractAddress!;
  const dir = await mkdtemp(join(tmpdir(),"jarx-chain-"));
  const config = await bootstrap({client,account:sponsor,resource,directory:dir,confirmations:1});
  const repeated = await bootstrap({client,account:sponsor,resource,directory:dir,confirmations:1});
  assert.deepEqual(config,repeated);
  const adapter = client as unknown as ReturnType<typeof baseClient>;
  await validateRegistry(adapter,config);
  assert.equal(await recoverProof(adapter,config,collector.address),null);
  const unfunded = privateKeyToAccount(generatePrivateKey()).address;
  assert.equal(await client.getBalance({ address: unfunded }), 0n);
  await prepareSetup(adapter,unfunded,config.collectorFactory.address);
  await prepareSetup(adapter,collector.address,config.collectorFactory.address);
  const receipt = await transact(collector,config.collectorFactory.address,setupData);
  await test.mine({blocks:1});
  const proof = await recoverProof(adapter,config,collector.address);
  assert.ok(proof);
  assert.equal(proof.hash,receipt.transactionHash);
  assert.equal(proof.recipient,proof.vault);
  await transact(collector,config.collectorFactory.address,setupData);
  assert.deepEqual(await recoverProof(adapter,config,collector.address),proof);
  await transact(second,config.collectorFactory.address,setupData);
  await test.mine({blocks:1});
  const other = await recoverProof(adapter,config,second.address);
  assert.ok(other);
  assert.notEqual(other.jar,proof.jar);
  assert.notEqual(other.vault,proof.vault);
  const releaseAbi = parseAbi(["function release(uint256,address[],address,uint256)","function nonce() view returns (uint256)"]);
  const feeTokens: Address[] = [];
  for(let i=0;i<2;i++) {
    const fee = (await client.waitForTransactionReceipt({hash:await sponsorWallet.deployContract({abi:asset.abi,bytecode:asset.bytecode.object})})).contractAddress!;
    feeTokens.push(fee);
    await client.waitForTransactionReceipt({hash:await sponsorWallet.writeContract({address:fee,abi:erc20Abi,functionName:"transfer",args:[proof.jar,5000000n]})});
  }
  await client.waitForTransactionReceipt({hash:await sponsorWallet.writeContract({address:resource,abi:erc20Abi,functionName:"approve",args:[proof.releaser,25000000n]})});
  const nonce = await client.readContract({address:proof.releaser,abi:releaseAbi,functionName:"nonce"});
  const release = await client.waitForTransactionReceipt({hash:await sponsorWallet.writeContract({address:proof.releaser,abi:releaseAbi,functionName:"release",args:[nonce,[feeTokens[0]],second.address,0n]})});
  assert.equal(release.status,"success");
  const balance = (token:Address,address:Address)=>client.readContract({address:token,abi:erc20Abi,functionName:"balanceOf",args:[address]});
  assert.equal(await balance(resource,proof.vault),25000000n);
  assert.equal(await balance(feeTokens[1],proof.jar),5000000n);
  assert.equal(await balance(feeTokens[0],second.address),5000000n);
  console.log("PASS pinned upstream deployment, resumable factory, owner isolation, original receipt recovery and 25 test USDC release (local chain 31337).");
} finally { chain.kill(); }
