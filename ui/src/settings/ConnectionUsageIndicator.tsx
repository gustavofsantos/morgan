import type { ConnectionUsage } from './connectionMachine'

export function ConnectionUsageIndicator({ usage, onManage }: {
  usage: ConnectionUsage
  onManage: () => void
}) {
  return (
    <p className="connection-usage">
      {usage.label}
      {' · '}
      <a href={usage.url} onClick={(event) => { event.preventDefault(); onManage() }}>Manage usage</a>
    </p>
  )
}
