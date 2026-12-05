"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { OWSProxyCore } from "@1shotapi/ows-provider/evm";
import { getAddress, isAddress, toHex, type Address, type Hex } from "viem";
import { arcTestnet, baseSepolia, sepolia } from "viem/chains";

const preference = "jarx.connectOnReturn";
const walletUrl = "https://wallet.1shotapi.com/";
type Status = "idle" | "restoring" | "connecting" | "signing" | "ready";
type WalletStage = "browser check" | "loading 1Shot" | "eth_requestAccounts" | "wallet network" | "personal_sign" | "JarX challenge" | "JarX verification";
type WalletEvent = { name: string; id?: string; errorName?: string; certificateError?: boolean; missingPrf?: boolean };
type TreasuryChain = 84532 | 11155111 | 5042002;
const treasuryNetworks = {
  84532:baseSepolia,11155111:{...sepolia,name:"Ethereum Sepolia"},5042002:arcTestnet,
} as const;
type WalletState = {
  status: Status;
  address: Address | null;
  message: string;
  errorInDialog: boolean;
  connect: (trigger: HTMLButtonElement) => void;
  disconnect: () => void;
  showWallet: () => void;
  openTreasuryNetwork: (owner: Address, chain: TreasuryChain) => Promise<void>;
  sendTreasuryTransaction: (owner: Address, to: Address, data: Hex, value?: bigint, chain?: TreasuryChain) => Promise<Hex>;
};
const Wallet = createContext<WalletState | null>(null);

export function useWallet() {
  const state = useContext(Wallet);
  if (!state) throw new Error("WalletProvider is required");
  return state;
}

function firstAddress(accounts: unknown): Address | null {
  const first = Array.isArray(accounts) ? accounts[0] : null;
  return typeof first === "string" && isAddress(first) ? getAddress(first) : null;
}

function rpcCode(error: unknown) {
  return error && typeof error === "object" && "code" in error ? Number(error.code) : undefined;
}

async function selectNetwork(wallet: OWSProxyCore, chain: TreasuryChain = 84532) {
  const { EVMChainId } = await import("@1shotapi/ows-types");
  const chainId = EVMChainId(toHex(chain));
  const network = treasuryNetworks[chain];
  const matches = async () => BigInt(await wallet.ethereum.request({method:"eth_chainId"})) === BigInt(chain);
  const switchChain = () => wallet.ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId}]});
  try {
    if (await matches()) return chainId;
    try { await switchChain(); }
    catch (error) {
      if (rpcCode(error) !== 4902) throw error;
      await wallet.ethereum.request({method:"wallet_addEthereumChain",params:[{
        chainId,chainName:network.name,nativeCurrency:network.nativeCurrency,
        rpcUrls:network.rpcUrls.default.http,blockExplorerUrls:[network.blockExplorers.default.url],
      }]});
      if (!await matches()) await switchChain();
    }
    if (!await matches()) throw new Error("Wallet chain mismatch.");
    return chainId;
  } catch (error) {
    const code = rpcCode(error);
    const message = code === 4001 ? `Network switch to ${network.name} was cancelled.`
      : `1Shot couldn’t select ${network.name}. Check the wallet’s network list and try again.`;
    throw Object.assign(new Error(message,{cause:error}),{code});
  }
}

function walletError(error: unknown, stage: WalletStage, event?: WalletEvent) {
  if (stage === "wallet network") return "1Shot couldn’t select Base Sepolia for the sign-in message. Retry to check the network again.";
  if (stage === "JarX challenge" || stage === "JarX verification") {
    if (stage === "JarX verification" && error instanceof Error && sessionFailureReason(error)) return error.message;
    return "JarX couldn’t complete your wallet sign-in. Try again to request a fresh message.";
  }
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (code === 4001) {
    return stage === "personal_sign" ? "The sign-in message was cancelled. Try again when you’re ready."
      : "The wallet connection was cancelled. Try again when you’re ready.";
  }
  const detail = error instanceof Error ? error.message : "";
  if (hasCertificateError(detail) || event?.certificateError) {
    return "The browser blocked the passkey because of a certificate error. Open JarX over trusted HTTPS in a regular browser tab.";
  }
  if (/\bPRF\b/i.test(detail) || event?.missingPrf) return "1Shot reported that this passkey could not unlock the signing key (PRF). Use the passkey provider where you saved this wallet.";
  if (stage === "personal_sign") return "Your wallet is connected. JarX is still waiting for your sign-in signature. Keep your phone near your computer with Bluetooth on for both, then retry with the same passkey.";
  if (/not.?allowed|timed out|could not create|failed to create|security|web.?authn/i.test(detail)) {
    return "The browser couldn’t complete the passkey prompt. Try opening JarX in Chrome or Edge and continue there.";
  }
  if (stage === "eth_requestAccounts" && code === -32603) {
    return "1Shot couldn’t return your wallet address. Try again, or copy the technical details for support.";
  }
  if (stage === "loading 1Shot") return "1Shot couldn’t load. Check your connection and try again.";
  return "1Shot couldn’t connect your account. If you’re creating a passkey, enter a name and review 1Shot’s terms to continue.";
}

function browserErrorName(text: string) {
  return /\b(?:NotAllowedError|SecurityError|NotSupportedError|AbortError|TimeoutError)\b/.exec(text)?.[0];
}

function hasCertificateError(text: string) {
  return /TLS certificate errors/i.test(text);
}

function sessionFailureReason(error: unknown) {
  const reason = error && typeof error === "object" && "reason" in error ? error.reason : undefined;
  return reason === "challenge_unavailable" || reason === "signature_unverified" ? reason : undefined;
}

function walletDiagnostic(stage: WalletStage, error?: unknown, result?: string, event?: WalletEvent) {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
  const name = (error instanceof Error ? browserErrorName(`${error.name} ${error.message}`) : undefined) ?? event?.errorName;
  const certificateError = event?.certificateError || (error instanceof Error && hasCertificateError(error.message));
  const reason = result ?? sessionFailureReason(error);
  return [
    `Time (UTC): ${new Date().toISOString()}`,
    `Step: ${stage}`,
    typeof code === "number" && Number.isSafeInteger(code) ? `Wallet RPC code: ${code}` : "",
    typeof status === "number" ? `JarX HTTP status: ${status}` : "",
    name ? `Browser error name: ${name}` : "",
    certificateError ? "Browser diagnostic: TLS certificate error" : "",
    event?.missingPrf ? "Wallet diagnostic: passkey PRF unavailable" : "",
    event ? `1Shot event: ${event.name}` : "",
    event?.id ? `1Shot event ID: ${event.id}` : "",
    reason ? `Result: ${reason}` : "",
  ].filter(Boolean).join("\n");
}

async function session(action: "challenge" | "verify" | "disconnect", details = {}) {
  const response = await fetch("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...details }),
    signal: AbortSignal.timeout(12_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || "JarX could not complete the sign-in request."), {
    status: response.status, reason: payload.reason,
  });
  return payload;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const proxy = useRef<OWSProxyCore | null>(null);
  const activeAccount = useRef<Address | null>(null);
  const retrySignature = useRef<(() => Promise<void>) | null>(null);
  const transactionPending = useRef(false);
  const generation = useRef(0);
  const mutation = useRef<Promise<unknown>>(Promise.resolve());
  const trigger = useRef("");
  const [status, setStatus] = useState<Status>("restoring");
  const [address, setAddress] = useState<Address | null>(null);
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState<{ interactive: boolean } | null>(null);
  const [walletLoaded, setWalletLoaded] = useState(false);
  const [diagnostic, setDiagnostic] = useState("");
  const [showPasskeyHelp, setShowPasskeyHelp] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");

  function post(action: Parameters<typeof session>[0], details?: object) {
    const next = mutation.current.catch(() => undefined).then(() => session(action, details));
    mutation.current = next;
    return next;
  }

  function reset(feedback = "", revoke = true, report = "") {
    generation.current += 1;
    retrySignature.current = null;
    activeAccount.current = null;
    if (!report) dialog.current?.close();
    setAttempt(null);
    setWalletLoaded(false);
    setAddress(null);
    setStatus("idle");
    setMessage(feedback);
    setDiagnostic(report);
    setShowPasskeyHelp(false);
    setCopyMessage("");
    localStorage.removeItem(preference);
    if (!report) restoreFocus();
    if (revoke) {
      void post("disconnect").catch(() => {
        if (!report) setMessage("JarX could not end the server session. Reconnect to try again.");
      });
    }
  }

  function startConnection(button?: HTMLButtonElement) {
    if (button) trigger.current = button.id;
    dialog.current?.showModal();
    setMessage("");
    setDiagnostic("");
    setCopyMessage("");
    setWalletLoaded(false);
    if (location.protocol !== "https:" || !window.isSecureContext || !window.PublicKeyCredential) {
      reset("Open JarX over trusted HTTPS in a regular browser tab to use your 1Shot passkey.", false,
        walletDiagnostic("browser check", undefined, window.isSecureContext ? "Passkey API unavailable" : "Insecure browser context"));
      return;
    }
    setStatus("connecting");
    setAttempt({ interactive: true });
  }

  function restoreFocus() {
    const id = trigger.current;
    requestAnimationFrame(() => {
      const control = document.getElementById(id) ?? document.querySelector<HTMLElement>("[data-wallet-action]");
      control?.focus();
    });
  }

  useEffect(() => {
    if (localStorage.getItem(preference) === "yes") setAttempt({ interactive: false });
    else setStatus("idle");
    function onStorage(event: StorageEvent) {
      if (event.key === preference && !event.newValue) reset("", false);
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (!attempt || !host.current) return;
    const { interactive } = attempt;
    const mount = document.createElement("div");
    host.current.appendChild(mount);
    const id = ++generation.current;
    let wallet: OWSProxyCore | undefined;
    const current = () => id === generation.current;
    let timeout: number | undefined;
    let restored = false;
    let stage: WalletStage = "loading 1Shot";
    let walletEvent: WalletEvent | undefined;

    function changeAccounts(accounts: unknown) {
      if (current() && firstAddress(accounts) !== activeAccount.current) {
        reset("Wallet account changed. Connect the new account to open its workspace.");
      }
    }

    async function open() {
      try {
        if (!interactive) {
          const response = await fetch("/api/session", { cache: "no-store", signal: AbortSignal.timeout(8_000) });
          const saved = response.ok ? (await response.json()).address : null;
          if (!current()) return;
          if (typeof saved !== "string" || !isAddress(saved)) { reset("", false); return; }
          activeAccount.current = getAddress(saved);
          setAddress(activeAccount.current);
          setStatus("ready");
          restored = true;
        }

        const { OWSProxyCore, EWalletPresentationMode } = await import("@1shotapi/ows-provider/evm");
        if (!current()) return;
        wallet = await OWSProxyCore.create(mount, walletUrl, { presentationMode: EWalletPresentationMode.Inline });
        if (!current()) { wallet.destroy(); wallet = undefined; return; }
        proxy.current = wallet;
        mount.querySelector("iframe")?.setAttribute("title", "1Shot Wallet");
        setWalletLoaded(true);
        if (interactive) wallet.analytics.on((event) => {
          if (!current()) return;
          const accountEvent = stage === "eth_requestAccounts" && /^(AccountCreateFailed|AccountCreateCancelled)$/.test(event.name);
          const signingEvent = stage === "personal_sign" && /^(PersonalSignFailed|PersonalSignCancelled)$/.test(event.name);
          if (!accountEvent && !signingEvent) return;
          walletEvent = {
            name: event.name,
            id: /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(String(event.eventId)) ? String(event.eventId) : undefined,
            errorName: typeof event.errorCode === "string" ? browserErrorName(event.errorCode) : undefined,
            certificateError: typeof event.errorCode === "string" && hasCertificateError(event.errorCode),
            missingPrf: typeof event.errorCode === "string" && /\bPRF\b/i.test(event.errorCode),
          };
        });
        void wallet.rpc("configure", {
          copy: {
            productName: "JarX",
            connect: { body: "JarX requests your public wallet address. Continue to unlock 1Shot or create a passkey." },
            passkeyName: { body: "Name your passkey, then review and accept 1Shot’s terms to continue." },
          },
          features: { hideCloseBox: true },
          theme: { primary: "#ffd164", primaryForeground: "#181710" },
        }).catch(() => undefined);
        if (interactive) {
          window.clearTimeout(timeout);
          stage = "eth_requestAccounts";
        } else {
          wallet.ethereum.on("accountsChanged", changeAccounts);
        }
        const accounts = await wallet.ethereum.request({ method: interactive ? "eth_requestAccounts" : "eth_accounts" });
        if (!current()) return;
        const account = firstAddress(accounts);
        if (!interactive) {
          if (account && account !== activeAccount.current) changeAccounts(accounts);
          return;
        }

        if (!account) {
          reset("1Shot didn’t return a wallet address. Unlock your wallet and try again.", true,
            walletDiagnostic(stage, undefined, "No valid account returned"));
          return;
        }
        walletEvent = undefined;
        activeAccount.current = account;
        wallet.ethereum.on("accountsChanged", changeAccounts);

        const signer = wallet;
        const verifySignIn = async () => {
          retrySignature.current = null;
          walletEvent = undefined;
          setDiagnostic("");
          setCopyMessage("");
          setMessage("");
          setStatus("signing");
          try {
            stage = "wallet network";
            await selectNetwork(signer);
            if (!current()) return;
            stage = "JarX challenge";
            const challenge = await post("challenge", { address: account });
            if (!current()) return;
            stage = "personal_sign";
            // The 1Shot wallet signs a string as text, including any leading 0x.
            const signature = await signer.ethereum.request({
              method: "personal_sign", params: [challenge.message, accounts[0]],
            });
            if (!current()) return;
            walletEvent = undefined;
            stage = "JarX verification";
            const signed = await post("verify", { signature });
            if (!current()) return;
            if (signed.address !== account) throw new Error("This signature belongs to a different account.");

            window.clearTimeout(timeout);
            dialog.current?.close();
            localStorage.setItem(preference, "yes");
            setAddress(account);
            setStatus("ready");
            restoreFocus();
          } catch (error) {
            if (!current()) return;
            setStatus("idle");
            retrySignature.current = verifySignIn;
            setMessage(walletError(error, stage, walletEvent));
            setDiagnostic(walletDiagnostic(stage, error, undefined, walletEvent));
            setShowPasskeyHelp(stage === "personal_sign");
          }
        };
        await verifySignIn();
      } catch (error) {
        if (current() && !restored) reset(interactive ? walletError(error, stage, walletEvent) : "", true,
          interactive ? walletDiagnostic(stage, error, undefined, walletEvent) : "");
      }
    }

    // Bound initial iframe loading. Signing stays cancellable and is paced by the user.
    if (interactive) timeout = window.setTimeout(() => {
      if (current()) reset("1Shot took too long to open. Try connecting again.", true,
        walletDiagnostic(stage, undefined, "Wallet iframe timed out"));
    }, 20_000);
    void open();
    return () => {
      generation.current += 1;
      window.clearTimeout(timeout);
      wallet?.ethereum.removeListener("accountsChanged", changeAccounts);
      wallet?.destroy();
      if (proxy.current === wallet) proxy.current = null;
      mount.remove();
    };
  }, [attempt]);

  useEffect(() => {
    if (status !== "ready") return;
    async function recheck() {
      const id = generation.current;
      try {
        const response = await fetch("/api/session", { cache: "no-store" });
        if (id !== generation.current) return;
        if (!response.ok || (await response.json()).address !== activeAccount.current) {
          if (id === generation.current) reset("Your JarX session ended. Connect again to continue.", false);
        }
      } catch {
        if (id === generation.current) reset("JarX could not check your session. Connect again to continue.", false);
      }
    }
    function onVisibility() { if (document.visibilityState === "visible") void recheck(); }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", recheck);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", recheck);
    };
  }, [status]);

  return <Wallet.Provider value={{
    status, address, message, errorInDialog: Boolean(diagnostic),
    connect: startConnection,
    disconnect: () => reset(),
    async openTreasuryNetwork(expectedOwner,chain) {
      const wallet = proxy.current;
      if (!wallet || activeAccount.current !== expectedOwner || status !== "ready") {
        throw new Error("Reconnect your 1Shot wallet to open this network.");
      }
      if (transactionPending.current) throw new Error("A wallet request is already open.");
      const id = generation.current;
      transactionPending.current = true;
      try {
        dialog.current?.showModal();
        await selectNetwork(wallet,chain);
      } catch (error) {
        if (id === generation.current) dialog.current?.close();
        throw error;
      } finally {
        transactionPending.current = false;
      }
    },
    async sendTreasuryTransaction(expectedOwner, to, data, value = 0n, chain = 84532) {
      const wallet = proxy.current;
      const owner = activeAccount.current;
      if (!wallet || owner !== expectedOwner || status !== "ready") {
        throw new Error("Reconnect the treasury’s wallet to authorize the transaction.");
      }
      if (transactionPending.current) throw new Error("A wallet request is already open.");
      const id = generation.current;
      transactionPending.current = true;
      try {
        dialog.current?.showModal();
        const { EVMAccountAddressSchema, HexString } = await import("@1shotapi/ows-types");
        const chainId = await selectNetwork(wallet,chain);
        let accounts = await wallet.ethereum.request({ method: "eth_accounts" });
        if (!accounts.length && id === generation.current) {
          accounts = await wallet.ethereum.request({ method: "eth_requestAccounts" });
        }
        if (generation.current !== id || firstAddress(accounts) !== owner) {
          throw new Error("Select your connected account on the requested network before signing.");
        }
        if (BigInt(await wallet.ethereum.request({method:"eth_chainId"})) !== BigInt(chain)) {
          throw new Error("The wallet network changed. Review the transaction again.");
        }
        const hash = await wallet.ethereum.request({ method: "eth_sendTransaction", params: [{
          from: accounts[0], to: EVMAccountAddressSchema.parse(to), data: HexString(data), chainId,
          ...(value > 0n ? { value: HexString(toHex(value)) } : {}),
        }] });
        if (typeof hash !== "string" || !/^0x[\da-f]{64}$/i.test(hash)) throw new Error("The wallet returned no transaction hash. Check its activity before retrying.");
        return hash as Hex;
      } finally {
        transactionPending.current = false;
        if (id === generation.current) dialog.current?.close();
      }
    },
    showWallet() {
      if (proxy.current) dialog.current?.showModal();
      else startConnection();
    },
  }}>
    {children}
    <dialog ref={dialog} className="wallet-dialog" aria-labelledby="wallet-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (status === "ready") dialog.current?.close();
        else reset();
      }}>
      <div className="wallet-dialog-heading">
        <h2 id="wallet-dialog-title">1Shot Wallet</h2>
        <button type="button" aria-label="Close wallet" onClick={() => {
          if (status === "ready") dialog.current?.close();
          else reset();
        }}>×</button>
      </div>
      <div className="wallet-dialog-frame" ref={host} hidden={!attempt || Boolean(diagnostic)} />
      {attempt && !walletLoaded && <p className="wallet-dialog-status" role="status">Opening 1Shot…</p>}
      {diagnostic && <div className="wallet-dialog-error">
        <p role="alert">{message}</p>
        <button type="button" onClick={() => retrySignature.current ? void retrySignature.current() : startConnection()}>
          {retrySignature.current ? "Retry signature" : "Try again"}
        </button>
        {showPasskeyHelp && <details><summary>Phone approved but Windows showed an error?</summary>
          <p>Keep both devices online until the Windows prompt closes. If your wallet passkey is already synced to this computer, choose that saved passkey in the browser picker.</p>
          <a href="https://support.microsoft.com/en-us/accounts-billing/security/troubleshoot-signing-in-with-a-passkey" target="_blank" rel="noreferrer">Windows passkey help ↗</a>
        </details>}
        <details>
          <summary>Technical details</summary>
          <pre>{diagnostic}</pre>
          <button type="button" onClick={async () => {
            try {
              await navigator.clipboard.writeText(`JarX / 1Shot Wallet\n${message}\n${diagnostic}`);
              setCopyMessage("Copied.");
            } catch {
              setCopyMessage("Select and copy the details above.");
            }
          }}>Copy details</button>
          <p role="status">{copyMessage}</p>
        </details>
      </div>}
    </dialog>
  </Wallet.Provider>;
}

export function WalletAction({ className }: { className?: string }) {
  const id = useId();
  const { status, connect, disconnect } = useWallet();
  if (status === "ready") return <Link id={id} className={className} href="/workspace" data-wallet-action>Open workspace</Link>;
  const pending = status === "connecting" || status === "signing";
  return <button id={id} type="button" className={className} disabled={status === "restoring"} data-wallet-action
    onClick={(event) => pending ? disconnect() : connect(event.currentTarget)}>
    {status === "restoring" ? "Checking wallet…" : pending ? "Cancel sign-in" : "Connect wallet"}
  </button>;
}

export function WalletFeedback() {
  const { status, message, errorInDialog } = useWallet();
  const instruction = status === "connecting" ? "Open or unlock your 1Shot wallet." :
    status === "signing" ? "Approve the sign-in message in 1Shot to open your workspace." : "";
  return <div role="status" className="wallet-feedback">{errorInDialog ? "" : message || instruction}</div>;
}
