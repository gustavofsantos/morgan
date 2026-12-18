# language: pt
Funcionalidade: Configurações e conectar um agente
  Configurações mostra onde ficam os quadros, exporta e lista os agentes que escreveram.
  "Connect an agent" dá o comando para cada cliente MCP.

  Cenário: Ver os dados e os agentes conectados
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu aperto "⌘,"
    Então a janela "Settings" mostra "Connected agents"
    E a janela "Settings" mostra "cenários"
    E eu tiro o print "configurações"

  Cenário: Exportar os quadros
    Dado o whiteboard "Lançamento da liquidação de verão"
    Quando eu clico em "Settings"
    E eu clico em "Export"
    Então aparece o aviso que começa com "Boards exported to"
    E eu apago o arquivo exportado

  Cenário: Copiar o comando para conectar um agente
    Quando eu clico em "Connect an agent"
    Então a janela "Connect an agent" está aberta
    E eu tiro o print "conectar um agente"
    Quando eu clico em "Copy the Claude Code command"
    Então a área de transferência tem "morgan mcp"
