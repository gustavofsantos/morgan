# language: pt
Funcionalidade: Projetos
  Um projeto não guarda nada: liga repositórios, agentes e quadros,
  e cada um deles pode estar em vários projetos.

  Cenário: Criar um projeto e ligar um repositório, um agente e um quadro
    Dado o whiteboard "Fluxo de faturas"
    E o agente "Faturamento" na caixa "faturamento-p1", que responde "Ok."
    Quando eu clico em "Projects"
    E eu clico em "New project"
    E eu preencho "Project name" com "Cobrança"
    E eu preencho "Project description" com "Faturas e estornos."
    E eu clico em "Create project"
    Então o projeto "Cobrança" está aberto
    Quando eu clico em "Link repository"
    E eu preencho "Repository folder" com "/code/cobranca-api"
    E eu clico em "Link"
    Então a seção "REPOSITORIES" mostra "cobranca-api"
    Quando eu clico em "Link agent"
    E eu escolho "#faturamento-p1" em "Agent to link"
    E eu clico em "Link"
    Então a seção "AGENTS AND CHANNELS" mostra "#faturamento-p1"
    Quando eu clico em "Link existing item"
    E eu escolho "Fluxo de faturas" em "Item to link"
    E eu clico em "Link"
    Então a seção "LINKED ITEMS · 1" mostra "Fluxo de faturas"
    E eu tiro o print "projeto"
    Quando eu clico em "Fluxo de faturas"
    Então a barra do quadro mostra o projeto "Cobrança"

  Cenário: Um repositório em dois projetos
    Dado o projeto "Plataforma" com o repositório "/code/compartilhado"
    E o projeto "Checkout" com o repositório "/code/compartilhado"
    Então a seção "REPOSITORIES" mostra "also in Plataforma"

  Cenário: Desligar um repositório e arquivar o projeto, com Desfazer
    Dado o projeto "Pagamentos" com o repositório "/code/pagamentos"
    Quando eu clico em "Unlink pagamentos"
    Então aparece o aviso "Unlinked"
    E a seção "REPOSITORIES" não mostra "pagamentos"
    Quando eu clico em "Archive project"
    Então aparece o aviso "Project archived"
    Quando eu desfaço pelo aviso
    Então a lista de projetos mostra "Pagamentos"
