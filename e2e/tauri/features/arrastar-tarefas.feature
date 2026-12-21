# language: pt
Funcionalidade: Arrastar tarefas no taskboard
  Para organizar o trabalho, eu arrasto uma tarefa para outro status ou para outro
  lugar do mesmo status, e o Morgan guarda onde ela ficou.

  Contexto:
    Dado o taskboard "Fluxo de devoluções e trocas" com as tarefas:
      | status      | tarefa                 |
      | Backlog     | Política de devoluções |
      | Backlog     | Etiqueta de troca      |
      | In Progress | Prazo de reembolso     |
    E que eu abri o quadro "Fluxo de devoluções e trocas"

  Cenário: Mover uma tarefa para outro status
    Quando eu arrasto a tarefa "Política de devoluções" para a coluna "Done"
    Então a coluna "Done" mostra "Política de devoluções"
    E a coluna "Backlog" mostra "Etiqueta de troca"
    E o Morgan guarda o status "Done" com "Política de devoluções"

  Cenário: Mover uma tarefa para cima de outra em outro status
    Quando eu arrasto a tarefa "Etiqueta de troca" para cima da tarefa "Prazo de reembolso"
    Então a coluna "In Progress" mostra "Etiqueta de troca, Prazo de reembolso"
    E o Morgan guarda o status "In Progress" com "Etiqueta de troca, Prazo de reembolso"

  Cenário: Mudar a ordem dentro do status
    Quando eu arrasto a tarefa "Etiqueta de troca" para cima da tarefa "Política de devoluções"
    Então a coluna "Backlog" mostra "Etiqueta de troca, Política de devoluções"
    E o Morgan guarda o status "Backlog" com "Etiqueta de troca, Política de devoluções"

  Cenário: Soltar a tarefa onde ela estava não muda nada
    Quando eu arrasto a tarefa "Política de devoluções" e solto no mesmo lugar
    Então a coluna "Backlog" mostra "Política de devoluções, Etiqueta de troca"
    E o Morgan guarda o status "Backlog" com "Política de devoluções, Etiqueta de troca"
