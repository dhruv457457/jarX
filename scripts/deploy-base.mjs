import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPublicClient, encodeDeployData, formatEther, getContractAddress, getAddress, http, keccak256, parseAbi,
  parseEther, TransactionNotFoundError, TransactionReceiptNotFoundError } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const root = fileURLToPath(new URL("../",import.meta.url));
const pinned = "f7642c685c051badf3056c4d7e9ed4777222e1d9";
const token = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export async function artifact(name,upstream=false) {
  return JSON.parse(await readFile(join(root,upstream ? "contracts/cache/tjar-upstream/out" : "out",name+".sol",name+".json"),"utf8"));
}
async function readOptional(path) {
  try { return JSON.parse(await readFile(path,"utf8")); }
  catch(error) { if(error.code === "ENOENT") return null; throw error; }
}
export async function bootstrap({client, account, resource, directory, confirmations = 2}) {
  const chainId = await client.getChainId();
  if (chainId !== 84532 && chainId !== 31337) throw new Error("Only Base Sepolia and local test chains are supported.");
  if (chainId === 84532 && getAddress(resource) !== token) throw new Error("Incorrect Base Sepolia USDC.");
  const decimals = await client.readContract({address:resource,abi:parseAbi(["function decimals() view returns (uint8)"]),functionName:"decimals"});
  if (decimals !== 6) throw new Error("Expected six-decimal settlement token.");
  await mkdir(directory,{recursive:true});
  const progress = join(directory,".intents",String(chainId),account.address);
  await mkdir(progress,{recursive:true});
  async function deploy(name,args,upstream) {
    const build = await artifact(name,upstream);
    const data = encodeDeployData({abi:build.abi, bytecode:build.bytecode.object,args});
    const path = join(progress,name+".json");
    let intent = await readOptional(path);
    if (!intent) {
      const [estimate,price,balance,nonce] = await Promise.all([
        client.estimateGas({account:account.address,data}),client.getGasPrice(),
        client.getBalance({address:account.address}),client.getTransactionCount({address:account.address,blockTag:"pending"}),
      ]);
      const gas = estimate * 12n / 10n, gasPrice = price * 12n / 10n;
      const maximum = gas * gasPrice;
      if (chainId === 84532 && maximum > parseEther("0.002")) throw new Error("Gas for "+name+" exceeds the public deployment budget. Retry when gas prices fall.");
      if (balance < maximum) throw new Error("Deployment needs up to "+formatEther(maximum)+" test ETH for "+name+" at "+account.address+".");
      const raw = await account.signTransaction({chainId,type:"legacy",nonce,gas,gasPrice,data,value:0n});
      const proposed = { raw, hash:keccak256(raw), initHash:keccak256(data), address:getContractAddress({from:account.address,nonce:BigInt(nonce)}) };
      try { await writeFile(path,JSON.stringify(proposed),{flag:"wx",mode:0o600}); intent=proposed; }
      catch(error) { if(error.code!=="EEXIST") throw error; intent=await readOptional(path); }
    }
    if (intent.initHash !== keccak256(data) || intent.hash !== keccak256(intent.raw)) throw new Error("Saved deployment intent differs from this build.");
    let receipt = await client.getTransactionReceipt({hash:intent.hash}).catch(error => {
      if(error instanceof TransactionReceiptNotFoundError) return null; throw error;
    });
    if (!receipt) {
      const seen = await client.getTransaction({hash:intent.hash}).catch(error => { if(error instanceof TransactionNotFoundError) return null; throw error; });
      if (!seen) await client.sendRawTransaction({serializedTransaction:intent.raw});
    }
    receipt = await client.waitForTransactionReceipt({hash:intent.hash,confirmations,timeout:90000});
    if (receipt.status !== "success" || !receipt.contractAddress || getAddress(receipt.contractAddress) !== getAddress(intent.address)) throw new Error("Creation receipt mismatch for "+name);
    const code = await client.getCode({address:intent.address,blockNumber:receipt.blockNumber});
    if (!code || code === "0x") throw new Error("Missing deployed code for "+name);
    return {address:intent.address,codeHash:keccak256(code),block:String(receipt.blockNumber),hash:receipt.transactionHash};
  }
  const feeController = await deploy("FeeController",[account.address],true);
  const jarFactory = await deploy("Factory",[feeController.address],true);
  const collectorFactory = await deploy("CollectorTreasuryFactory",[resource,jarFactory.address,25000000n],false);
  const read = (address,signature,name) => client.readContract({address,abi:parseAbi([signature]),functionName:name});
  const [asset, price, upstream, controller] = await Promise.all([
    read(collectorFactory.address,"function asset() view returns (address)","asset"),
    read(collectorFactory.address,"function releasePrice() view returns (uint256)","releasePrice"),
    read(collectorFactory.address,"function jarFactory() view returns (address)","jarFactory"),
    read(jarFactory.address,"function FEE_CONTROLLER() view returns (address)","FEE_CONTROLLER"),
  ]);
  if (asset !== getAddress(resource) || price !== 25000000n || upstream !== jarFactory.address || controller !== feeController.address) {
    throw new Error("Deployed factory configuration failed verification.");
  }
  const manifest = {chainId,upstreamRevision:pinned,deployer:account.address,resource,threshold:String(price),feeController,jarFactory,collectorFactory};
  const path = join(directory,chainId===84532?"base-sepolia.json":"local.json");
  const temp = path+"."+process.pid+".tmp";
  await writeFile(temp,JSON.stringify(manifest,null,2)+"\n");
  await rename(temp,path);
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const account = privateKeyToAccount(process.env.BASE_SEPOLIA_DEMO_PRIVATE_KEY);
    const client = createPublicClient({chain:baseSepolia,transport:http("https://base-sepolia.g.alchemy.com/v2/"+process.env.ALCHEMY_API_KEY)});
    if (await client.getChainId() !== 84532) throw new Error("Wrong chain.");
    if (!await client.getBalance({address:account.address})) throw new Error("Awaiting Base Sepolia test ETH at "+account.address);
    const result = await bootstrap({client,account,resource:token,directory:join(root,"deployments")});
    console.log("Base Sepolia collector factory:",result.collectorFactory.address,"receipt:",result.collectorFactory.hash);
  } catch(error) {
    // Provider error messages can contain RPC URLs and signed transaction payloads.
    console.error(error.name === "Error" ? error.message : "Deployment stopped ("+error.name+"). Re-run to reconcile the saved intent.");
    process.exitCode = 1;
  }
}
