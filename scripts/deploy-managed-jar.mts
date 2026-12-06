import {mkdir,readFile,rename,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {parseArgs} from "node:util";
import {encodeDeployData,getAddress,getContractAddress,isAddress,isAddressEqual,keccak256,parseEther,TransactionNotFoundError,type Address,type Hex} from "viem";
import {privateKeyToAccount} from "viem/accounts";
import {artifact} from "./deploy-base.mjs";
import {managedJarManifest} from "../lib/managed-jar-types";
import {baseClient,registry,validateRegistry} from "../lib/treasury-chain";
import {baseTestId,testUsdc} from "../lib/treasury-types";

async function optional(path:string) {
  return readFile(path,"utf8").then(raw=>JSON.parse(raw)).catch(error=>{
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function deploy() {
  const {values} = parseArgs({options:{execute:{type:"boolean"}}});
  const key = process.env.JARX_MANAGED_DEPLOYER_PRIVATE_KEY ?? process.env.BASE_SEPOLIA_DEMO_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-f]{64}$/i.test(key)) throw new Error("Set a funded Base Sepolia deployer key.");
  const account = privateKeyToAccount(key as Hex);
  const base = await registry();
  if (!base) throw new Error("A verified Base Sepolia registry is required.");
  const operatorKey = process.env.JARX_MANAGED_OPERATOR_PRIVATE_KEY;
  const operator = process.env.JARX_MANAGED_OPERATOR_ADDRESS
    ?? (operatorKey && /^0x[0-9a-f]{64}$/i.test(operatorKey) ? privateKeyToAccount(operatorKey as Hex).address : undefined);
  if (!operator || !isAddress(operator)) throw new Error("Set a dedicated managed jar operator address or key.");
  const delivery = process.env.JARX_DELIVERY_OPERATOR_ADDRESS;
  if (delivery && isAddress(delivery) && isAddressEqual(operator,delivery)) throw new Error("Use a distinct operator for managed jars and Base delivery.");

  const client = baseClient();
  if (await client.getChainId() !== baseTestId) throw new Error("Expected Base Sepolia.");
  await validateRegistry(client,base);

  const directory = process.env.JARX_DEPLOYMENTS_DIR ?? join(process.cwd(),"deployments");
  const path = join(directory,managedJarManifest);
  const existing = await optional(path);
  if (existing) {
    console.log("Managed jar factory already has a deployment record",existing.address,"receipt",existing.hash);
    return;
  }

  const build = await artifact("ManagedFeeJarFactory");
  const data = encodeDeployData({abi:build.abi,bytecode:build.bytecode.object,
    args:[getAddress(base.collectorFactory.address),getAddress(operator)]});
  const [estimate,price,balance,nonce] = await Promise.all([
    client.estimateGas({account:account.address,data}),client.getGasPrice(),client.getBalance({address:account.address}),
    client.getTransactionCount({address:account.address,blockTag:"pending"}),
  ]);
  const gas = estimate*12n/10n, gasPrice = price*12n/10n;
  const predicted = getContractAddress({from:account.address,nonce:BigInt(nonce)});
  if (!values.execute) {
    console.log(JSON.stringify({chainId:baseTestId,deployer:account.address,operator,registry:base.collectorFactory.address,token:testUsdc,
      predicted,estimatedWei:String(gas*gasPrice),balanceWei:String(balance),dataHash:keccak256(data)},null,2));
    return;
  }
  if (gas*gasPrice > parseEther("0.002") || balance < gas*gasPrice) throw new Error("Testnet deployment exceeds the funded gas budget.");

  const intentDir = join(directory,".intents",String(baseTestId),account.address);
  const intentPath = join(intentDir,"ManagedFeeJarFactory.json");
  type Intent = {raw:Hex;hash:Hex;initHash:Hex;address:Address};
  let intent:Intent|null = await optional(intentPath);
  if (!intent) {
    await mkdir(intentDir,{recursive:true});
    const raw = await account.signTransaction({chainId:baseTestId,type:"legacy",gas,gasPrice,nonce,data});
    intent = {raw,hash:keccak256(raw),initHash:keccak256(data),address:predicted};
    await writeFile(intentPath,JSON.stringify(intent),{flag:"wx",mode:0o600});
  }
  if (intent.initHash !== keccak256(data) || intent.hash !== keccak256(intent.raw)) throw new Error("Saved deployment inputs differ from this build.");

  const seen = await client.getTransaction({hash:intent.hash}).catch(error=>{
    if (error instanceof TransactionNotFoundError) return null;
    throw error;
  });
  if (!seen) await client.request({method:"eth_sendRawTransaction",params:[intent.raw]});
  const receipt = await client.waitForTransactionReceipt({hash:intent.hash,confirmations:2,timeout:120_000});
  if (receipt.status !== "success" || !receipt.contractAddress || !isAddressEqual(receipt.contractAddress,intent.address)) throw new Error("Managed jar factory creation failed.");

  const target = {address:intent.address,abi:build.abi,blockNumber:receipt.blockNumber};
  const [code,chain,asset,boundRegistry,executor] = await Promise.all([
    client.getCode({address:target.address,blockNumber:target.blockNumber}),client.getChainId(),
    client.readContract({...target,functionName:"asset"}),client.readContract({...target,functionName:"registry"}),
    client.readContract({...target,functionName:"operator"}),
  ]) as [Hex|undefined,number,Address,Address,Address];
  if (chain !== baseTestId || !code || code === "0x" || !isAddressEqual(asset,testUsdc) ||
      !isAddressEqual(boundRegistry,getAddress(base.collectorFactory.address)) || !isAddressEqual(executor,getAddress(operator))) {
    throw new Error("Deployment settings do not match the verified registry.");
  }
  const config = {chainId:baseTestId,address:intent.address,registry:getAddress(base.collectorFactory.address),operator:getAddress(operator),
    codeHash:keccak256(code),hash:intent.hash,block:String(receipt.blockNumber),deployedAt:new Date().toISOString()};
  const temp = path+"."+process.pid+".tmp";
  await writeFile(temp,JSON.stringify(config,null,2)+"\n");
  await rename(temp,path);
  console.log("Managed jar factory",config.address,"receipt",config.hash,"operator",config.operator);
}

try { await deploy(); }
catch (error) {
  console.error(error instanceof Error && error.constructor === Error && !/https?:\/\//i.test(error.message)
    ? error.message : "Deployment stopped. Check the saved deployment intent before retrying.");
  process.exitCode = 1;
}
