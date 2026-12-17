# language: pt
Funcionalidade: Quadros no Início
  Eu crio um whiteboard ou um taskboard, dou um nome, e removo um quadro com Desfazer.

  Cenário: Criar um whiteboard e dar um nome
    Quando eu clico em "Novo quadro"
    Então a janela "Novo quadro" está aberta
    E eu tiro o print "novo quadro"
    Quando eu clico em "Whiteboard"
    Então o quadro novo pede um nome
    Quando eu escrevo "Lançamento da liquidação de verão"
    E eu aperto "Enter"
    Então o título do quadro é "Lançamento da liquidação de verão"
    E o Morgan guarda o whiteboard "Lançamento da liquidação de verão"
    E a tela mostra "Clique duas vezes para escrever uma nota."

  Cenário: Criar um taskboard
    Quando eu clico em "Novo quadro"
    E eu clico em "Taskboard"
    Então o quadro novo pede um nome
    Quando eu escrevo "Fluxo de devoluções e trocas"
    E eu aperto "Enter"
    Então o título do quadro é "Fluxo de devoluções e trocas"
    E o Morgan guarda o taskboard "Fluxo de devoluções e trocas"
    E a tela mostra "Talvez"
    E a tela mostra "Fazendo"
    E a tela mostra "Feito"

  Cenário: Remover um quadro e desfazer
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E o taskboard "Fluxo de devoluções e trocas" com os cartões:
      | coluna | cartão            |
      | Talvez | Etiqueta de troca |
    Quando eu clico em "Início"
    Então o Início mostra o quadro "Lançamento da liquidação de verão"
    E o Início mostra o quadro "Fluxo de devoluções e trocas"
    E eu tiro o print "início"
    Quando eu passo o mouse em "Lançamento da liquidação de verão"
    E eu clico em "Remover Lançamento da liquidação de verão"
    Então aparece o aviso "Quadro removido"
    E o Início não mostra o quadro "Lançamento da liquidação de verão"
    Quando eu desfaço pelo aviso
    Então o Início mostra o quadro "Lançamento da liquidação de verão"
