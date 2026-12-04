import { Workspace } from "./workspace";

export default async function WorkspacePage({ searchParams }: { searchParams: Promise<{ setup?: string }> }) {
  const { setup } = await searchParams;
  return <Workspace choice={setup === "connect" || setup === "create" ? setup : undefined} />;
}
