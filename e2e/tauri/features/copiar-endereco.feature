# language: pt
Funcionalidade: Copiar o endereço de uma nota
  Para passar uma nota a um agente, eu clico nela com o botão direito e copio
  o endereço morgan:// dela.

  Cenário: Copiar o endereço de um cartão do taskboard
    Dado o taskboard "Fluxo de devoluções e trocas" com os cartões:
      | coluna | cartão                 |
      | Talvez | Política de devoluções |
    E que eu abri o quadro "Fluxo de devoluções e trocas"
    Quando eu clico com o botão direito em "Política de devoluções"
    E escolho "Copiar endereço"
    Então a área de transferência tem o endereço de "Política de devoluções"

  Cenário: Copiar o endereço de uma nota do whiteboard
    Dado o whiteboard "Lançamento da liquidação de verão" com as notas:
      | nota                   |
      | Política de devoluções |
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Quando eu clico com o botão direito em "Política de devoluções"
    E escolho "Copiar endereço"
    Então a área de transferência tem o endereço de "Política de devoluções"
