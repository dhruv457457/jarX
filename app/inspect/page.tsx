import { inspect } from "../../lib/inspect";
import "../start/start.css";

export default async function Inspect({ searchParams }: { searchParams: Promise<{ chain?: string; jar?: string; kind?: string; from?: string }> }) {
  const { chain, jar, kind = "jar", from } = await searchParams;
  const data = await inspect(chain, jar, kind);
  return <main className="entry wrap"><a className="workspace-back" href={from === "workspace" ? "/workspace?setup=connect" : "/start"}>{from === "workspace" ? "← Back to your workspace" : "← Back to setup"}</a><h1>{kind === "treasury" ? "Treasury balance" : "Jar inspection"}</h1>
    {data.error ? <p role="status">{data.error}</p> : <><p>{data.chain} · Block {data.block} · Public contract read</p>
      <dl><dt>Address</dt><dd>{data.address}</dd>{kind === "treasury" ? <><dt>USDC balance</dt><dd>{data.balance} USDC</dd></> :
        <><dt>Owner</dt><dd>{data.owner}</dd><dt>Releaser</dt><dd>{data.releaser}</dd></>}</dl>
      <a href={data.explorer + "/address/" + data.address} target="_blank" rel="noreferrer">View address on explorer</a>
      {kind === "jar" && <p>These values come from the contract interface. Factory provenance and authority to manage the proceeds require separate checks.</p>}</>}
  </main>;
}
