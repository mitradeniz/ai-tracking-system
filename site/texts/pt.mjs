export default {
  /** As in lang="", the direction of writing, its own name in the menu, and as og:locale. */
  lang: "pt-BR",
  dir: "ltr",
  name: "Português",
  locale: "pt_BR",
  languages: "Idiomas",
  lost: ["Esta página não está aqui.", "Ir para a página inicial"],

  title: "AI Tracking System: seus chats de programação com IA, no celular",
  description: "Rode vários chats de programação com IA lado a lado no seu próprio computador. A versão na nuvem mostra no celular o que espera por você e recebe sua resposta, por um hub que não consegue ler nada disso.",
  skip: "Pular para o conteúdo",
  nav: { what: "Para que serve", play: "Experimente", phone: "No seu celular", needs: "Requisitos", questions: "Perguntas", setup: "Instalação" },
  stop: ["Parar tudo", "Continuar"],

  shareAlt: "O logo, as palavras “Largue a mesa. Leve o enxame.” e o app do celular com uma pergunta e as respostas como botões",

  hero: {
    head: ["Largue a mesa.", "Leve o enxame."],
    text: "O AI Tracking System toca muitos trabalhos ao mesmo tempo com as ferramentas de programação com IA de diferentes provedores, em um computador ou em vários, sob um só gerente. Um app Android mostra o que espera por você e recebe sua resposta.",
    setup: "Como instalar",
    source: "Ver no GitHub",
    logoAlt: "O logo: o Olho de Rá e .ai, pintados com spray branco; o a é um A dentro de um círculo",
  },

  many: {
    head: ["Muitos computadores.", "Muitas IAs.", "Muitos trabalhos.", "Um só gerente."],
    text: "Claude Code em um computador, Codex ao lado, Copilot no seguinte: cada um pega a própria tarefa do mesmo plano, todos ao mesmo tempo. Ra fica de olho neles e só traz a você o que é seu para decidir.",
    label: "Um exemplo",
    machines: [
      ["MacBook Air", [["Claude Code", "Escrever o backend de cadastro", "trabalhando"], ["Codex", "Criar a landing page", "trabalhando"]]],
      ["Mac mini", [["Copilot", "Escrever os textos da página", "concluída"], ["Antigravity", "Conferir antes do lançamento", "pergunta"]]],
    ],
    ra: ["Ra, o gerente", "responde, revisa, envia a próxima tarefa"],
    you: ["Você", "decide o que só você pode decidir"],
    items: [
      ["Misture os provedores", "Codex, Claude Code, Copilot, Antigravity, Cursor e DeepSeek em um só plano, cada um com o seu próprio login. Quando um atinge o limite de uso, os outros continuam."],
      ["Muitos trabalhos ao mesmo tempo", "Quantos você definir, em um projeto ou em vários. O que precisa esperar por algo espera; o resto roda."],
      ["Um plano em cada computador", "As mesmas tarefas e o mesmo quadro em todos. Uma tarefa pronta vai para o computador que tem espaço para ela."],
      ["Um gerente para cada projeto", "Você escolhe qual IA ele é. Ele trabalha em um dos seus computadores e responde também às perguntas simples dos chats nos outros."],
    ],
    note: "Vários computadores em um projeto chegam com a próxima versão. Tudo o que dê uma permissão a um chat em outro computador sempre espera por você.",
  },

  manifesto: {
    head: "Manifesto",
    lines: [
      ["Nem deus, nem senhor. Só agentes.", "Cada chat roda na própria sessão. Você escreve o plano, não as ordens."],
      ["Siga a tarefa verde.", "Verde: tudo o que ela esperava está pronto e o chat dela está livre. Envie."],
      ["O quadro sabe.", "Toda tarefa diz por que espera. Todo problema vem com a solução."],
      ["Durma. Ra fica de vigia.", "Uma IA que você escolhe responde, aprova e replaneja enquanto você está fora."],
      ["Você fala, Ra se cala.", "Escreva você mesmo para um chat, e a tarefa dele é sua até você devolver."],
      ["127.0.0.1 por padrão.", "Sem conta. Sem telemetria. O plano é um arquivo que você commita."],
    ],
  },

  what: {
    head: "Para que serve",
    text: "Um chat com IA é uma conversa. Seis são uma bagunça de janelas: quem espera por quem, quem perguntou algo há uma hora, o que está pronto? Este app mantém todos em um só plano e um só quadro, e diz a única coisa que precisa de você.",
    steps: [
      ["Escreva o plano", "As tarefas, qual chat pega cada uma e o que espera pelo quê. Uma IA pode escrever com você, e você vê tudo antes que qualquer coisa seja salva."],
      ["Deixe os chats trabalharem", "Com a distribuição automática, os chats livres começam o que está pronto para rodar, vários ao mesmo tempo. Cada um trabalha no seu repositório, em sessão própria, e relata o resultado."],
      ["Responda pelo celular", "Um chat que precisa de uma decisão pergunta. A pergunta aparece no seu celular com as opções como botões: toque em uma, e o chat continua."],
    ],
  },

  play: {
    head: "Comande um enxame",
    text: "Seis tarefas, três chats. As tarefas acesas estão prontas: envie. Um chat vai perguntar algo a você. Ou entregue tudo a Ra e veja o que ainda sobra para você.",
    note: "Uma simulação nesta página: nenhuma IA roda aqui, e nada é enviado.",
    lanes: ["Claude A", "Codex A", "Codex B"],
    tasks: [
      { id: "T-01", lane: 0, title: "Definir a API de cadastro", waits: [], steps: ["lê o plano", "escreve o contrato", "confere o contrato"] },
      { id: "T-02", lane: 1, title: "Criar a landing page", waits: ["T-01"], steps: ["lê o contrato", "monta o formulário", "roda os testes"] },
      { id: "T-03", lane: 0, title: "Escrever o backend de cadastro", waits: ["T-01"], steps: ["escreve o endpoint", "define o limite", "roda os testes"], ask: ["O que o limite de cadastro deve contar?", "Endereço e e-mail", "Só o endereço"] },
      { id: "T-04", lane: 2, title: "Escrever os textos da página", waits: [], steps: ["lê o plano", "escreve nos dois idiomas", "confere o tamanho"] },
      { id: "T-05", lane: 1, title: "Conectar o formulário", waits: ["T-02", "T-03"], steps: ["tira o mock", "chama a API real", "roda os testes"] },
      { id: "T-06", lane: 2, title: "Publicar a página", waits: ["T-04", "T-05"], steps: ["gera a página", "espera o seu ok", "publica"], ask: ["Está tudo verde. Publico a página?", "Publicar", "Antes, olhar de novo"], yours: true },
    ],
    states: { wait: "espera por", ready: "pronta · enviar", lane: "pronta · o chat dela está ocupado", ask: "pergunta a você", done: "concluída", idle: "livre", busy: "trabalhando" },
    hand: "Seu celular",
    calm: "Nada pendente para você.",
    raSees: "Ra está olhando…",
    yours: "Esta é sua. Ra não publica.",
    looked: "Você olhou. Publico agora?",
    ra: "Entregar a Ra",
    again: "De novo",
    sent: "enviada para", answered: "você respondeu:", raAnswered: "Ra respondeu:", finished: "concluída:", end: "O plano está concluído. Decisões que você tomou:",
  },

  can: {
    head: "O que dá para fazer",
    imageAlt: "O app de desktop: uma raia para cada chat, com as tarefas que rodam, as que esperam e as que precisam de você",
    items: [
      ["Rode chats lado a lado", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek ou qualquer comando, com o seu próprio login. Chats que você conduz à mão também entram."],
      ["Peça um plano pronto", "A uma IA no seu computador, a qualquer outra com copiar e colar, ou escreva você. Edite no app as tarefas, os prompts e o que espera pelo quê."],
      ["Veja o que vem a seguir", "Uma tarefa é desbloqueada quando tudo de que ela depende está concluído e o chat dela está livre. Todas as outras dizem por que esperam."],
      ["Deixe rodando a noite toda", "Ra, o gerente, é uma IA que você escolhe. Responde aos chats, revisa o trabalho e reenvia as tarefas que falharam."],
      ["Conserte o que quebrou", "O que falhou ou foi pulado é explicado em palavras simples, com um prompt que conserta e botões para decidir."],
      ["Sobreviva aos limites de uso", "Um chat que esgotou a cota espera a renovação e depois continua sozinho."],
      ["Defina até onde um chat pode ir", "Só ler, editar arquivos ou acesso total. Um passo recusado chega a você com o risco, para permitir ou não."],
      ["Mantenha acima de tudo", "Uma janelinha fica por cima do seu editor: quem faz o quê, e um clique para agir."],
      ["Saiba quanto consome", "Tempo, chamadas de ferramentas, tokens e o quanto a conversa está cheia, enquanto roda."],
    ],
  },

  phone: {
    head: "No seu celular",
    text: "Quatro telas do app Android, com um projeto de exemplo. As imagens desta página estão em inglês. Os apps estão em inglês e turco.",
    screens: [
      ["O que espera por você", "A pergunta, com as opções como botões. A recomendada vem preenchida.", "O app do celular: o olho, uma tarefa esperando e a pergunta dela com duas respostas como botões"],
      ["Cada tarefa", "Por que ela espera e o que o chat dela escreveu por último. Escreva para ele, deixe para depois ou pare a tarefa.", "Uma tarefa no celular: a pergunta, por que ela espera, o que o chat escreveu e um campo para escrever para ele"],
      ["Cada projeto", "O quadro dele: o que espera por você, o que está rodando, o que vem a seguir.", "O quadro de um projeto no celular: o que espera por você, o que está rodando, o que vem a seguir"],
      ["O gerente", "A mesma conversa que você tem na mesa, com imagens da câmera ou das suas fotos.", "A conversa com o gerente no celular"],
    ],
    more: [
      ["Notificações", "Com o app fechado, se você quiser. A tela de bloqueio diz apenas que algo espera."],
      ["Parar tudo", "Um botão, em todos os computadores que puderem ser alcançados."],
      ["Sua digital para o que é arriscado", "Dar uma permissão a um chat pelo celular exige uma segunda chave, que pede a sua digital a cada vez. Na próxima versão, essa chave também muda o quanto um chat pode fazer, depois que você permitir isso no computador."],
    ],
  },

  computers: {
    head: "Vários computadores, um projeto",
    text: "Abra o projeto também em um segundo computador, e os dois trabalham nele, pelo mesmo hub.",
    items: [
      ["Um só plano.", "Uma tarefa que você adiciona ou altera em um também muda no outro, mesmo que ele estivesse desligado. Se os dois mudaram a mesma coisa, você vê as duas versões e escolhe."],
      ["Um só quadro.", "Cada tarefa diz em qual computador o chat dela trabalha. O que termina em um está terminado em todos."],
      ["O trabalho vai para onde há espaço.", "Com a distribuição automática, uma tarefa pronta vai para o outro computador quando o chat dela não está configurado aqui, atingiu o limite de uso ou já há chats suficientes rodando. Aquele computador decide pelas próprias configurações."],
      ["Responda de qualquer um deles.", "O que um chat pergunta aparece nos seus outros computadores, e o gerente responde às perguntas simples. Uma permissão é dada no computador em que o chat roda."],
    ],
    note: "Isto chega com a próxima versão. Foi testado com duas cópias do app em um só Mac e um hub real, ainda não com dois Macs.",
    imageAlt: "Duas raias do quadro: Claude A trabalha em um MacBook Air e a tarefa dele precisa de você, com a pergunta; Codex A trabalha neste computador",
    caption: "Claude A roda no MacBook Air e pergunta. Codex A roda neste computador.",
  },

  way: {
    head: "O hub não consegue ler",
    text: "Entre os seus computadores e o seu celular fica o hub, um pequeno servidor seu. Ele repassa o que está criptografado para os dispositivos que você aprovou. Os chats nunca rodam ali.",
    message: "O que o limite de cadastro deve contar?",
    computer: ["Seu computador", "Os chats e o gerente trabalham aqui."],
    hub: ["O hub", "Ele repassa isto."],
    phone: ["Seu celular", "Você lê e responde."],
    type: "Escreva algo aqui",
    live: "É criptografado no seu navegador enquanto você digita, com AES-256-GCM, e não é enviado a lugar nenhum. O app usa a mesma cifra, com chaves que só os seus dispositivos têm.",
    noiseLabel: "Caracteres ilegíveis",
  },

  security: {
    head: "Segurança em resumo",
    items: [
      ["O hub não consegue ler", "suas tarefas, conversas, imagens ou comandos. Tudo isso é criptografado para os dispositivos que você aprovou."],
      ["O hub não pode dar ordens.", "Seu computador só faz o que um dispositivo em que ele confia assinou. A confiança vem de um código que você digita."],
      ["Um celular perdido", "é removido no computador. O que for escrito depois fica fechado para ele."],
      ["O que o hub vê:", "nomes de dispositivos, ids de projetos, quando e quanto é enviado, e de qual endereço."],
      ["O que isto não impede:", "um chat com acesso total roda com o seu usuário e poderia levar as chaves do seu computador."],
      ["Até onde confiar:", "nenhum especialista em segurança o revisou. Um chat de IA separado fez isso, em quatro rodadas, em dezembro de 2026. O que ele classificou como crítico, alto ou médio está fechado; alguns pontos pequenos continuam abertos. Ele não viu o que é mais novo, como vários computadores em um projeto."],
    ],
    link: "Ler tudo no GitHub (em inglês)",
    imageAlt: "As configurações de Cloud no app de desktop: o código deste computador, o campo para aprovar um dispositivo, e um computador e um celular aprovados",
    caption: "Você decide qual dispositivo entra: Settings → Cloud no app de desktop.",
  },

  needs: {
    head: "Onde roda",
    text: "Um computador basta. O celular e os outros computadores são opcionais, e só eles precisam de um servidor.",
    columns: ["Sistema", "O que faz ali", "Do que precisa"],
    rows: [
      ["macOS", "O app de desktop, com tudo: instala com um clique duplo, se atualiza sozinho e abre os chats em janelas do Terminal.", "macOS 13 ou mais recente"],
      ["Windows", "O app de desktop. Você compila o instalador (.exe) a partir do código-fonte; ele não tem assinatura de código. Ainda sem atualização com um clique e sem janelas do Terminal para os chats.", "Windows 10 ou mais recente"],
      ["Linux", "O app de desktop, como um .AppImage que você compila a partir do código-fonte. Ainda sem atualização com um clique e sem janelas do Terminal para os chats.", "Um desktop de 64 bits"],
      ["Android", "O app do celular: perguntas, tarefas, o gerente, notificações. Você compila e passa para o celular por cabo.", "Android 12 ou mais recente"],
      ["Seu servidor", "O hub, para o celular e os outros computadores. Ele repassa o que não consegue ler.", "Ubuntu 24.04, 1 GB de memória, um nome de domínio"],
      ["iPhone", "Não há app para ele.", "Ainda não"],
    ],
    alsoHead: "Também no seu computador",
    also: [
      ["Para compilar o app", "Node.js 22.12 ou mais recente, e git. O app instalado não precisa do Node.js."],
      ["Para chats que rodam sozinhos", "Pelo menos uma ferramenta de IA da lista acima, com login feito na sua própria conta. Sem nenhuma, os chats funcionam com copiar e colar."],
      ["Para compilar o app do celular", "Um terminal de Mac ou Linux, JDK 17 ou mais recente e o Android SDK com a plataforma 37.1."],
    ],
    link: "Instalar o app de desktop (em inglês)",
  },

  state: {
    head: "Em que pé está",
    tried: ["Testado", "Em um celular com Android 12 e um servidor real: parear, responder, escrever para o gerente com uma imagem, parar, trocar de rede, notificações com o celular bloqueado, dar uma permissão com a digital."],
    untried: ["Ainda não testado", "Dois Macs reais em um projeto. Um computador com Windows ou Linux no hub, além dos testes automáticos. O app do celular com um leitor de tela. A versão assinada do app do celular com um hub real e em um celular real."],
    next: ["Na próxima versão", "Vários computadores em um projeto, e mudar pelo celular o quanto um chat pode fazer. As duas coisas estão escritas e não estão na versão 0.3.0."],
    missing: ["Ainda não existe", "Um app para iPhone. Um app de desktop pronto para baixar: você compila a partir do código-fonte, em um Mac com um clique duplo."],
  },

  faq: {
    head: "Perguntas",
    items: [
      ["Ele traz a própria IA?", "Não. Ele inicia as ferramentas de IA do seu computador, como Claude Code ou Codex, com o seu próprio login e a sua própria assinatura. Um chat que você conduz à mão também funciona, com copiar e colar."],
      ["Preciso da versão na nuvem?", "Em um só computador, não. Ali o app de desktop funciona sem hub, sem celular e sem conta. O hub é para o celular e para os outros computadores."],
      ["Meu código vai para o hub?", "Seu repositório, não. O plano, o quadro, as perguntas, as respostas e as imagens, sim, criptografados para os seus dispositivos; um chat pode citar código no que escreve. As ferramentas de IA falam com os próprios provedores, como fazem sem este app."],
      ["Meu computador precisa ficar ligado?", "Sim, os chats e o gerente trabalham ali. Enquanto ele está desligado, o celular mostra quando ele foi visto pela última vez e o último quadro, e não envia nada."],
      ["E se o hub cair?", "Os chats nos seus computadores continuam. O celular e os outros computadores recebem o que perderam quando o hub volta."],
      ["O que o gerente deixa para mim?", "Gastar dinheiro, contas, termos legais, publicar e apagar."],
      ["Posso usar no trabalho?", "Sim, e para os seus clientes. Você pode ler, modificar e compartilhar, mas não oferecer a outros como um produto comercial que concorra com este. O que vale é o texto da licença."],
    ],
  },

  term: {
    head: "Fale com ele",
    text: "Um terminal como deve ser: responde e não guarda nada.",
    label: "Digite um comando",
    hello: "você é root. digite help ou aperte um dos botões abaixo.",
    unknown: "esse comando não existe. aqui também não há ordens. tente help.",
    chips: ["help", "manifesto", "needs", "ra", "sudo"],
    replies: {
      help: "manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear",
      whoami: "root. foi você que escreveu o plano.",
      sudo: "nem deus, nem senhor. você nunca precisou disso.",
      ra: "ra piscou. ele viu você.",
      stop: "tudo parou. digite stop de novo para continuar.",
      go: "tudo continua.",
      play: "siga a tarefa acesa.",
      hub: "digite ali. veja o que o hub recebe.",
      guide: "cada passo está escrito.",
      lang: "sem fronteiras. digite lang e um destes:",
    },
  },

  setup: {
    head: "Monte você mesmo",
    text: "A versão na nuvem não está em nenhuma loja de apps: você roda o seu próprio hub e compila o app do celular. O guia passa por cada etapa.",
    guideLink: "Abrir o guia de instalação (em inglês)",
    stepsHead: "Em que consiste a instalação",
    steps: ["O hub vai para o seu servidor, com um só script.", "O app do celular é compilado, assinado com uma chave sua e passado para o celular por cabo.", "Você digita o código de cada dispositivo uma vez, no computador."],
    needHead: "Do que você precisa",
    need: ["O app de desktop no seu computador", "Um celular com Android 12 ou mais recente, e um cabo", "Um servidor com Ubuntu 24.04 e 1 GB de memória, e um nome de domínio para o hub"],
    source: "O código-fonte do app de desktop, do hub e do app do celular está no GitHub, com os guias, sob a Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Abrir o repositório",
  },

  foot: { line: "Sem cookies, sem rastreamento.", license: "Licença (em inglês)", changes: "Novidades (em inglês)", security: "Segurança (em inglês)" },
};
