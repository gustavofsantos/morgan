# language: pt
Funcionalidade: Tarefas no taskboard
  Eu escrevo tarefas, dou uma prioridade, abro uma para ler ou excluir, como no Linear.

  Contexto:
    Dado o taskboard "Fluxo de devoluções e trocas" com as tarefas:
      | status  | tarefa                 |
      | Backlog | Política de devoluções |
    E que eu abri o quadro "Fluxo de devoluções e trocas"

  Cenário: Escrever uma tarefa pelo botão "New task"
    Quando eu clico em "New task"
    E eu escrevo "Etiqueta de troca"
    E eu aperto "Enter"
    Então a coluna "Backlog" mostra "Etiqueta de troca, Política de devoluções"
    E o Morgan guarda o status "Backlog" com "Etiqueta de troca, Política de devoluções"

  Cenário: Escrever várias tarefas seguidas num status
    Quando eu clico em "New task in In Progress"
    E eu escrevo "Prazo de reembolso"
    E eu aperto "⇧Enter"
    E eu escrevo "Etiqueta de troca"
    E eu aperto "Enter"
    Então a coluna "In Progress" mostra "Etiqueta de troca, Prazo de reembolso"
    E o Morgan guarda o status "In Progress" com "Etiqueta de troca, Prazo de reembolso"

  Cenário: Mudar a prioridade e o status pelo teclado
    Quando eu abro a tarefa "Política de devoluções"
    E eu aperto "P"
    E eu aperto "2"
    E eu aperto "S"
    E eu escrevo "todo"
    E eu aperto "Enter"
    E eu tiro o print "tarefa aberta"
    E eu aperto "Esc"
    Então a tarefa "Política de devoluções" tem a prioridade "Urgent"
    E a coluna "Todo" mostra "Política de devoluções"
    E o Morgan guarda a tarefa "Política de devoluções" com a prioridade "urgent"
    E o Morgan guarda a tarefa "Política de devoluções" no status "Todo"

  Cenário: Abrir uma tarefa, excluir e desfazer
    Quando eu abro a tarefa "Política de devoluções"
    Então a página da tarefa mostra "FLU-1"
    E a página da tarefa fica na área do conteúdo, inteira
    Quando eu clico em "Delete task"
    Então aparece o aviso "Task deleted"
    E a coluna "Backlog" não mostra "Política de devoluções"
    E o Morgan guarda o status "Backlog" vazio
    Quando eu desfaço pelo aviso
    Então a coluna "Backlog" mostra "Política de devoluções"

  Cenário: A página da tarefa com o menu recolhido
    Quando eu clico em "Show or hide the menu"
    E eu abro a tarefa "Política de devoluções"
    Então a página da tarefa fica na área do conteúdo, inteira
    E eu tiro o print "tarefa aberta sem o menu"
    Quando eu clico em "Show or hide the menu"
    Então a página da tarefa fica na área do conteúdo, inteira

  Cenário: Comentar numa tarefa, editar e excluir
    Quando eu abro a tarefa "Política de devoluções"
    E eu escrevo o comentário "Ver o prazo de **30 dias**"
    E eu aperto "⌘Enter"
    Então a página da tarefa mostra os comentários "Ver o prazo de 30 dias"
    E o Morgan guarda na tarefa "Política de devoluções" os comentários "Ver o prazo de **30 dias**"
    Quando eu clico em "Edit comment"
    E eu aperto "⌘A"
    E eu escrevo "Prazo confirmado"
    E eu clico em "Save"
    Então a página da tarefa mostra os comentários "Prazo confirmado"
    E a página da tarefa mostra "edited"
    E eu tiro o print "comentários da tarefa"
    Quando eu clico em "Delete comment"
    Então aparece o aviso "Comment deleted"
    E a página da tarefa não mostra comentários
    Quando eu desfaço pelo aviso
    Então o Morgan guarda na tarefa "Política de devoluções" os comentários "Prazo confirmado"

  Cenário: Um agente comenta numa tarefa pelo MCP
    Quando eu abro a tarefa "Política de devoluções"
    E um agente comenta "Achei o texto antigo da política" na tarefa "Política de devoluções"
    Então a página da tarefa mostra os comentários "Achei o texto antigo da política"
    E o comentário de "cenários" mostra "Achei o texto antigo da política"

  Cenário: A lista mostra as mesmas tarefas
    Quando eu aperto "⌘B"
    Então a tela mostra "FLU-1"
    E eu tiro o print "lista"
