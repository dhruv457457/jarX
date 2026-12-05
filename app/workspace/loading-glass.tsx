export function LoadingGlass({ label }: { label: string }) {
  return <div className="desk-loading-glass" role="status">
    <span className="desk-loading-shape" aria-hidden="true"><i /><i /><i /></span>
    <span>{label}</span>
  </div>;
}
