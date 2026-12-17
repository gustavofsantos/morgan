# language: pt
Funcionalidade: Adendos
  Um agente registra o que fez, como um link ou um branch, em adendos debaixo da nota ou do cartão.
  Recolhidos, eles aparecem como até três folhas por trás; abertos, mostram cada adendo inteiro.

  Cenário: Um agente adiciona adendos a uma nota
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                         | x   | y   |
      | Fluxo de devoluções e trocas | 200 | 160 |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando um agente adicionou à nota "Fluxo de devoluções e trocas" os adendos:
      | adendo                                 |
      | PR aberto: https://example.com/pull/42 |
    Então aparece o aviso "cenários adicionou 1 adendo em Fluxo de devoluções e trocas"
    E "Fluxo de devoluções e trocas" mostra 1 folha por trás
    E eu tiro o print "adendos recolhidos na nota"

  Cenário: No máximo três folhas, mesmo com mais adendos
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                    | x   | y   |
      | Política de devoluções  | 200 | 160 |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando um agente adicionou à nota "Política de devoluções" os adendos:
      | adendo              |
      | Rascunho revisado   |
      | Jurídico aprovou    |
      | Publicada no site   |
      | Aviso por e-mail    |
    Então "Política de devoluções" mostra 3 folhas por trás
    E as folhas ficam debaixo de "Política de devoluções", cada uma mais estreita
    E eu tiro o print "três folhas na nota"

  Cenário: Abrir, escrever e recolher os adendos
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                         | x   | y   |
      | Fluxo de devoluções e trocas | 200 | 160 |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    E um agente adicionou à nota "Fluxo de devoluções e trocas" os adendos:
      | adendo                 |
      | Branch feat/devolucoes |
    Quando eu abro os adendos de "Fluxo de devoluções e trocas"
    Então os adendos mostram "Branch feat/devolucoes"
    E eu tiro o print "adendos abertos na nota"
    Quando eu adiciono o adendo "Testar troca por tamanho"
    Então os adendos mostram "Testar troca por tamanho"
    E o Morgan guarda os adendos de "Fluxo de devoluções e trocas": "Branch feat/devolucoes, Testar troca por tamanho"
    Quando eu recolho os adendos
    Então "Fluxo de devoluções e trocas" mostra 2 folhas por trás

  Cenário: Apagar um adendo e desfazer
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                         | x   | y   |
      | Fluxo de devoluções e trocas | 200 | 160 |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    E um agente adicionou à nota "Fluxo de devoluções e trocas" os adendos:
      | adendo                 |
      | Branch feat/devolucoes |
      | Planilha de trocas     |
    Quando eu abro os adendos de "Fluxo de devoluções e trocas"
    E eu apago o adendo "Planilha de trocas"
    Então aparece o aviso "Adendo apagado"
    E os adendos não mostram "Planilha de trocas"
    E o Morgan guarda os adendos de "Fluxo de devoluções e trocas": "Branch feat/devolucoes"
    Quando eu desfaço pelo aviso
    Então o Morgan guarda os adendos de "Fluxo de devoluções e trocas": "Branch feat/devolucoes, Planilha de trocas"

  Cenário: Adendos num cartão do taskboard
    Dado o taskboard "Lançamento da liquidação de verão" com os cartões:
      | coluna    | cartão                       |
      | Talvez    | Fluxo de devoluções e trocas |
      | Talvez    | Política de devoluções       |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando um agente adicionou à nota "Fluxo de devoluções e trocas" os adendos:
      | adendo                 |
      | Branch feat/devolucoes |
      | Planilha de trocas     |
      | Jurídico aprovou       |
    Então "Fluxo de devoluções e trocas" mostra 3 folhas por trás
    E as folhas ficam debaixo de "Fluxo de devoluções e trocas", cada uma mais estreita
    E eu tiro o print "adendos recolhidos no cartão"
    Quando eu abro os adendos de "Fluxo de devoluções e trocas"
    Então os adendos mostram "Jurídico aprovou"
    E eu tiro o print "adendos abertos no cartão"
