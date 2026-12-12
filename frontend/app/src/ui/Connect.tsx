interface Props { onCopy: (text: string) => void; onClose: () => void }

/** One MCP client and what to paste into it. */
const CLIENTS: { name: string; where: string; code: string }[] = [
  { name: 'Claude Code', where: 'No terminal:', code: 'claude mcp add morgan -- morgan mcp' },
  {
    name: 'Cursor',
    where: 'Em ~/.cursor/mcp.json:',
    code: JSON.stringify({ mcpServers: { morgan: { command: 'morgan', args: ['mcp'] } } }, null, 2),
  },
  { name: 'Outros clientes MCP', where: 'Um servidor local (stdio) com o comando:', code: 'morgan mcp' },
]

/** "Conectar um agente": the command for each MCP client, ready to copy. */
export function Connect({ onCopy, onClose }: Props) {
  return (
    <>
      <button type="button" className="scrim" aria-label="Fechar" onClick={onClose} />
      <div role="dialog" aria-label="Conectar um agente" className="float connect"
        onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
        <h2>Conectar um agente</h2>
        <p>Qualquer agente que fala MCP usa o Morgan. Para escrever num quadro, ele pede um token desse quadro, e você vê o que ele muda enquanto trabalha.</p>
        {CLIENTS.map((client, index) => (
          <div key={client.name} className="connect-item">
            <b>{client.name}</b>
            <p>{client.where}</p>
            <div className="connect-code">
              <pre>{client.code}</pre>
              <button type="button" autoFocus={index === 0} aria-label={`Copiar o comando do ${client.name}`} onClick={() => onCopy(client.code)}>Copiar</button>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}
