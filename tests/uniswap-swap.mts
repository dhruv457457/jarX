import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { createPublicClient, createTestClient, createWalletClient, erc20Abi, http, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia, bscTestnet, sepolia } from "viem/chains";
import { buildSwap, swapFee, swapVenues } from "../lib/swap-types";
import { quoteTreasurySwap, verifyTreasurySwap } from "../lib/swap-chain";


const chain = process.argv[2] === "bnb" ? bscTestnet : process.argv[2] === "ethereum" ? sepolia : baseSepolia;
const venue = swapVenues.find(candidate=>candidate.chain === chain.id)!;
const wrapped = venue.wrapped;
const listener = createServer();
await new Promise<void>(resolve => listener.listen(0,"127.0.0.1",resolve));
const port = (listener.address() as { port:number }).port;
await new Promise<void>(resolve => listener.close(() => resolve()));
const fork = spawn("anvil",[
  "--host","127.0.0.1","--port",String(port),"--chain-id",String(chain.id),
  "--fork-url", process.env.JARX_TEST_FORK_URL ?? {
    84532:"https://sepolia.base.org",11155111:"https://ethereum-sepolia-rpc.publicnode.com",
    97:"https://bsc-testnet-rpc.publicnode.com",
  }[chain.id],
  ...(chain.id === 84532 ? ["--fork-block-number","67431020"] : []), "--silent",
], { stdio:"ignore", windowsHide:true });
const endpoint = "http://127.0.0.1:"+port;
process.env[{84532:"BASE_SEPOLIA_RPC_URL",11155111:"ETH_SEPOLIA_RPC_URL",97:"BSC_TESTNET_RPC_URL"}[chain.id]] = endpoint;
const transport = http(endpoint,{retryCount:0,timeout:30000});
const client = createPublicClient({chain,transport,cacheTime:0,pollingInterval:100});
const test = createTestClient({chain,mode:"anvil",transport});
const account = privateKeyToAccount(generatePrivateKey());
const wallet = createWalletClient({chain,account,transport});
const jar = "0x441263EcF413530b05b044Bc3f7435ce13539983";
const scope = { collector:account.address, jar } as const;
const amount = parseEther("0.001");

try {
  let ready = false;
  for (let i = 0; i < 70 && !ready; i++) {
    ready = await client.getChainId().then(id => id === chain.id).catch(() => false);
    if (!ready) await delay(200);
  }
  assert.ok(ready,"Base Sepolia fork startup");
  const empty = await quoteTreasurySwap(scope,amount,venue);
  assert.equal(empty.funded,false);
  await test.setBalance({address:account.address,value:parseEther("0.01")});
  const quote = await quoteTreasurySwap(scope,amount,venue);
  assert.equal(quote.funded,true);
  assert.equal(BigInt(quote.fee),swapFee(amount));
  const balance = (token:typeof wrapped, address:typeof jar | typeof account.address) => client.readContract({
    address:token,abi:erc20Abi,functionName:"balanceOf",args:[address],
  });
  const before = await balance(wrapped,jar);
  const bad = buildSwap(account.address,jar,venue.outputToken,amount,BigInt(quote.output)*2n,BigInt(quote.deadline),venue);
  const rejected = await wallet.sendTransaction({to:venue.router,data:bad,value:amount,gas:650_000n});
  assert.equal((await client.waitForTransactionReceipt({hash:rejected})).status,"reverted");
  assert.equal(await balance(wrapped,jar),before);
  const data = buildSwap(account.address,jar,venue.outputToken,amount,BigInt(quote.minimum),BigInt(quote.deadline),venue);
  const hash = await wallet.sendTransaction({to:venue.router,data,value:amount});
  assert.equal((await client.waitForTransactionReceipt({hash})).status,"success");
  await test.mine({blocks:1});
  assert.equal(await balance(wrapped,jar)-before,swapFee(amount));
  assert.equal((await verifyTreasurySwap(scope,rejected,venue)).status,"reverted");
  const result=await verifyTreasurySwap(scope,hash,venue);
  assert.equal(result.status,"confirmed");
  if(result.status!=="confirmed") throw new Error("Swap receipt could not be matched");
  assert.equal(BigInt(result.evidence.input),amount);
  assert.equal(BigInt(result.evidence.fee),swapFee(amount));
  assert.equal(BigInt(result.evidence.output),await balance(venue.outputToken,account.address));
  assert.equal((await verifyTreasurySwap({...scope,collector:privateKeyToAccount(generatePrivateKey()).address},hash,venue)).status,"unverified");
  console.log(venue.network + ": PASS live-router fork quote, atomic fee on success, no fee on failed minimum, and receipt isolation.");
} finally {
  fork.kill();
}
