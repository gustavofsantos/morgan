# language: pt
Funcionalidade: Diagramas no whiteboard
  "+ Diagrama" cria um diagrama com nome e modelo, como uma moldura no quadro.

  Cenário: Criar um diagrama
    Dado o whiteboard "Lançamento da liquidação de verão"
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu clico em "+ Diagrama"
    Então a janela "Novo diagrama" está aberta
    E eu tiro o print "novo diagrama"
    Quando eu escrevo "Fluxo de devoluções"
    E eu clico em "Criar diagrama"
    Então o quadro mostra o diagrama "Fluxo de devoluções"
    E o título do diagrama "Fluxo de devoluções" fica fora do menu
    E eu tiro o print "diagrama no quadro"
