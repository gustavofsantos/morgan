# language: pt
Funcionalidade: Mover, redimensionar e ligar notas
  Para arrumar a parede, eu arrasto as notas, deixo do mesmo tamanho das vizinhas
  e ligo uma nota à outra com uma linha.

  Cenário: Arrastar uma nota
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   | x   | y   |
      | Política de devoluções | 120 | 160 |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu arrasto a nota "Política de devoluções" 200 px para a direita e 100 px para baixo
    Então o Morgan guarda a nota "Política de devoluções" em x 320 e y 260

  Cenário: Redimensionar encaixa na largura da nota vizinha
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   | x   | y   | largura |
      | Política de devoluções | 0   | 160 |         |
      | Prazo de reembolso     | 0   | 300 | 340     |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu puxo o canto da nota "Política de devoluções" 76 px para a direita
    Então o Morgan guarda a nota "Política de devoluções" com 340 px de largura

  Cenário: Ligar duas notas puxando a alça
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   | x   | y   |
      | Política de devoluções | 0   | 160 |
      | Prazo de reembolso     | 480 | 160 |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu ligo a nota "Política de devoluções" à nota "Prazo de reembolso"
    Então o quadro mostra 1 linha
    E o Morgan guarda uma linha de "Política de devoluções" para "Prazo de reembolso"

  Cenário: Remover uma linha
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   | x   | y   |
      | Política de devoluções | 0   | 160 |
      | Prazo de reembolso     | 480 | 160 |
    E uma linha de "Política de devoluções" para "Prazo de reembolso"
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu seleciono a linha
    E eu aperto "Delete"
    Então o quadro mostra 0 linhas
    E o Morgan não guarda nenhuma linha

  Cenário: Aproximar, afastar, voltar para 100% e ajustar
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Então o zoom mostra "100%"
    Quando eu aperto "⌘="
    Então o zoom mostra "125%"
    Quando eu clico em "Back to 100%"
    Então o zoom mostra "100%"
    Quando eu clico em "Zoom out"
    Então o zoom mostra "80%"
    Quando eu clico em "Zoom in"
    Então o zoom mostra "100%"
    Quando eu clico em "Fit"
    Então o zoom mostra "100%"
