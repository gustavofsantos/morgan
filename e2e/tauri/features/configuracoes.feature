# language: pt
Funcionalidade: Configurações e conectar um agente
  Configurações mostra onde ficam os quadros, exporta e lista os agentes que escreveram.
  "Conectar um agente" dá o comando para cada cliente MCP.

  Cenário: Ver os dados e os agentes conectados
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu aperto "⌘,"
    Então a janela "Configurações" mostra "Agentes conectados"
    E a janela "Configurações" mostra "cenários"
    E eu tiro o print "configurações"

  Cenário: Exportar os quadros
    Dado o whiteboard "Lançamento da liquidação de verão"
    Quando eu clico em "Configurações"
    E eu clico em "Exportar"
    Então aparece o aviso que começa com "Quadros exportados para"
    E eu apago o arquivo exportado

  Cenário: Copiar o comando para conectar um agente
    Quando eu clico em "Conectar um agente"
    Então a janela "Conectar um agente" está aberta
    E eu tiro o print "conectar um agente"
    Quando eu clico em "Copiar o comando do Claude Code"
    Então a área de transferência tem "morgan mcp"
