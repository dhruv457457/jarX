import { Workspace } from "./workspace";
import { isAddress } from "viem";

export default async function WorkspacePage({ searchParams }: { searchParams: Promise<{ setup?: string; basket?: string }> }) {
  const { setup,basket } = await searchParams;
  return <Workspace choice={setup === "connect" || setup === "create" ? setup : undefined}
    seller={typeof basket === "string" && isAddress(basket) ? basket : undefined} />;
}
