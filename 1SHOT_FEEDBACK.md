# JarX feedback for 1Shot Wallet

**Last updated December 5, 2026.** Add a dated entry when a wallet issue is reproduced, verified fixed, or passed to 1Shot.

## Integration

JarX embeds the hosted 1Shot wallet at `https://wallet.1shotapi.com/` using `@1shotapi/ows-provider@0.9.0`, the EVM entry point and Next.js 16.5.0. The issue was reported on Windows at `http://127.0.0.1:3045/`. One screenshot shows Brave. The browser version and the passkey provider used in the failing attempt are unknown. JarX calls `eth_requestAccounts`, then requests `personal_sign` for a server-issued Sign-In with Ethereum message. No transaction is submitted during sign-in. [1Shot Wallet quickstart](https://1shotapi.com/docs/quickstarts/1shot-wallet)

## December 4 · Wallet appeared on the right

**Reproduced and fixed in JarX.** Clicking **Connect wallet** opened a white panel in the lower-right corner over the landing page. The app used the SDK’s default flyout presentation. JarX now mounts the wallet in inline mode inside a centered dialog. The dialog has a close button and a dim backdrop with no blur.

**Verified.** On desktop Chrome, the hosted 1Shot wallet opened in the center, the backdrop had no blur and the close button worked.

## December 4 · Continue was disabled on the passkey-name screen

**Reproduced with the hosted wallet.** On a fresh browser profile, click **Connect wallet → Continue → Create account**. At **Name your passkey**, type a name. **Continue** stays disabled until the user also selects the 1Shot terms checkbox. The screenshot shows a filled name and an unchecked box. The checkbox requirement comes from 1Shot’s passkey-name screen. JarX added a line in that screen explaining what enables the button. [1Shot passkey-name screen source](https://github.com/1Shot-API/embedded-wallet/blob/bfcea77e17af2b787ee003597bb446bf788d3180/src/components/modals/PasskeyNameModal.tsx#L21)

**Feedback for 1Shot.** Consider showing the condition next to the disabled button in the default copy, for example, “Enter a name and accept the terms to continue.” A new user can enter a valid name and still read the disabled button as a connection failure.

## December 4 · Sign-in returned to JarX with a generic error

**Reported. Exact cause open.** A separate screenshot shows the old message “Wallet sign-in didn’t finish. Open 1Shot to try again.” JarX previously used that message for failures while requesting the account, signing the message, and verifying the server session. The report does not identify which step failed or whether a browser passkey prompt appeared. The unchecked terms box explains the disabled button in the other screenshot. The sign-in failure needs its own follow-up.

**What JarX changed.** The retry dialog now identifies the stage that failed. Where the wallet response provides enough detail, it distinguishes a cancelled request, a passkey or browser failure, and signature verification on the JarX server. On a fresh Chrome profile, the hosted flow reached the passkey-name screen. With test accounts, JarX verified the signature, opened the workspace, restored the session on refresh and cleared it on disconnect. Real passkey completion on the original device still needs a check.

**Feedback for 1Shot.** Which stable error codes and analytics fields should host apps use for unsupported PRF, blocked or unavailable passkey prompts, and cancellation during `eth_requestAccounts` or `personal_sign`? Is there a recommended fallback when the host runs in an embedded browser view? [Wallet analytics](https://1shotapi.com/docs/embedded-wallet/analytics) · [Passkey architecture](https://1shotapi.com/docs/embedded-wallet/architecture)

## December 4 · Updated screenshot shows a passkey request failure

**New evidence.** JarX displayed “The browser couldn’t complete the passkey prompt” inside the centered dialog. This message comes from JarX’s classification of the returned error. It can cover several causes, including a browser or authenticator refusal, a timeout, or a wallet error during passkey setup. The screenshot does not show the wallet method, provider code or whether a system passkey prompt appeared. This failure is still open.

**What JarX changed.** The retry dialog now offers **Technical details → Copy details** with the UTC time, exact step, and any available numeric RPC code, standardized browser error name or JarX HTTP status. The report omits raw provider payloads and credentials. The error appears once, in the dialog.

## December 4 · The account request returned `-32603`

**Observed in the screenshot.** At `2026-12-03T21:13:52.307Z` (December 4, 2:43:52 a.m. IST), the hosted wallet returned `-32603` for `eth_requestAccounts`. JarX was still waiting for the wallet address. The failure occurred before JarX requested the sign-in message or verified a signature.

**What the code means.** JSON-RPC defines `-32603` as an internal error. EIP-1193 uses `4001` for explicit user rejection. JarX previously treated provider text containing “cancel” or “reject” as a cancellation even with another code. JarX now reserves cancellation wording for `4001`. The cause inside the wallet or browser remains open. [JSON-RPC error codes](https://www.jsonrpc.org/specification#error_object) · [EIP-1193 provider errors](https://eips.ethereum.org/EIPS/eip-1193#provider-errors)

**Question for 1Shot.** Can you identify where the hosted wallet returns `-32603` during `eth_requestAccounts` when the integration uses `@1shotapi/ows-provider@0.9.0` in inline mode on Windows localhost? If the underlying cause is a passkey or browser error, can the host receive a stable reason code or a correlation ID? The screenshot captures the timestamp and RPC code. Whether a native passkey prompt appeared is still unknown.

**Repeat report.** At `2026-12-03T21:19:38.324Z` (December 4, 2:49:38 a.m. IST), the account request again returned `-32603`. This time JarX displayed its passkey-prompt error. The copied report contained no standardized browser error name. The repeated code pinpoints the failing request. The browser, authenticator, and wallet setup substep still need confirmation.

**Next trace.** If 1Shot emits an account-creation or signing failure event during the attempt, JarX can include its name, UUID and any recognized browser error name in **Copy details**. This capture stays local to the dialog. The full event and raw error text are omitted. Ask the team whether the event ID can be correlated on their side. [1Shot event catalog](https://1shotapi.com/docs/embedded-wallet/analytics#event-catalog-31-names)

## December 4 · Four more failures, two account-creation event IDs

All four reports showed `eth_requestAccounts` returning `-32603`. The reports supply RPC timestamps and, on two attempts, an `AccountCreateFailed` event. None included a standardized browser error name.

| UTC timestamp | 1Shot event | Event ID |
| --- | --- | --- |
| `2026-12-03T21:24:54.254Z` | `AccountCreateFailed` | `6ee19bf7-b946-451e-9fa9-ad356f3df624` |
| `2026-12-03T21:25:09.604Z` | No event in report | — |
| `2026-12-03T21:25:44.043Z` | No event in report | — |
| `2026-12-03T21:26:59.861Z` | `AccountCreateFailed` | `71d1327d-5604-42e5-ba1a-be67bf85690c` |

**What this narrows down.** The two named events place those attempts inside 1Shot’s account-creation flow, before JarX requests a signature. The upstream account-creation handler uses the same event for failures in multiple steps, including creating the credential, registering it with the relayer, and refreshing wallet addresses. The event name alone does not identify the failing step. [1Shot account-creation handler](https://github.com/1Shot-API/embedded-wallet/blob/bfcea77e17af2b787ee003597bb446bf788d3180/src/wallet/useWalletAuth.ts#L319-L374)

**Follow-up for 1Shot.** Check whether either event ID can be correlated with a more specific cause. If these are host-side identifiers only, identify the smallest useful and safe diagnostic field for a repeat attempt. A comparison in the same browser profile using **Signing → Connect** in 1Shot’s official playground can show whether the failure also occurs outside the JarX integration. The browser/version, passkey provider, and whether the OS prompt appeared are still open. [1Shot Playground](https://1shotapi.com/playground)

## December 4 · 1Shot identified the browser security error

Charlie found this error in 1Shot’s stats: `OwsNotAllowedError: WebAuthn is not supported on sites with TLS certificate errors.` He confirmed the local host needs HTTPS for this embedded flow. The failed attempts used JarX over loopback HTTP. Chromium can treat loopback as a secure context and still block WebAuthn in an HTTPS iframe under an HTTP host. The reported text can appear in that setup even when the wallet provider’s TLS certificate is valid. [Chromium’s WebAuthn certificate check](https://chromium.googlesource.com/chromium/src/%2B/8d8e5cccacadef20c25d8d0196204c678841ea4f%5E%21/) · [Embedded iframe development guidance](https://thru.org/docs/wallet/embedded-wallet-integration/#serve-your-app-over-https-in-development)

**JarX fix.** Run `npm run dev:https` and use `https://localhost:3443/` for wallet verification. JarX now surfaces the TLS reason if it appears in the wallet response or its matching analytics event. A valid local certificate addresses the browser error. Completing onboarding still requires a real passkey on the device. [Next.js HTTPS setup](https://nextjs.org/docs/app/api-reference/cli/next#using-https-during-development)

**Docs check.** The public Wallet Quickstart points readers to the integration skill for local HTTPS details after its first connect example. The architecture page explicitly requires HTTPS for production. The linked skill says HTTPS or localhost, and the verifiable credentials guide uses similar wording. The pages checked did not clearly say that the local *app* origin may need trusted HTTPS when it embeds the hosted wallet, or provide a Windows setup example for that case. A prerequisite above the first connect example and a troubleshooting entry for the generic RPC error would address the issue we hit. [Wallet Quickstart](https://1shotapi.com/docs/quickstarts/1shot-wallet) · [Architecture](https://1shotapi.com/docs/embedded-wallet/architecture) · [Local setup notes](https://1shotapi.com/.well-known/skills/1shot-wallet/SKILL.md#local--https-notes) · [Verifiable credentials guide](https://1shotapi.com/docs/embedded-wallet/verifiable-credentials)

**Other first-run clarity.** Charlie confirmed that normal sign-in requires a passkey and that key import is a recovery flow. Describe that before setup, and link to compatible passkey options and recovery. The default passkey-name screen could explain the terms checkbox near **Continue**. The Quickstart already shows the flyout and the customization docs describe inline embeds. A small centered-dialog example would make that option easier to discover. [Wallet architecture](https://1shotapi.com/docs/embedded-wallet/architecture) · [Customization](https://1shotapi.com/docs/embedded-wallet/customization)

## December 4 · 1Shot published both integration updates

The GitHub skill now puts trusted HTTPS before its first wallet example and includes CSS for centering the flyout. The npm registry lists `@1shotapi/ows-provider@0.10.0`, the first version the updated skill lists for the CSS controls. At the time of this check, the skill URL linked from the main documentation still served the older wording. At the time of that check JarX used `0.9.0` with a centered inline dialog. [Updated GitHub skill](https://github.com/1Shot-API/skills/tree/main/1shot-wallet#local-development-needs-https) · [Published package metadata](https://registry.npmjs.org/@1shotapi/ows-provider/0.10.0)

JarX is running at `https://localhost:3443/`. Chrome accepted the local certificate and displayed the hosted 1Shot connect prompt. Account creation or sign-in with Dhruv’s passkey remains to be verified.

## December 4 · Phone approval followed by a Windows signing error

The operator scanned the QR code and completed Face ID. The wallet had returned an EVM address and displayed **Sign-in request** for localhost. Windows then displayed **Something went wrong** during the signature.

Windows WebAuthN Operational recorded a `GetAssertion` for `wallet.1shotapi.com` at 17:00:46 IST (11:30:46 UTC). In that same operation, QR setup completed twice. The hybrid transport reported `0x800704CD` at 17:01:23 and 17:02:10 IST while returning the assertion. Windows recorded cancellation at 17:02:38 after those failures. The error identifies a lost connection during the phone-to-computer exchange. Which device or network component lost it remains unknown. The previous account-creation TLS errors occurred on a different day and at a different step.

JarX now uses provider `0.10.0`, keeps the wallet frame mounted after a signing failure, and offers **Retry signature**. Retry requests a fresh server challenge for the same wallet. Private workspace access still requires a valid signature. HTTP loopback is rejected before opening the embedded signer. A fresh hosted-wallet session reported chain `0x13b2`. The real widget accepted a switch to `0x14a34` (Base Sepolia). JarX now selects and checks that network before requesting its Base Sepolia sign-in message. This is a separate integration fix. The original phone's successful signing attempt remains a manual check.

**Useful feedback for 1Shot.** When Windows reports cancellation after a failed hybrid handoff, the operator sees the same outcome as dismissing the prompt intentionally. If the browser exposes a more specific reason, showing it alongside the event ID would help support. In the meantime, QR setup and subsequent failure can be distinguished from the Windows event timeline. [Microsoft's cross-device passkey troubleshooting](https://support.microsoft.com/en-us/accounts-billing/security/troubleshoot-signing-in-with-a-passkey)

## Passkey succeeds, then JarX returns 401

The attempts at `2026-12-04T13:20:58.391Z` and `2026-12-04T13:21:41.746Z` reached **JarX verification** and returned HTTP 401. Windows recorded successful passkey assertions immediately before both attempts. This is a separate failure from the earlier phone-to-PC handoff error.

JarX wrapped its Sign-In with Ethereum message in a hex string before calling `personal_sign`. The hosted 1Shot signing flow passed that string into EIP-191 as text, including the `0x` prefix. JarX verified against the original plain-text message, so the hashes differed. The original browser test assumed the wallet decoded hex into raw bytes. The revised fixture mirrors 1Shot's actual string input behavior. [Hosted wallet source](https://github.com/1Shot-API/embedded-wallet/blob/main/src/components/modals/EVMSiweModal.tsx) · [1Shot playground](https://1shotapi.com/playground#signing)

JarX now sends the plain-text challenge shown in 1Shot's playground and verifies the same message on its server. A future 401 distinguishes a missing or expired challenge from an unverified signature. The Windows help appears only for an error during wallet signing. Technical details contain the stage and failure reason. Dhruv confirmed that signing in with the live 1Shot wallet opened his treasury workspace after the fix.

**Feedback for 1Shot.** The current wallet skill covers the SIWE domain check and signing events. Its EVM example stops after requesting accounts. The playground shows `personal_sign` with plain text. Please add that example to the skill and explain that the hosted signer treats the supplied string as text, including a `0x` prefix. A complete SIWE example should verify the returned signature against the exact server-issued message on the server. [Published wallet skill](https://1shotapi.com/.well-known/skills/1shot-wallet/SKILL.md) · [1Shot playground](https://1shotapi.com/playground)

## What to capture on the next failed attempt

- Date and time with timezone, browser name and version, and regular tab or embedded browser view.
- Whether the user chose **Create account** or **Log in with passkey**, and the passkey provider if known.
- The last screen reached and whether the operating system showed a passkey prompt.
- The JarX retry message, plus the wallet method, error code or 1Shot analytics event if available. If the failure is at server verification, capture the HTTP status for `/api/session`.

Share public error text and the failing stage. Keep signatures, passkey data, cookies and other credentials out of the report.

## December 5 · Arc Testnet gas estimate uses a hostname that fails DNS

**Observed with `@1shotapi/ows-provider@0.10.0`.** JarX’s Arc card quoted a 0.01 test USDC → EURC swap. The connected account held 40 test USDC. The wallet selected chain `0x4cef52`, but the **Send transaction** sheet showed `Gas estimation failed: getaddrinfo ENOTFOUND rpc.testnet.arc.network` and left **Sign** disabled.

**Reproduced outside the wallet.** `relayer_estimate7710Transaction` on the development relayer returned the same error with an unsigned Arc swap estimate. The current Arc RPC at `https://rpc.testnet.arc.io` returned chain `0x4cef52`, and its own gas estimate for the same swap succeeded. The legacy hostname returned `ENOTFOUND`. [1Shot relayer reference](https://1shotapi.com/docs/api-reference/public-relayer)

**Repeat check at 17:38 IST on December 5.** Using a fresh 0.01 test USDC quote at Arc block `75734739`, the same swap calldata passed `eth_call` and returned **168,619 gas** from `eth_estimateGas` on `rpc.testnet.arc.io`. The 1Shot development relayer returned Arc capabilities, then returned HTTP 200 with `success: false` and `Gas estimation failed: getaddrinfo ENOTFOUND rpc.testnet.arc.network` on two consecutive estimate requests. Both requests used the same swap calldata and the relayer’s USDC fee leg. These checks sent no transaction.

**Expected result.** The relayer estimates Arc Testnet gas using an endpoint that resolves and returns the Arc chain ID. JarX now shows a retry state for this exact upstream error before opening the wallet.
