# language: pt
Funcionalidade: Criar uma tarefa de uma nota
  Da barra de cor, eu faço uma tarefa de uma nota do whiteboard. A nota fica onde está.

  Cenário: Criar uma tarefa num taskboard que existe
    Dado o taskboard "Fluxo de devoluções e trocas"
    E o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu seleciono a nota "Política de devoluções"
    E eu clico em "Create task"
    E eu tiro o print "criar tarefa"
    E escolho "Fluxo de devoluções e trocas"
    Então aparece o aviso "FLU-1 created in Fluxo de devoluções e trocas"
    E a coluna "Backlog" mostra "Política de devoluções"
