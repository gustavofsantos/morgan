# language: pt
Funcionalidade: Mailbox e agentes
  Cada agente tem uma caixa. Uma mensagem para a caixa roda o comando do agente uma vez (claude -p,
  ou outra CLI), no shell de login da pessoa;
  a resposta volta na conversa, e a próxima mensagem continua a mesma sessão.
  Nos cenários, o comando do agente é um script que responde sempre a mesma coisa.

  Cenário: Criar um agente pela tela
    Quando eu clico em "New agent"
    E eu preencho "Name" com "Faturamento"
    E eu preencho "Mailbox" com "faturamento-1"
    E eu clico em "Advanced: process command and session"
    E eu uso como comando um agente que responde "Pronto."
    E eu tiro o print "novo agente"
    E eu clico em "Create"
    Então o menu mostra a caixa "faturamento-1"
    E a tela mostra "No open threads."

  Cenário: Testar o comando antes de criar o agente
    Quando eu clico em "New agent"
    E eu preencho "Name" com "Teste"
    E eu preencho "Mailbox" com "teste-5"
    E eu clico em "Advanced: process command and session"
    E eu uso como comando um agente que responde "Test ok."
    E eu clico em "Test command"
    Então o teste do comando passa, com a resposta "Test ok.", sem criar nada
    E eu tiro o print "teste do comando"

  Cenário: Uma conversa nova roda o agente e a resposta pede minha atenção
    Dado o agente "Faturamento" na caixa "faturamento-2", que responde "Achei o pedido 42."
    Quando eu clico em "New thread"
    E eu preencho "Subject" com "Reembolso duplicado"
    E eu preencho "Message" com "Confere o pedido 42?"
    E eu aperto "⌘Enter"
    Então a conversa "Reembolso duplicado" mostra "Achei o pedido 42."
    E o Inbox mostra 1 conversa esperando por mim
    E eu tiro o print "conversa com o agente"
    Quando eu respondo "Pode seguir."
    Então o agente da caixa "faturamento-2" rodou 2 vezes, a segunda continuando a sessão

  Cenário: Encaminhar uma conversa para outra caixa e resolver
    Dado o agente "Pagamentos" na caixa "pagamentos-3", que responde "Estorno feito."
    E o agente "Faturamento" na caixa "faturamento-3", que responde "Cobrou duas vezes."
    E a conversa "Estorno do pedido 7" com a caixa "faturamento-3", que começa com "O cliente pagou duas vezes."
    Quando eu aperto "F"
    E eu encaminho para "#pagamentos-3 · Pagamentos" com a nota "Pode estornar?"
    Então aparece o aviso "Forwarded to #pagamentos-3"
    Quando eu aperto "R"
    Então a tela mostra "No open threads."
    Quando eu clico em "pagamentos-3"
    E eu abro a conversa "Estorno do pedido 7"
    Então a conversa "Estorno do pedido 7" mostra "Estorno feito."
    E a conversa mostra que veio de "#faturamento-3"
    E eu tiro o print "conversa encaminhada"

  Cenário: O agente estaciona um comentário no Jira e eu aprovo o texto exato
    Dado o agente "Triagem" na caixa "sup-triage-4", que estaciona o comentário "Pode enviar o número do segundo boleto?"
    Quando eu clico em "New thread"
    E eu preencho "Subject" com "SUP-123 · Boleto gerado em dobro"
    E eu preencho "Message" com "Cliente pagou duas vezes."
    E eu aperto "⌘Enter"
    Então a conversa "SUP-123 · Boleto gerado em dobro" mostra o pedido "jira.comment on jira:SUP-123"
    E a conversa "SUP-123 · Boleto gerado em dobro" mostra "Pode enviar o número do segundo boleto?"
    E eu tiro o print "pedido de aprovação"
    Quando eu clico em "Approve"
    Então o Morgan guarda o pedido "jira.comment" como "approved", com o comentário "Pode enviar o número do segundo boleto?"

