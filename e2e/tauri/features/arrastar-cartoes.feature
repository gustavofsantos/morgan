# language: pt
Funcionalidade: Arrastar cartões no taskboard
  Para organizar o trabalho, eu arrasto um cartão para outra coluna ou para outro
  lugar da mesma coluna, e o Morgan guarda onde ele ficou.

  Contexto:
    Dado o taskboard "Fluxo de devoluções e trocas" com os cartões:
      | coluna  | cartão                 |
      | Talvez  | Política de devoluções |
      | Talvez  | Etiqueta de troca      |
      | Fazendo | Prazo de reembolso     |
    E que eu abri o quadro "Fluxo de devoluções e trocas"

  Cenário: Mover um cartão para outra coluna
    Quando eu arrasto o cartão "Política de devoluções" para a coluna "Feito"
    Então a coluna "Feito" mostra "Política de devoluções"
    E a coluna "Talvez" mostra "Etiqueta de troca"
    E o Morgan guarda a coluna "Feito" com "Política de devoluções"

  Cenário: Mover um cartão para cima de outro em outra coluna
    Quando eu arrasto o cartão "Etiqueta de troca" para cima do cartão "Prazo de reembolso"
    Então a coluna "Fazendo" mostra "Etiqueta de troca, Prazo de reembolso"
    E o Morgan guarda a coluna "Fazendo" com "Etiqueta de troca, Prazo de reembolso"

  Cenário: Mudar a ordem dentro da coluna
    Quando eu arrasto o cartão "Etiqueta de troca" para cima do cartão "Política de devoluções"
    Então a coluna "Talvez" mostra "Etiqueta de troca, Política de devoluções"
    E o Morgan guarda a coluna "Talvez" com "Etiqueta de troca, Política de devoluções"

  Cenário: Soltar o cartão onde ele estava não muda nada
    Quando eu arrasto o cartão "Política de devoluções" e solto no mesmo lugar
    Então a coluna "Talvez" mostra "Política de devoluções, Etiqueta de troca"
    E o Morgan guarda a coluna "Talvez" com "Política de devoluções, Etiqueta de troca"
