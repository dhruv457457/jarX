import {mkdir,readFile,rename,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {encodeDeployData,getContractAddress,isAddress,isAddressEqual,keccak256,parseEther,TransactionNotFoundError,type Address,type Hex} from "viem";
import {privateKeyToAccount} from "viem/accounts";
import {artifact} from "./deploy-base.mjs";
import {tokenMessenger} from "../lib/delivery-types";
import {deliveryPermissionAbi} from "../lib/delivery-permission-types";
import {baseClient} from "../lib/treasury-chain";
import {baseTestId,testUsdc} from "../lib/treasury-types";

async function optional(path:string) {
  return readFile(path,"utf8").then(raw=>JSON.parse(raw)).catch(error=>{
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function deploy() {
  const key = process.env.BASE_SEPOLIA_DEMO_PRIVATE_KEY;
  const operator = process.env.JARX_DELIVERY_OPERATOR_ADDRESS;
  if (!key || !/^0x[0-9a-f]{64}$/i.test(key) || !operator || !isAddress(operator)) throw new Error("Set the testnet deployer key and delivery operator address.");
  const account = privateKeyToAccount(key as Hex);
  const client = baseClient();
  if (await client.getChainId() !== baseTestId) throw new Error("Expected Base Sepolia.");
  const directory = join(process.cwd(),"deployments");
  const path = join(directory,"delivery-permission-base-sepolia.json");
  if (await optional(path)) throw new Error("Delivery permissions already have a deployment record.");
  const intentDir = join(directory,".intents",String(baseTestId),account.address);
  await mkdir(intentDir,{recursive:true});
  const intentPath = join(intentDir,"TreasuryDeliveryPermission.json");
  const build = await artifact("TreasuryDeliveryPermission");
  const data = encodeDeployData({abi:build.abi,bytecode:build.bytecode.object,args:[testUsdc,tokenMessenger,operator]});
  type Intent = {raw:Hex;hash:Hex;initHash:Hex;address:Address};
  let intent:Intent|null = await optional(intentPath);
  if (!intent) {
    const [estimate,price,balance,nonce] = await Promise.all([
      client.estimateGas({account:account.address,data}),client.getGasPrice(),client.getBalance({address:account.address}),
      client.getTransactionCount({address:account.address,blockTag:"pending"}),
    ]);
    const gas = estimate*12n/10n, gasPrice = price*12n/10n;
    if (gas*gasPrice > parseEther("0.002") || balance < gas*gasPrice) throw new Error("Testnet deployment exceeds the funded gas budget.");
    const raw = await account.signTransaction({chainId:baseTestId,type:"legacy",gas,gasPrice,nonce,data});
    intent = {raw,hash:keccak256(raw),initHash:keccak256(data),address:getContractAddress({from:account.address,nonce:BigInt(nonce)})};
    await writeFile(intentPath,JSON.stringify(intent),{flag:"wx",mode:0o600});
  }
  if (intent.initHash !== keccak256(data) || intent.hash !== keccak256(intent.raw)) throw new Error("Saved deployment inputs differ from this build.");
  const seen = await client.getTransaction({hash:intent.hash}).catch(error=>{
    if (error instanceof TransactionNotFoundError) return null;
    throw error;
  });
  if (!seen) await client.request({method:"eth_sendRawTransaction",params:[intent.raw]});
  const receipt = await client.waitForTransactionReceipt({hash:intent.hash,confirmations:2,timeout:90_000});
  if (receipt.status !== "success" || !receipt.contractAddress || !isAddressEqual(receipt.contractAddress,intent.address)) throw new Error("Permission creation failed.");
  const target = {address:intent.address,abi:deliveryPermissionAbi,blockNumber:receipt.blockNumber};
  const [code,asset,messenger,executor] = await Promise.all([
    client.getCode({address:target.address,blockNumber:target.blockNumber}),client.readContract({...target,functionName:"asset"}),
    client.readContract({...target,functionName:"messenger"}),client.readContract({...target,functionName:"operator"}),
  ]);
  if (!code || !isAddressEqual(asset,testUsdc) || !isAddressEqual(messenger,tokenMessenger) || !isAddressEqual(executor,operator)) throw new Error("Deployment settings do not match.");
  const config = {chainId:baseTestId,address:intent.address,operator:executor,codeHash:keccak256(code),hash:intent.hash,block:String(receipt.blockNumber)};
  const temp = path+"."+process.pid+".tmp";
  await writeFile(temp,JSON.stringify(config,null,2)+"\n");
  await rename(temp,path);
  console.log("Delivery permission contract",config.address,"receipt",config.hash);
}

try { await deploy(); }
catch (error) {
  console.error(error instanceof Error && error.constructor === Error && !/https?:\/\//i.test(error.message)
    ? error.message : "Deployment stopped. Check the saved deployment intent before retrying.");
  process.exitCode = 1;
}
