# language: pt
Funcionalidade: Cartões no taskboard
  Eu escrevo cartões, abro um para ler ou excluir, e renomeio as colunas.

  Contexto:
    Dado o taskboard "Fluxo de devoluções e trocas" com os cartões:
      | coluna | cartão                 |
      | Talvez | Política de devoluções |
    E que eu abri o quadro "Fluxo de devoluções e trocas"

  Cenário: Escrever um cartão pelo "+ Cartão"
    Quando eu clico em "+ Cartão"
    E eu escrevo "Etiqueta de troca"
    E eu aperto "Enter"
    E eu aperto "Esc"
    Então a coluna "Talvez" mostra "Etiqueta de troca, Política de devoluções"
    E o Morgan guarda a coluna "Talvez" com "Etiqueta de troca, Política de devoluções"

  Cenário: Escrever um cartão numa coluna
    Quando eu clico em "Novo cartão em Fazendo"
    E eu escrevo "Prazo de reembolso"
    E eu aperto "Enter"
    E eu aperto "Esc"
    Então a coluna "Fazendo" mostra "Prazo de reembolso"
    E o Morgan guarda a coluna "Fazendo" com "Prazo de reembolso"

  Cenário: Abrir um cartão, excluir e desfazer
    Quando eu abro o cartão "Política de devoluções"
    Então a janela "Cartão" mostra "Política de devoluções"
    E eu tiro o print "cartão aberto"
    Quando eu clico em "Excluir"
    Então aparece o aviso "Cartão removido"
    E a coluna "Talvez" não mostra "Política de devoluções"
    E o Morgan guarda a coluna "Talvez" vazia
    Quando eu desfaço pelo aviso
    Então a coluna "Talvez" mostra "Política de devoluções"

  Cenário: Renomear uma coluna
    Quando eu clico em "Renomear a coluna"
    E eu aperto "⌘A"
    E eu escrevo "Ideias"
    E eu aperto "Enter"
    Então a coluna "Talvez" se chama "Ideias"
