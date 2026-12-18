# language: pt
Funcionalidade: Colunas do Kanban
  Eu crio, renomeio, recolho e excluo colunas. Maybe e Done sempre existem.

  Contexto:
    Dado o taskboard "Fluxo de devoluções e trocas" com os cartões:
      | coluna | cartão                 |
      | Doing  | Prazo de reembolso     |
    E que eu abri o quadro "Fluxo de devoluções e trocas"

  Cenário: Criar uma coluna
    Quando eu clico em "Add column"
    E eu escrevo "Review"
    E eu aperto "Enter"
    Então a tela mostra a coluna "Review"
    E o Morgan guarda as colunas "Maybe, Doing, Done, Review"

  Cenário: Renomear Maybe
    Quando eu clico duas vezes no nome da coluna "Maybe"
    E eu aperto "⌘A"
    E eu escrevo "Ideas"
    E eu aperto "Enter"
    Então a coluna "Maybe" se chama "Ideas"

  Cenário: Recolher uma coluna e abrir de novo
    Quando eu abro o menu da coluna "Doing"
    E escolho "Collapse"
    Então a coluna "Doing" está recolhida
    E eu tiro o print "coluna recolhida"
    Quando eu clico em "Expand Doing"
    Então a coluna "Doing" mostra "Prazo de reembolso"

  Cenário: Done não pode ser excluída
    Quando eu abro o menu da coluna "Done"
    Então a opção "Delete column" está desligada
    E o menu explica "Done is required on every board. You can rename it, recolor it or move it, but not delete it."

  Cenário: Excluir uma coluna com cartões e desfazer
    Quando eu abro o menu da coluna "Doing"
    E escolho "Delete column"
    Então a janela "Delete the Doing column" está aberta
    E eu tiro o print "excluir coluna"
    Quando eu clico em "Delete column"
    Então aparece o aviso "Column deleted"
    E a coluna "Maybe" mostra "Prazo de reembolso"
    E o Morgan guarda as colunas "Maybe, Done"
    Quando eu desfaço pelo aviso
    Então o Morgan guarda as colunas "Maybe, Doing, Done"
    E a coluna "Doing" mostra "Prazo de reembolso"
