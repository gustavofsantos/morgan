# language: pt
Funcionalidade: Quadros no Início
  Eu crio um whiteboard ou um taskboard, dou um nome, e removo um quadro com Desfazer.

  Cenário: Criar um whiteboard e dar um nome
    Quando eu clico em "New board"
    Então a janela "New board" está aberta
    E eu tiro o print "novo quadro"
    Quando eu clico em "Whiteboard"
    Então o quadro novo pede um nome
    Quando eu escrevo "Lançamento da liquidação de verão"
    E eu aperto "Enter"
    Então o título do quadro é "Lançamento da liquidação de verão"
    E o Morgan guarda o whiteboard "Lançamento da liquidação de verão"
    E a tela mostra "Double-click to add a note · N"

  Cenário: Criar um taskboard
    Quando eu clico em "New board"
    E eu clico em "Kanban"
    Então o quadro novo pede um nome
    Quando eu escrevo "Fluxo de devoluções e trocas"
    E eu aperto "Enter"
    Então o título do quadro é "Fluxo de devoluções e trocas"
    E o Morgan guarda o taskboard "Fluxo de devoluções e trocas"
    E a tela mostra "Backlog"
    E a tela mostra "In Progress"
    E a tela mostra "Done"

  Cenário: Remover um quadro e desfazer
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E o taskboard "Fluxo de devoluções e trocas" com as tarefas:
      | status  | tarefa            |
      | Backlog | Etiqueta de troca |
    Quando eu clico em "Home"
    Então o Início mostra o quadro "Lançamento da liquidação de verão"
    E o Início mostra o quadro "Fluxo de devoluções e trocas"
    E eu tiro o print "início"
    Quando eu passo o mouse em "Lançamento da liquidação de verão"
    E eu clico em "Remove Lançamento da liquidação de verão"
    Então aparece o aviso "Board removed"
    E o Início não mostra o quadro "Lançamento da liquidação de verão"
    Quando eu desfaço pelo aviso
    Então o Início mostra o quadro "Lançamento da liquidação de verão"
