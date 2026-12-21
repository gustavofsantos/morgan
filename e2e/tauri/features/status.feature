# language: pt
Funcionalidade: Status do taskboard
  Os status ficam nas cinco categorias do Linear: Backlog, Unstarted, Started,
  Completed e Canceled. Eu crio, renomeio e excluo status dentro delas.

  Contexto:
    Dado o taskboard "Fluxo de devoluções e trocas" com as tarefas:
      | status      | tarefa             |
      | In Progress | Prazo de reembolso |
    E que eu abri o quadro "Fluxo de devoluções e trocas"

  Cenário: Criar um status
    Quando eu abro os status do quadro
    E eu clico em "Add a status to Started"
    E eu renomeio o status "New status" para "In Review"
    E eu tiro o print "status"
    E eu clico em "Close"
    Então a tela mostra a coluna "In Review"
    E o Morgan guarda os status "Backlog, Todo, In Progress, In Review, Done, Canceled"

  Cenário: Renomear Backlog
    Quando eu abro os status do quadro
    E eu renomeio o status "Backlog" para "Ideas"
    E eu clico em "Close"
    Então a tela mostra a coluna "Ideas"
    E o Morgan guarda os status "Ideas, Todo, In Progress, Done, Canceled"

  Cenário: Excluir um status com tarefas e desfazer
    Quando eu abro os status do quadro
    E eu clico em "Add a status to Started"
    E eu renomeio o status "New status" para "Doing"
    E eu clico em "Delete In Progress"
    Então aparece o aviso "Status deleted"
    E o Morgan guarda os status "Backlog, Todo, Doing, Done, Canceled"
    E o Morgan guarda a tarefa "Prazo de reembolso" no status "Doing"
    Quando eu desfaço pelo aviso
    Então o Morgan guarda os status "Backlog, Todo, In Progress, Doing, Done, Canceled"
