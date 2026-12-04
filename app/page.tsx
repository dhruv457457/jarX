import { LandingEffects } from "./landing-effects";
import { WalletAction, WalletFeedback } from "./wallet";

export default function Home() {
  return <>
    <a className="skip" href="#main">Skip to content</a>
<header><div className="wrap nav">
  <a className="brand" href="#main" aria-label="JarX home"><img src="/jarx-mark.svg" alt="" />JarX</a>
  <nav aria-label="Sections"><a href="#mechanism">How it works</a><a href="#release">Release trace</a><a href="#questions">FAQ</a></nav>
  <WalletAction className="navlab wallet-action" />
</div></header>
<main id="main">
  <section className="hero" data-intro="" aria-labelledby="headline">
    <div className="scene" aria-hidden="true">
      <div className="flow"><video id="terrain" muted loop playsInline preload="none" poster="/art/strata.webp"></video></div>
      <canvas className="particle-wake" width="216" height="216" hidden></canvas>
      <div className="coin-orbit eth"><div className="coin-flight"><img src="/art/coin-eth.webp" width="608" height="352" alt="" fetchPriority="high" /></div></div>
      <div className="coin-orbit usdt"><div className="coin-flight"><img src="/art/coin-usdt.webp" width="608" height="352" alt="" fetchPriority="high" /></div></div>
    </div>
    <div className="hero-copy">
      <a className="track-line" href="#mechanism"><span className="lattice" aria-hidden="true"></span>Uniswap TJAR <i> / </i> Fee collection</a>
      <h1 id="headline">Many fee tokens.<br />One payout.</h1>
      <p>See what your app earned, what sold, and what reached your treasury. Follow one <a className="hero-protocol" href="#mechanism"><img src="/art/uniswap-icon-pink.svg" alt="" />Uniswap TJAR</a> release from deposits to payout.</p>
      <div className="hero-actions"><WalletAction className="primary wallet-action" /><a className="secondary" href="#mechanism">See how it works</a></div>
      <WalletFeedback />
    </div>
    <div className="hero-foot wrap"><span>Ethereum mainnet <b>·</b> Historical replay</span><button className="motion" id="motion" aria-pressed="false"><img alt="" src="/art/pause.svg" /><span>Pause motion</span></button></div>
  </section>
  <section className="map-section wrap" id="map" aria-labelledby="map-title">
    <h2 id="map-title">One jar collected <em>23 different tokens.</em> When it opened, <em>9 of those tokens</em> were left out.</h2>
    <figure className="deposit-figure">
      <div className="map-inset"><div className="deposit-map" id="deposit-map" role="group" aria-label="50 sampled deposits. Use arrow keys to inspect a deposit."></div>
        <span id="map-hover" aria-hidden="true" hidden></span></div>
      <figcaption><span>50 deposits before the release</span><span className="legend"><i className="gold"></i>Token included <i className="dim"></i>Token omitted</span></figcaption>
    </figure>
    <div className="map-detail" aria-live="polite"><strong id="map-sum"></strong><span id="map-result"></span><a className="link" id="map-source" target="_blank" rel="noopener">Deposit receipt <img alt="" src="/art/external-link.svg" /></a></div>
  </section>
  <section className="trace" id="release"><div className="wrap">
    <div className="eyebrow">Ethereum mainnet <span>/</span> 09 Nov 2026</div>
    <div className="intro-row"><h2>Follow the release.</h2><a className="link" href="https://etherscan.io/tx/0xe9b8401455961e9587357b8f3c5f0fa9b547a1d0956e755e9bc4805f3044e55c#eventlog" target="_blank" rel="noopener">View release receipt <img alt="" src="/art/external-link.svg" /></a></div>
    <div className="casebook"><div className="case-nav" role="tablist" aria-label="Release evidence" aria-orientation="vertical">
      <button role="tab" aria-selected="true" aria-controls="panel-inventory" id="tab-inventory">Fee inventory</button>
      <button role="tab" aria-selected="false" aria-controls="panel-basket" id="tab-basket" tabIndex={-1}>Release basket</button>
      <button role="tab" aria-selected="false" aria-controls="panel-recipient" id="tab-recipient" tabIndex={-1}>Payout receipt</button>
    </div>
    <div className="case-panels">
      <button className="rex-scene rex-release" type="button" data-rex="release" disabled aria-label="Replay the Token Jar release illustration"><canvas aria-hidden="true"></canvas><span className="rex-caption" aria-hidden="true">USDT deposit</span><span className="rex-replay" aria-hidden="true"><span>↻</span> Replay</span></button>
      <div className="case-panel inventory" role="tabpanel" tabIndex={0} id="panel-inventory" aria-labelledby="tab-inventory">
        <h3>Inside the jar</h3><p>Select an asset from the 50 sampled deposits to see whether the searcher claimed that token.</p>
        <div className="tokens" id="tokens"></div><details id="more"><summary>Show other tokens</summary><div className="tokens" id="others"></div></details>
        <div className="token-detail" aria-live="polite"><strong id="token-title"></strong><span id="token-info"></span><a className="link" id="token-link" target="_blank" rel="noopener">Token contract <img alt="" src="/art/external-link.svg" /></a></div>
      </div>
      <div className="case-panel" role="tabpanel" tabIndex={0} id="panel-basket" aria-labelledby="tab-basket" hidden>
        <h3>The searcher chose the basket</h3><p>Log 340 lists the token contracts released in this transaction. Of the 23 assets in our deposit sample, 14 appear on that list.</p>
        <dl><div><dt>USDT sent to the searcher</dt><dd>2,943.300174 USDT</dd></div><div><dt>USDT transfer</dt><dd>Log 291</dd></div><div><dt>SHIB in the release list</dt><dd>Omitted</dd></div></dl>
      </div>
      <div className="case-panel" role="tabpanel" tabIndex={0} id="panel-recipient" aria-labelledby="tab-recipient" hidden>
        <h3>The app’s wallet received USDG</h3><p>The searcher paid for the basket in one transfer. Match the destination in log 289 to the configured recipient in log 340.</p>
        <dl><div><dt>Received</dt><dd>10,000 USDG</dd></div><div><dt>App’s recipient</dt><dd>0x241B…5d6d</dd></div><div><dt>Searcher</dt><dd>0x94e6…5C7E</dd></div></dl>
      </div>
    </div></div>
  </div></section>
  <section className="payout-band wrap" aria-label="Historical payout"><div><div className="eyebrow">Confirmed payout</div><h2>One payment for the whole basket.</h2></div><div className="print-number"><strong>10,000</strong><span>USDG</span></div></section>
  <section className="mechanism wrap" id="mechanism" aria-labelledby="tjar-heading">
    <div className="tjar-feature">
      <div className="tjar-copy"><div className="protocol-brand"><img src="/art/uniswap-icon-pink.svg" alt="" />Uniswap Labs</div>
        <h2 id="tjar-heading">Meet TJAR.</h2>
        <p>Uniswap Labs opened its Token Jar fee-conversion system to apps on October 29, 2026. A trading app can collect fees in many tokens and receive the proceeds in one token of its choice.</p>
        <p>JarX follows the jar’s release receipt to see which assets left and which wallet actually got paid.</p>
        <div className="protocol-links"><a href="https://blog.uniswap.org/tjar-onchain-fee-conversion-for-any-app" target="_blank" rel="noopener">Read the launch</a><a className="link" href="https://developers.uniswap.org/docs/protocols/tjar/overview" target="_blank" rel="noopener">Developer docs <img src="/art/external-link.svg" alt="" /></a></div>
      </div>
      <figure className="protocol-figure"><a href="/art/uniswap-tjar-diagram.webp" target="_blank" rel="noopener" aria-label="Open the full Uniswap TJAR diagram"><img src="/art/uniswap-tjar-diagram.webp" width="1024" height="576" loading="lazy" alt="Uniswap diagram showing trading fees entering a Token Jar, a searcher receiving tokens, and the operator receiving USDC." /></a><figcaption>How TJAR works · Uniswap Labs</figcaption></figure>
    </div>
    <div className="steps"><article><button className="rex-scene rex-collect" type="button" data-rex="collect" disabled aria-label="Replay the dinosaur collecting a fee token"><canvas aria-hidden="true"></canvas><span className="rex-replay" aria-hidden="true"><span>↻</span> Replay</span></button><h3>Collect mixed fees</h3><p>An app sets its jar as the fee recipient. USDT, WETH and other assets accumulate in their original tokens.</p></article><article><img src="/art/basket.webp" alt="" /><h3>Release a basket</h3><p>A searcher pays the configured price in the app’s chosen token and receives the assets named in that release.</p></article><article><img src="/art/verify.webp" alt="" /><h3>Verify what arrived</h3><p>JarX checks the asset list and the transfer to the app’s wallet. Finance can see which tokens still need follow-up.</p></article></div>
  </section>
<section className="faq wrap" id="questions"><h2>Collector questions</h2>
    <details><summary>Can I try a jar before connecting my wallet?</summary><p>Yes. Explore the Ethereum release above. Each deposit links to a public receipt.</p></details>
    <details><summary>Do I need to deploy an exchange?</summary><p>You can follow an existing jar or route fees from your own app. A demo fee source can stand in for a trading app on testnet.</p></details>
    <details><summary>Who can move the money?</summary><p>A searcher pays for the assets it selects. The collector chooses the treasury. The planned delivery agent needs a separate, limited permission to move released funds.</p></details>
  </section></main>
<footer id="footer" className="site-footer">
  <div className="wrap footer-grid">
    <div className="footer-id"><a className="brand" href="#main" aria-label="JarX home"><img src="/jarx-mark.svg" alt="" />JarX</a>
      <p>Follow your fees from a Uniswap jar to your treasury.</p></div>
    <div className="footer-links"><h2>Explore JarX</h2><a href="#release">Ethereum release trace</a><a href="#mechanism">How TJAR works</a><a href="/start">Get started</a></div>
    <div className="footer-links"><h2>Sources</h2><a href="https://blog.uniswap.org/tjar-onchain-fee-conversion-for-any-app" target="_blank" rel="noopener">Uniswap’s TJAR launch</a><a href="https://1shotapi.com/docs/quickstarts/1shot-wallet">1Shot Wallet</a></div>
  </div>
  <div className="footer-art afterglow" id="footer-art">
    <button className="particle-logo" type="button" disabled aria-label="Scatter and reassemble the JarX logo">
      <span className="logo-still" aria-hidden="true"><img src="/jarx-mark.svg" alt="" /><b><span className="letter-j">J</span>ar<span className="letter-x">X</span></b></span><canvas aria-hidden="true"></canvas>
    </button>
  </div>
  <div className="wrap footer-base"><span>JarX · Fee collection</span><span className="scatter-hint">Touch the mark to scatter its pixels</span><a href="#main">Back to top</a></div>
</footer>

    <LandingEffects />
  </>;
}
