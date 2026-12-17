# language: pt
Funcionalidade: Enviar uma nota para um taskboard
  Da barra de cor, eu mando uma nota do whiteboard para a coluna Talvez de um taskboard.

  Cenário: Enviar uma nota para um taskboard que existe
    Dado o taskboard "Fluxo de devoluções e trocas"
    E o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu seleciono a nota "Política de devoluções"
    E eu clico em "Enviar para taskboard"
    E eu tiro o print "enviar para taskboard"
    E escolho "Fluxo de devoluções e trocas"
    Então aparece o aviso "Nota movida para Fluxo de devoluções e trocas"
    E o quadro não mostra a nota "Política de devoluções"
