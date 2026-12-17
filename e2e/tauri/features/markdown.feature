# language: pt
Funcionalidade: Markdown, diagramas Mermaid e equações nas notas
  A nota guarda texto simples e o desenha como Markdown; blocos ```mermaid viram diagramas e
  blocos ```math viram equações.

  Cenário: Uma nota com Markdown, diagrama e equação
    Dado o whiteboard "Lançamento da liquidação de verão" com a nota:
      """
      Fluxo de devoluções e trocas
      O prazo é **30 dias**.
      - Etiqueta de troca
      - Prazo de reembolso
      ```mermaid
      flowchart LR
        Pedido --> Troca --> Reembolso
      ```
      ```math
      \frac{a}{b}
      ```
      """
    E que eu abri o quadro "Lançamento da liquidação de verão"
    Então a nota "Fluxo de devoluções e trocas" mostra "30 dias" em negrito
    E a nota "Fluxo de devoluções e trocas" mostra uma lista com 2 itens
    E a nota "Fluxo de devoluções e trocas" desenha um diagrama
    E a nota "Fluxo de devoluções e trocas" desenha uma equação
    E eu tiro o print "markdown"
    Quando eu passo o mouse em "Fluxo de devoluções e trocas"
    E eu clico em "Ampliar"
    Então a janela "Diagrama ampliado: Fluxo de devoluções e trocas" está aberta
    E eu tiro o print "diagrama ampliado"
    Quando eu aperto "Esc"
    Então a janela "Diagrama ampliado: Fluxo de devoluções e trocas" está fechada
