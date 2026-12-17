# language: pt
Funcionalidade: Escrever notas no whiteboard
  Para pensar numa parede, eu escrevo notas onde clico, mudo a cor delas e tiro
  as que não quero, sempre com Desfazer.

  Contexto:
    Dado o whiteboard "Lançamento da liquidação de verão"
    E que eu abri o quadro "Lançamento da liquidação de verão"

  Cenário: Um quadro vazio diz como começar
    Então a tela mostra "Clique duas vezes para escrever uma nota."

  Cenário: Escrever uma nota com um clique duplo na parede
    Quando eu clico duas vezes na parede, 0 px abaixo do meio
    E eu escrevo "Banner da home"
    E eu aperto "Enter"
    E eu escrevo "Faixa com 40% de desconto"
    E eu aperto "Esc"
    Então o quadro mostra a nota "Banner da home"
    E o Morgan guarda a nota "Banner da home" com o texto:
      """
      Banner da home
      Faixa com 40% de desconto
      """

  Cenário: Escrever uma nota pelo "+ Nota"
    Quando eu clico em "+ Nota"
    E eu escrevo "Cupom para a lista de e-mails"
    E eu aperto "⌘Enter"
    Então o Morgan guarda as notas "Cupom para a lista de e-mails"

  Cenário: Uma nota que fica vazia some
    Quando eu clico duas vezes na parede, 0 px abaixo do meio
    E eu aperto "Esc"
    Então o Morgan não guarda nenhuma nota
    E a tela mostra "Clique duas vezes para escrever uma nota."

  Cenário: Mudar a cor de uma nota
    Dado o whiteboard "Ideias da vitrine" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Ideias da vitrine"
    Quando eu seleciono a nota "Política de devoluções"
    E eu clico em "Verde"
    Então o Morgan guarda a nota "Política de devoluções" na cor "verde"

  Cenário: Remover uma nota e desfazer pelo aviso
    Dado o whiteboard "Ideias da vitrine" com as notas:
      | nota                   |
      | Política de devoluções |
      | Prazo de reembolso     |
    E que eu abri o quadro "Ideias da vitrine"
    Quando eu seleciono a nota "Política de devoluções"
    E eu aperto "Delete"
    Então o quadro não mostra a nota "Política de devoluções"
    E aparece o aviso "Nota removida"
    E o Morgan guarda as notas "Prazo de reembolso"
    Quando eu desfaço pelo aviso
    Então o quadro mostra a nota "Política de devoluções"
    E o Morgan guarda as notas "Política de devoluções, Prazo de reembolso"

  Cenário: Desfazer e refazer pelo teclado
    Dado o whiteboard "Ideias da vitrine" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Ideias da vitrine"
    Quando eu seleciono a nota "Política de devoluções"
    E eu clico em "Remover"
    Então o quadro não mostra a nota "Política de devoluções"
    Quando eu aperto "⌘Z"
    Então o quadro mostra a nota "Política de devoluções"
    E o Morgan guarda as notas "Política de devoluções"
    Quando eu aperto "⇧⌘Z"
    Então o quadro não mostra a nota "Política de devoluções"
    E o Morgan não guarda nenhuma nota
