# language: pt
Funcionalidade: Achar ou executar (⌘K)
  O ⌘K acha quadros, notas e cartões de todos os quadros, e executa comandos.

  Cenário: Achar uma nota de outro quadro e abrir
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E o taskboard "Fluxo de devoluções e trocas"
    E que eu abri o quadro "Fluxo de devoluções e trocas"
    Quando eu aperto "⌘K"
    Então a janela "Achar ou executar" está aberta
    Quando eu escrevo "política"
    Então a busca mostra "Política de devoluções"
    E eu tiro o print "busca"
    Quando eu aperto "Enter"
    Então o título do quadro é "Lançamento da liquidação de verão"
    E a nota "Política de devoluções" está selecionada

  Cenário: Executar um comando
    Quando eu aperto "⌘K"
    E eu escrevo ">configura"
    Então a busca mostra "Configurações"
    Quando eu aperto "Enter"
    Então a janela "Configurações" está aberta
