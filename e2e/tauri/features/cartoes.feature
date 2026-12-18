# language: pt
Funcionalidade: Cartões no Kanban
  Eu escrevo cartões, dou uma prioridade, abro um para ler ou excluir.

  Contexto:
    Dado o taskboard "Fluxo de devoluções e trocas" com os cartões:
      | coluna | cartão                 |
      | Maybe  | Política de devoluções |
    E que eu abri o quadro "Fluxo de devoluções e trocas"

  Cenário: Escrever um cartão pelo botão "Card"
    Quando eu clico em "Card"
    E eu escrevo "Etiqueta de troca"
    E eu aperto "Enter"
    Então a coluna "Maybe" mostra "Etiqueta de troca, Política de devoluções"
    E o Morgan guarda a coluna "Maybe" com "Etiqueta de troca, Política de devoluções"

  Cenário: Escrever vários cartões seguidos numa coluna
    Quando eu clico em "Add card to Doing"
    E eu escrevo "Prazo de reembolso"
    E eu aperto "⇧Enter"
    E eu escrevo "Etiqueta de troca"
    E eu aperto "Enter"
    Então a coluna "Doing" mostra "Etiqueta de troca, Prazo de reembolso"
    E o Morgan guarda a coluna "Doing" com "Etiqueta de troca, Prazo de reembolso"

  Cenário: Escrever um cartão importante
    Quando eu clico em "Card"
    E eu escrevo "Estorno no cartão"
    E eu clico em "Important"
    E eu aperto "Enter"
    Então o cartão "Estorno no cartão" mostra "Important"
    E o Morgan guarda o cartão "Estorno no cartão" com a prioridade "important"

  Cenário: Mudar a prioridade de um cartão aberto
    Quando eu abro o cartão "Política de devoluções"
    E eu clico em "Low"
    E eu clico em "Close"
    Então o cartão "Política de devoluções" mostra "Low"
    E o Morgan guarda o cartão "Política de devoluções" com a prioridade "low"

  Cenário: Abrir um cartão, excluir e desfazer
    Quando eu abro o cartão "Política de devoluções"
    Então a janela "Card" mostra "Política de devoluções"
    E eu tiro o print "cartão aberto"
    Quando eu clico em "Delete card"
    Então aparece o aviso "Card deleted"
    E a coluna "Maybe" não mostra "Política de devoluções"
    E o Morgan guarda a coluna "Maybe" vazia
    Quando eu desfaço pelo aviso
    Então a coluna "Maybe" mostra "Política de devoluções"
