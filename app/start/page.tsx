import { AddressForm } from "../inspect/address-form";
import { WalletAction, WalletFeedback } from "../wallet";
import "./start.css";

export default function Start() {
  return <>
    <header><div className="wrap nav"><a className="brand" href="/"><img src="/jarx-mark.svg" alt="" />JarX</a><a href="/#release">Release trace</a></div></header>
    <main className="entry wrap">
      <h1>Start with one jar.</h1>
      <section><div><h2>Explore a fee collection</h2><p>Inspect 50 historical deposits, the assets a searcher bought, and the receipt for 10,000 USDG.</p></div><a className="primary" href="/#map">Explore the example</a></section>
      <section><div><h2>Bring your treasury or jar</h2><p>Look up a treasury’s USDC balance, or inspect the owner and releaser of a fee jar. All you need is its public address.</p></div>
        <AddressForm />
      </section>
      <section><div><h2>Open your workspace</h2><p>Use your 1Shot wallet to sign in and choose a treasury.</p></div><div><WalletAction /><WalletFeedback /></div></section>
    </main>
  </>;
}
