import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  encodeDeployData, encodeFunctionData, erc20Abi, formatEther, formatUnits, getContractAddress, isHash,
  keccak256, parseAbi, parseEther, parseUnits, zeroAddress, isAddress, isAddressEqual, getAddress, type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arcTestId, arcUsdc } from "../lib/arc-swap";
import { estimateBaseFees } from "../lib/base-cost";
import { permit2, permitAbi, recordingNetworks, recordingFactoryAbi, recordingPoolFee,
  recordingDollar, recordingFee, recordingTokenNames } from "../lib/recording-pools";
import { networkClient } from "../lib/networks";
import { baseClient } from "../lib/treasury-chain";
import { sepoliaId } from "../lib/delivery-types";
import { sourceJarFactory, sourceJarManifest } from "../lib/source-jar";
import { baseTestId } from "../lib/treasury-types";
import { recordingSwapCount } from "../lib/swap-run-types";

const positions = parseAbi([
  "function createAndInitializePoolIfNecessary(address token0,address token1,uint24 fee,uint160 sqrtPriceX96) payable returns (address pool)",
  "function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);
const poolAbi = parseAbi(["function liquidity() view returns (uint128)"]);
type Intent = {hash:Hex; raw:Hex; gasBudget:string; nonce:number; target?:Address};

const {values} = parseArgs({options:{execute:{type:"boolean"},seed:{type:"string"},"max-gas-eth":{type:"string"},
  "max-gas-usdc":{type:"string"},arc:{type:"boolean"},ethereum:{type:"boolean"},"project-dollar":{type:"boolean"},"fund-wallets":{type:"boolean"}}});
const arc = values.arc;
if (arc && (values.ethereum || values["project-dollar"] || values["fund-wallets"] || values.seed || values["max-gas-eth"]) ||
    !arc && values["max-gas-usdc"]) throw new Error("Arc uses the existing USDC/EURC pool and a USDC gas cap.");
const v3Chain = values.ethereum ? sepoliaId : baseTestId;
const chain = arc ? arcTestId : v3Chain;
const network = arc ? "Arc Testnet" : values.ethereum ? "Ethereum Sepolia" : "Base Sepolia";
const {factory:recordingFactory,positionManager,router:swapRouter,usdc:v3Usdc} = recordingNetworks[v3Chain];
const testUsdc = arc ? arcUsdc : v3Usdc;
const prefix = arc ? "JARX_ARC_RECORDING" : values.ethereum ? "JARX_ETH_RECORDING" : "JARX_RECORDING";
if (values.ethereum && (!values["project-dollar"] || values["fund-wallets"])) {
  throw new Error("Ethereum recording uses --project-dollar with a dedicated trader.");
}
const seedArg = values.seed ?? (values.ethereum ? "2000" : "25");
const tradeArg = arc ? process.env.JARX_ARC_RECORDING_AMOUNT ?? "5" : values.ethereum ? process.env.JARX_ETH_RECORDING_AMOUNT ?? "80"
  : process.env.JARX_RECORDING_USDC_PER_SWAP ?? "10";
if (!/^\d{1,7}(\.\d{1,6})?$/.test(seedArg) || !/^\d{1,3}(\.\d{1,6})?$/.test(tradeArg)) {
  throw new Error("Use a positive amount for liquidity and each swap.");
}
const amount = parseUnits(tradeArg,6);
const seed = parseUnits(seedArg,6), volume = amount*BigInt(recordingSwapCount);
if (!seed || !volume) throw new Error("Both the seed and swap amounts must be positive.");
const capArg = arc ? values["max-gas-usdc"] ?? "0.25" : values["max-gas-eth"] ?? "0.01";
if (!/^0\.\d{1,18}$/.test(capArg) || parseEther(capArg)<=0n) throw new Error("Use a positive gas cap below 1.");
const cap = parseEther(capArg);
const key = process.env[prefix+"_TRADER_KEY"];
if (!key || !isHash(key)) throw new Error("Configure a dedicated "+prefix+"_TRADER_KEY first.");
const trader = privateKeyToAccount(key);
const funding = values["fund-wallets"] ? fundingWallets() : [];
const client = networkClient(chain);
if (await client.getChainId() !== chain) throw new Error("Use a "+network+" RPC.");

const deployments = process.env.JARX_DEPLOYMENTS_DIR ?? join(process.cwd(),"deployments");
const directory = arc ? join(deployments,".intents","recording","arc",trader.address)
  : join(deployments,".intents","recording",...(values.ethereum ? ["ethereum"] : []),
  trader.address,...(values["project-dollar"] ? ["project-dollar"] : []),seed.toString(),volume.toString());
const [balance,eth] = await Promise.all([
  client.readContract({address:testUsdc,abi:erc20Abi,functionName:"balanceOf",args:[trader.address]}),
  client.getBalance({address:trader.address}),
]);
const fundUsdc = funding.reduce((total,wallet)=>total+wallet.usdc,0n);
const required = (arc ? volume : values["project-dollar"] ? recordingFee(amount)*BigInt(recordingSwapCount) : seed*2n+volume)+fundUsdc;
const jarRoute = arc ? "arc-base" : "ethereum-base";
const jarArtifactName = arc ? "ArcFeeJarFactory" : "EthereumFeeJarFactory";
const factory = arc || values.ethereum ? await sourceJarFactory(jarRoute) : null;
console.log(JSON.stringify({network,trader:trader.address,...(arc ? {jarFactory:factory?.factory ?? null,expectedBatchFees:formatUnits(recordingFee(amount)*BigInt(recordingSwapCount),6)}
  : {seedPerPool:formatUnits(seed,6)}),
  inputAsset:values["project-dollar"] ? "jxUSD" : "Circle test USDC",runVolume:formatUnits(volume,6),
  freshSetupRequiresTestUsdc:formatUnits(required,6),testUsdc:formatUnits(balance,6),
  funding:funding.map(wallet=>({role:wallet.role,address:wallet.address,testUsdc:formatUnits(wallet.usdc,6),
    testEth:formatEther(wallet.eth),eachProjectTokenTestUnits:100})),
  ...(arc ? {gasAsset:"test USDC",nativeTestUsdc:formatEther(eth)} : {testEth:formatEther(eth)}),
  gasCap:formatEther(cap),broadcast:Boolean(values.execute)},null,2));
if (values.execute) await provision();

async function provision() {
  if (eth === 0n) throw new Error("The trader needs "+network+(arc ? " test USDC" : " test ETH")+" to broadcast.");
  await mkdir(directory,{recursive:true});
  if (!arc && balance < required && !await readIntent("pool-0") && !await readIntent("pool-1")) {
    throw new Error("The trader needs enough Circle test USDC for the selected setup, funding, and trades.");
  }
  const tokens:Address[] = [];
  let reserved = 0n;
  async function send(label:string,data:Hex,to?:Address,value=0n) {
    const path = join(directory,label+".json");
    let intent = await readIntent(label);
    if (!intent) {
      const block = await client.getBlock();
      const [[fees,l1],gasUsed,nonce,balance] = await Promise.all([
        chain===baseTestId ? estimateBaseFees(baseClient(),block.number) : client.estimateFeesPerGas().then(fees=>[fees,0n] as const),
        client.estimateGas({account:trader.address,to,data,value}),
        client.getTransactionCount({address:trader.address,blockTag:"pending"}),client.getBalance({address:trader.address}),
      ]);
      if (!fees || l1 === null) throw new Error(network+" network fees are unavailable.");
      const gas = gasUsed*12n/10n;
      const gasBudget = gas*fees.maxFeePerGas+l1;
      if (reserved+gasBudget > cap || balance < gasBudget+value) throw new Error("Setup exceeds the "+network+" gas balance or cap.");
      const raw = await trader.signTransaction({type:"eip1559",chainId:chain,to,data,gas,nonce,value,
        maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas});
      intent = {hash:keccak256(raw),raw,gasBudget:String(gasBudget),nonce,
        target:to ?? getContractAddress({from:trader.address,nonce:BigInt(nonce)})};
      await writeFile(path,JSON.stringify(intent),{flag:"wx",mode:0o600});
    }
    if (keccak256(intent.raw) !== intent.hash) throw new Error("The saved transaction hash does not match its signed calldata.");
    reserved += BigInt(intent.gasBudget);
    if (reserved > cap) throw new Error("The existing deployment plan exceeds the selected gas cap.");
    const mined = await client.getTransactionReceipt({hash:intent.hash}).catch(error=>{
      if (error instanceof Error && error.name === "TransactionReceiptNotFoundError") return null;
      throw error;
    });
    if (!mined) {
      const nonce = await client.getTransactionCount({address:trader.address,blockTag:"safe"});
      if (nonce > intent.nonce) throw new Error("Another transaction consumed the nonce for "+label+".");
      await client.sendRawTransaction({serializedTransaction:intent.raw}).catch(error=>{
        if (!/already known|nonce too low/i.test(error?.details ?? "")) {
          throw new Error("Submission of "+label+" ("+intent.hash+") needs review. "+
            (error?.shortMessage ?? "The RPC did not accept the signed transaction."));
        }
      });
    }
    const receipt = await client.waitForTransactionReceipt({hash:intent.hash,confirmations:2,timeout:60_000});
    if (receipt.status !== "success" || receipt.transactionHash !== intent.hash ||
        (await client.getBlock({blockNumber:receipt.blockNumber})).hash !== receipt.blockHash ||
        (!to && receipt.contractAddress?.toLowerCase() !== intent.target?.toLowerCase())) {
      throw new Error("Unexpected receipt "+intent.hash+" for "+label+".");
    }
    console.log(label,receipt.transactionHash);
    return intent.target!;
  }
  if ((arc || values.ethereum) && !factory) {
    const jarArtifact = JSON.parse(await readFile(new URL("../out/EthereumFeeJarFactory.sol/"+jarArtifactName+".json",import.meta.url),"utf8"));
    const address = await send(arc ? "arc-jar-factory" : "ethereum-jar-factory",encodeDeployData({abi:jarArtifact.abi,bytecode:jarArtifact.bytecode.object}));
    const code = await client.getCode({address});
    if (!code || code === "0x") throw new Error("The source jar factory has no deployed code.");
    await writeFile(join(deployments,sourceJarManifest(jarRoute)),
      JSON.stringify({chainId:chain,address,codeHash:keccak256(code)},null,2)+"\n",{flag:"wx"});
  }
  if (arc) return;
  const artifact = JSON.parse(await readFile(new URL("../out/RecordingToken.sol/RecordingToken.json",import.meta.url),"utf8"));
  const approve = (label:string,token:Address,spender:Address,amount:bigint) => send(label,
    encodeFunctionData({abi:erc20Abi,functionName:"approve",args:[spender,amount]}),token);
  const deploy = (label:string,names:readonly [string,string]) =>
    send(label,encodeDeployData({abi:artifact.abi,bytecode:artifact.bytecode.object,args:names}));
  const input = values["project-dollar"] ? await deploy("input-token",recordingDollar) : testUsdc;
  for (const [index,names] of recordingTokenNames.entries()) {
    const token = await deploy("token-"+index,names);
    tokens.push(token);
    await approve("token-approval-"+index,token,positionManager,seed);
    await approve("seed-approval-"+index,input,positionManager,seed);
    const [token0,token1] = [token,input].sort((a,b)=>a.toLowerCase().localeCompare(b.toLowerCase()));
    const deadline = (await client.getBlock()).timestamp+1800n;
    const minimum = seed*98n/100n;
    await send("pool-"+index,encodeFunctionData({abi:positions,functionName:"multicall",args:[[
      encodeFunctionData({abi:positions,functionName:"createAndInitializePoolIfNecessary",args:[token0,token1,recordingPoolFee,2n**96n]}),
      encodeFunctionData({abi:positions,functionName:"mint",args:[{token0,token1,fee:recordingPoolFee,
        tickLower:-887270,tickUpper:887270,amount0Desired:seed,amount1Desired:seed,amount0Min:minimum,amount1Min:minimum,
        recipient:trader.address,deadline}]}),
    ]]}),positionManager);
    const pool = await client.readContract({address:recordingFactory,abi:recordingFactoryAbi,functionName:"getPool",args:[token0,token1,recordingPoolFee]});
    if (pool === zeroAddress || !await client.readContract({address:pool,abi:poolAbi,functionName:"liquidity"})) {
      throw new Error("Missing initialized pool liquidity.");
    }
    console.log(names[1],token,pool);
  }
  const expiration = Number((await client.getBlock()).timestamp)+7*86400;
  async function setupPermit(label:string,token:Address,budget:bigint) {
    await approve("permit2-"+label,token,permit2,budget);
    const intent = values["project-dollar"] ? "permit2-router-"+label : "permit2-router";
    await send(intent,encodeFunctionData({abi:permitAbi,functionName:"approve",
      args:[token,swapRouter,budget,expiration]}),permit2);
  }
  if (values["project-dollar"]) await setupPermit("jxusd",input,volume);
  await setupPermit("usdc",testUsdc,values["project-dollar"] ? recordingFee(amount)*BigInt(recordingSwapCount) : volume);
  for (const {role,address,eth,usdc} of funding) {
    const label = role+"-"+address;
    await send(label+"-eth","0x",address,eth);
    const assets = values["project-dollar"] ? [input,...tokens] : tokens;
    for (const [index,token] of [testUsdc,...assets].entries()) {
      await send(label+"-token-"+index,encodeFunctionData({abi:erc20Abi,functionName:"transfer",
        args:[address,index === 0 ? usdc : 100_000_000n]}),token);
    }
  }
  console.log(prefix+"_TOKENS="+tokens.join(","));
  if (values["project-dollar"]) console.log(prefix+"_INPUT_TOKEN="+input);
  if (values.ethereum) console.log(prefix+"_AMOUNT="+tradeArg);
}

function fundingWallets() {
  const owner = process.env.JARX_RECORDING_OWNER;
  const buyerKey = process.env.JARX_RECORDING_BUYER_KEY;
  if (!owner || !isAddress(owner,{strict:false}) || !buyerKey || !isHash(buyerKey)) {
    throw new Error("Set the recording owner and buyer key before funding wallets.");
  }
  const buyer = privateKeyToAccount(buyerKey).address;
  if (isAddressEqual(owner,buyer) || isAddressEqual(owner,trader.address) || isAddressEqual(buyer,trader.address)) {
    throw new Error("Use three distinct recording wallets.");
  }
  return [
    {role:"collector",address:getAddress(owner.toLowerCase()),usdc:2_000_000n,eth:parseEther("0.002")},
    {role:"buyer",address:buyer,usdc:1_000_000n,eth:parseEther("0.002")},
  ];
}

async function readIntent(label:string): Promise<Intent | null> {
  try { return JSON.parse(await readFile(join(directory,label+".json"),"utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
