import { Workspace } from "./workspace";
import { isAddress } from "viem";

export default async function WorkspacePage({ searchParams }: {
  searchParams: Promise<{ setup?: string; basket?: string; kind?: string }>;
}) {
  const { setup, basket, kind } = await searchParams;
  return <Workspace choice={setup === "connect" || setup === "create" ? setup : undefined}
    setupKind={setup === "connect" && kind === "jar" ? "jar" : undefined}
    seller={typeof basket === "string" && isAddress(basket) ? basket : undefined} />;
}
