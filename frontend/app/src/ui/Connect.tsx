interface Props { onCopy: (text: string) => void; onClose: () => void }

/** One MCP client and what to paste into it. */
const CLIENTS: { name: string; where: string; code: string }[] = [
  { name: 'Claude Code', where: 'In the terminal:', code: 'claude mcp add morgan -- morgan mcp' },
  {
    name: 'Cursor',
    where: 'In ~/.cursor/mcp.json:',
    code: JSON.stringify({ mcpServers: { morgan: { command: 'morgan', args: ['mcp'] } } }, null, 2),
  },
  { name: 'Other MCP clients', where: 'A local (stdio) server with the command:', code: 'morgan mcp' },
]

/** "Connect an agent": the command for each MCP client, ready to copy. */
export function Connect({ onCopy, onClose }: Props) {
  return (
    <>
      <button type="button" className="scrim" aria-label="Close" onClick={onClose} />
      <div role="dialog" aria-label="Connect an agent" className="float connect"
        onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
        <h2>Connect an agent</h2>
        <p>Any agent that speaks MCP can use Morgan. To write on a board it asks for that board’s token, and you see what it changes as it works.</p>
        {CLIENTS.map((client, index) => (
          <div key={client.name} className="connect-item">
            <b>{client.name}</b>
            <p>{client.where}</p>
            <div className="connect-code">
              <pre>{client.code}</pre>
              <button type="button" autoFocus={index === 0} aria-label={`Copy the ${client.name} command`} onClick={() => onCopy(client.code)}>Copy</button>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
