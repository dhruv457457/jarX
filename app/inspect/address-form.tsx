export function AddressForm({ workspace = false }: { workspace?: boolean }) {
  return <form action="/inspect">
    {workspace && <input type="hidden" name="from" value="workspace" />}
    <label>Look up<select name="kind"><option value="treasury">Treasury wallet</option><option value="jar">Uniswap fee jar</option></select></label>
    <label>Network<select name="chain"><option value="8453">Base</option><option value="1">Ethereum</option></select></label>
    <label>Public address<input name="jar" placeholder="0x…" pattern="0x[0-9a-fA-F]{40}" required /></label>
    <button type="submit">Inspect address</button>
  </form>;
}
