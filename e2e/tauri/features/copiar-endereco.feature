# language: pt
Funcionalidade: Copiar o endereço de uma nota ou tarefa
  Para passar uma nota ou uma tarefa a um agente, eu copio o endereço morgan:// dela.

  Cenário: Copiar o endereço de uma tarefa do taskboard
    Dado o taskboard "Fluxo de devoluções e trocas" com as tarefas:
      | status  | tarefa                 |
      | Backlog | Política de devoluções |
    E que eu abri o quadro "Fluxo de devoluções e trocas"
    Quando eu abro a tarefa "Política de devoluções"
    E eu clico em "Copy task address"
    Então a área de transferência tem o endereço de "Política de devoluções"

  Cenário: Copiar o endereço de uma nota do whiteboard
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu clico com o botão direito em "Política de devoluções"
    E escolho "Copy address"
    Então a área de transferência tem o endereço de "Política de devoluções"
