import type { Metadata } from "next";
import type { ReactNode } from "react";
import { WalletProvider } from "./wallet";
import "./workspace.css";

export const metadata: Metadata = {
  title: "JarX · Many fee tokens. One payout.",
  description: "Follow a Uniswap Token Jar from fee deposits to the treasury receipt.",
  icons: { icon: "/jarx-mark.svg" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><head>
    <link rel="stylesheet" href="/style.css" />
    <link rel="stylesheet" href="/motion.css" />
    <link rel="stylesheet" href="/rex.css" />
    <link rel="stylesheet" href="/brand.css" />
  </head><body><WalletProvider>{children}</WalletProvider></body></html>;
}
