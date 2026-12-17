# language: pt
Funcionalidade: Agentes mudando um quadro
  Enquanto um agente muda um quadro, a nota mostra "Agente editando"; quando ele termina,
  um aviso diz o que mudou, com Desfazer.

  Cenário: Um agente muda uma nota e eu desfaço
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando um agente começa a mudar o quadro
    E o agente muda o texto de "Política de devoluções" para "Política de trocas"
    Então o quadro mostra que um agente está mudando a nota "Política de trocas"
    E eu tiro o print "agente editando"
    Quando o agente termina
    Então aparece o aviso "cenários alterou 1 nota"
    Quando eu desfaço pelo aviso
    Então o quadro mostra a nota "Política de devoluções"
    E o Morgan guarda a nota "Política de devoluções" com o título "Política de devoluções"
