export default {
  /** As in lang="", the direction of writing, its own name in the menu, and as og:locale. */
  lang: "fr",
  dir: "ltr",
  name: "Français",
  locale: "fr_FR",
  languages: "Langues",
  lost: ["Cette page n'est pas ici.", "Aller à la page d'accueil"],

  title: "AI Tracking System : tes discussions de code avec l'IA, sur ton téléphone",
  description: "Fais tourner plusieurs discussions de code avec l'IA, côte à côte, sur ton propre ordinateur. La version cloud montre sur ton téléphone ce qui t'attend et prend ta réponse, via un hub qui ne peut pas la lire.",
  skip: "Aller au contenu",
  nav: { what: "À quoi ça sert", play: "Essayer", phone: "Sur ton téléphone", needs: "Prérequis", questions: "Questions", setup: "Installation" },
  stop: ["Tout arrêter", "Reprendre"],

  shareAlt: "Le logo, les mots Quitte ton bureau. Garde l'essaim., et l'application du téléphone avec une question et ses réponses sous forme de boutons",

  hero: {
    head: ["Quitte ton bureau.", "Garde l'essaim."],
    text: "AI Tracking System fait avancer de nombreuses tâches à la fois avec les outils de code IA de différents fournisseurs, sur un ou plusieurs ordinateurs, sous un seul manager. Une application Android montre ce qui t'attend et prend ta réponse.",
    setup: "Comment l'installer",
    source: "Voir sur GitHub",
    logoAlt: "Le logo : l'Œil de Râ et .ai, bombés en blanc ; le a est un A cerclé",
  },

  many: {
    head: ["Plusieurs machines.", "Plusieurs outils IA.", "Plusieurs tâches.", "Un seul manager."],
    text: "Claude Code sur un ordinateur, Codex à côté, Copilot sur le suivant : chacun prend sa propre tâche du même plan, tous en même temps. Ra veille sur eux et ne t'apporte que ce qu'il te revient de décider.",
    label: "Un exemple",
    machines: [
      ["MacBook Air", [["Claude Code", "Écrire le backend d'inscription", "au travail"], ["Codex", "Créer la landing page", "au travail"]]],
      ["Mac mini", [["Copilot", "Écrire les textes de la page", "terminé"], ["Antigravity", "La vérifier avant le lancement", "a une question"]]],
    ],
    ra: ["Ra, le manager", "répond, relit, envoie la tâche suivante"],
    you: ["Toi", "tu décides ce qui ne revient qu'à toi"],
    items: [
      ["Mélange les fournisseurs", "Codex, Claude Code, Copilot, Antigravity, Cursor et DeepSeek dans un seul plan, chacun avec ta propre connexion. Quand l'un atteint sa limite d'usage, les autres continuent."],
      ["Plusieurs tâches à la fois", "Autant que tu en fixes, dans un projet ou dans plusieurs. Ce qui doit attendre quelque chose attend ; le reste tourne."],
      ["Un seul plan sur chaque ordinateur", "Les mêmes tâches et le même tableau sur chacun. Une tâche prête va à l'ordinateur qui a de la place pour elle."],
      ["Un seul manager par projet", "Tu choisis quelle IA c'est. Il travaille sur l'un de tes ordinateurs et répond aussi aux questions simples des discussions sur les autres."],
    ],
    note: "Plusieurs ordinateurs sur un projet, cela arrive avec la prochaine version. Ce qui donne un droit à une discussion sur un autre ordinateur t'attend toujours.",
  },

  manifesto: {
    head: "Manifeste",
    lines: [
      ["Ni dieu ni maître. Juste des agents.", "Chaque discussion tourne dans sa propre session. Tu écris le plan, pas les ordres."],
      ["Suis la tâche verte.", "Verte : tout ce qu'elle attend est terminé et sa discussion est libre. Envoie-la."],
      ["Le tableau sait.", "Chaque tâche dit pourquoi elle attend. Chaque problème arrive avec sa solution."],
      ["Dors. Ra veille.", "Une IA de ton choix répond, approuve et replanifie en ton absence."],
      ["Tu parles, Ra se tait.", "Écris toi-même à une discussion, et sa tâche est à toi jusqu'à ce que tu la rendes."],
      ["127.0.0.1 par défaut.", "Pas de compte. Pas de télémétrie. Le plan est un fichier que tu commites."],
    ],
  },

  what: {
    head: "À quoi ça sert",
    text: "Une discussion avec une IA, c'est un dialogue. Six, c'est un fouillis de fenêtres : qui attend qui, qui a posé une question il y a une heure, qu'est-ce qui est fini ? Cette application les garde sur un seul plan et un seul tableau, et te dit la seule chose qui a besoin de toi.",
    steps: [
      ["Écris le plan", "Les tâches, quelle discussion prend chacune, et ce qui attend quoi. Une IA peut l'écrire avec toi, et tu vois tout avant que quoi que ce soit soit enregistré."],
      ["Laisse-les travailler", "Avec la répartition automatique, les discussions libres commencent ce qui est prêt, plusieurs à la fois. Chacune travaille dans ton dépôt, dans sa propre session, et rend compte."],
      ["Réponds du téléphone", "Une discussion qui a besoin d'une décision la demande. Sa question est sur ton téléphone, avec les options en boutons : touches-en un, et la discussion continue."],
    ],
  },

  play: {
    head: "Lance un essaim",
    text: "Six tâches, trois discussions. Les tâches allumées sont prêtes : envoie-les. Une discussion te posera une question. Ou confie tout à Ra et regarde ce qui te revient encore.",
    note: "Une simulation sur cette page : aucune IA ne tourne ici, et rien n'est envoyé.",
    lanes: ["Claude A", "Codex A", "Codex B"],
    tasks: [
      { id: "T-01", lane: 0, title: "Convenir de l'API d'inscription", waits: [], steps: ["lit le plan", "écrit le contrat", "vérifie le contrat"] },
      { id: "T-02", lane: 1, title: "Créer la landing page", waits: ["T-01"], steps: ["lit le contrat", "crée le formulaire", "lance les tests"] },
      { id: "T-03", lane: 0, title: "Écrire le backend d'inscription", waits: ["T-01"], steps: ["écrit l'endpoint", "fixe la limite", "lance les tests"], ask: ["Que doit compter la limite d'inscription ?", "Adresse et e-mail", "Adresse seule"] },
      { id: "T-04", lane: 2, title: "Écrire les textes de la page", waits: [], steps: ["lit le plan", "écrit les deux langues", "vérifie la longueur"] },
      { id: "T-05", lane: 1, title: "Brancher le formulaire", waits: ["T-02", "T-03"], steps: ["retire le mock", "appelle la vraie API", "lance les tests"] },
      { id: "T-06", lane: 2, title: "Publier la page", waits: ["T-04", "T-05"], steps: ["construit la page", "attend ton accord", "la publie"], ask: ["Tout est au vert. Publier la page ?", "Publier", "Revérifier d'abord"], yours: true },
    ],
    states: { wait: "attend", ready: "prête · envoyer", lane: "prête · discussion occupée", ask: "question pour toi", done: "terminée", idle: "libre", busy: "au travail" },
    hand: "Ton téléphone",
    calm: "Rien ne t'attend.",
    raSees: "Ra regarde…",
    yours: "Celle-ci est à toi. Ra ne publie pas.",
    looked: "Tu as vérifié. On publie ?",
    ra: "Confier à Ra",
    again: "Recommencer",
    sent: "envoyée à", answered: "tu as répondu :", raAnswered: "Ra a répondu :", finished: "terminée :", end: "Le plan est terminé. Décisions prises par toi :",
  },

  can: {
    head: "Ce que tu peux en faire",
    imageAlt: "L'application de bureau : une colonne par discussion, avec les tâches qui tournent, qui attendent et qui ont besoin de toi",
    items: [
      ["Mène des discussions de front", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek ou n'importe quelle commande, avec ta propre connexion. Les discussions que tu mènes à la main y ont aussi leur place."],
      ["Fais écrire un plan", "Par une IA sur ton ordinateur, par n'importe quelle autre en copier-coller, ou par toi. Modifie les tâches, les prompts et ce qui attend quoi dans l'application."],
      ["Vois la suite", "Une tâche se débloque quand tout ce dont elle dépend est terminé et que sa discussion est libre. Toutes les autres disent pourquoi elles attendent."],
      ["Laisse tourner la nuit", "Ra, le manager, est une IA que tu choisis. Il répond aux discussions, relit le travail et renvoie les tâches qui ont échoué."],
      ["Répare ce qui a cassé", "Ce qui a échoué ou a été sauté est dit en mots simples, avec un prompt qui le répare et des boutons pour les décisions."],
      ["Survis aux limites d'usage", "Une discussion qui a épuisé son forfait attend la remise à zéro, puis reprend toute seule."],
      ["Décide jusqu'où va une discussion", "Lecture seule, modification de fichiers ou accès complet. Une étape refusée t'arrive avec son risque, à autoriser ou non."],
      ["Garde-la au premier plan", "Une petite fenêtre reste au-dessus de ton éditeur : qui fait quoi, et un clic pour agir."],
      ["Sache ce que ça consomme", "Durée, appels d'outils, tokens et remplissage de la conversation, pendant que ça tourne."],
    ],
  },

  phone: {
    head: "Sur ton téléphone",
    text: "Quatre écrans de l'application Android, avec un projet d'exemple. Les images de cette page sont en anglais. Les applications existent en anglais et en turc.",
    screens: [
      ["Ce qui t'attend", "La question, avec ses options en boutons. Celle qui est recommandée est pleine.", "L'application du téléphone : l'œil, une tâche en attente, sa question avec deux réponses en boutons"],
      ["Chaque tâche", "Pourquoi elle attend et ce que sa discussion a écrit en dernier. Écris-lui, regarde-la plus tard ou arrête-la.", "Une tâche sur le téléphone : sa question, pourquoi elle attend, ce que la discussion a écrit, un champ pour lui écrire"],
      ["Chaque projet", "Son tableau : ce qui t'attend, ce qui tourne, ce qui vient ensuite.", "Le tableau d'un projet sur le téléphone : ce qui t'attend, ce qui tourne, ce qui vient ensuite"],
      ["Le manager", "La même conversation qu'au bureau, avec des images de l'appareil photo ou de tes photos.", "La conversation avec le manager sur le téléphone"],
    ],
    more: [
      ["Notifications", "Quand l'application est fermée, si tu en veux. L'écran verrouillé dit seulement que quelque chose attend."],
      ["Tout arrêter", "Un seul bouton, sur tous les ordinateurs joignables."],
      ["Ton doigt pour ce qui est risqué", "Donner un droit à une discussion depuis le téléphone exige une seconde clé, qui demande ton empreinte à chaque fois. Dans la prochaine version, cette clé change aussi ce qu'une discussion a le droit de faire, une fois que tu l'as permis sur l'ordinateur."],
    ],
  },

  computers: {
    head: "Plusieurs machines, un projet",
    text: "Ouvre aussi le projet sur un deuxième ordinateur, et les deux y travaillent, via le même hub.",
    items: [
      ["Un seul plan.", "Une tâche ajoutée ou modifiée sur l'un change aussi sur l'autre, même s'il était éteint. Si les deux ont modifié la même chose, tu vois les deux versions et tu choisis."],
      ["Un seul tableau.", "Chaque tâche dit sur quel ordinateur travaille sa discussion. Ce qui est terminé sur l'un est terminé sur tous."],
      ["Le travail va où il y a de la place.", "Avec la répartition automatique, une tâche prête part sur l'autre ordinateur quand sa discussion n'est pas configurée ici, a atteint sa limite d'usage, ou qu'assez de discussions tournent. Cet ordinateur décide selon ses propres réglages."],
      ["Réponds depuis n'importe lequel.", "Ce qu'une discussion demande s'affiche sur tes autres ordinateurs, et le manager répond aux questions simples. Un droit se donne sur l'ordinateur où tourne la discussion."],
    ],
    note: "Cela arrive avec la prochaine version. Essayé avec deux copies de l'application sur un seul Mac et un vrai hub, pas encore avec deux Mac.",
    imageAlt: "Deux colonnes du tableau : Claude A travaille sur un MacBook Air et sa tâche a besoin de toi, avec sa question ; Codex A travaille sur cet ordinateur",
    caption: "Claude A tourne sur le MacBook Air et pose une question. Codex A tourne sur cet ordinateur.",
  },

  way: {
    head: "Le hub ne peut pas te lire",
    text: "Entre tes ordinateurs et ton téléphone, il y a le hub, un petit serveur à toi. Il transmet ce qui est chiffré pour les appareils que tu as approuvés. Les discussions n'y tournent jamais.",
    message: "Que doit compter la limite d'inscription ?",
    computer: ["Ton ordinateur", "Les discussions et le manager travaillent ici."],
    hub: ["Le hub", "Il transmet ceci."],
    phone: ["Ton téléphone", "Tu lis et tu réponds."],
    type: "Écris quelque chose ici",
    live: "Chiffré dans ton navigateur pendant que tu tapes, avec AES-256-GCM, et envoyé nulle part. L'application utilise le même chiffrement, avec des clés que seuls tes appareils possèdent.",
    noiseLabel: "Caractères illisibles",
  },

  security: {
    head: "La sécurité en bref",
    items: [
      ["Le hub ne peut pas lire", "tes tâches, tes conversations, tes images ni tes commandes. Elles sont chiffrées pour les appareils que tu as approuvés."],
      ["Le hub ne peut pas donner d'ordres.", "Ton ordinateur ne fait que ce qu'un appareil de confiance a signé. La confiance vient d'un code que tu tapes."],
      ["Un téléphone perdu", "se retire sur l'ordinateur. Ce qui est écrit ensuite lui est fermé."],
      ["Ce que le hub voit quand même :", "les noms des appareils, les identifiants des projets, quand et combien est envoyé, et depuis quelle adresse."],
      ["Ce que cela n'empêche pas :", "une discussion avec accès complet tourne sous ton compte, et pourrait prendre les clés de ton ordinateur."],
      ["Jusqu'où s'y fier :", "aucun expert en sécurité n'a examiné le système. Une discussion séparée avec une IA l'a fait, en quatre passes, en décembre 2026. Ce qu'elle a jugé critique, élevé ou moyen est clos ; quelques petits points restent ouverts. Elle n'a pas vu ce qui est plus récent, comme plusieurs ordinateurs sur un projet."],
    ],
    link: "Tout lire sur GitHub (en anglais)",
    imageAlt: "Les réglages Cloud de l'application de bureau : le code de cet ordinateur, le champ pour approuver un appareil, un ordinateur et un téléphone approuvés",
    caption: "Tu décides quel appareil entre : Settings → Cloud dans l'application de bureau.",
  },

  needs: {
    head: "Où ça tourne",
    text: "Un ordinateur suffit. Le téléphone et les ordinateurs supplémentaires sont facultatifs, et eux seuls ont besoin d'un serveur.",
    columns: ["Système", "Ce que ça y fait", "Ce qu'il faut"],
    rows: [
      ["macOS", "L'application de bureau, complète : s'installe d'un double-clic, se met à jour elle-même, ouvre les discussions dans des fenêtres Terminal.", "macOS 13 ou plus récent"],
      ["Windows", "L'application de bureau. Tu construis l'installateur (.exe) depuis les sources ; il n'a pas de signature de code. Pas encore de mise à jour en un clic ni de fenêtres Terminal pour les discussions.", "Windows 10 ou plus récent"],
      ["Linux", "L'application de bureau, sous forme d'.AppImage que tu construis depuis les sources. Pas encore de mise à jour en un clic ni de fenêtres Terminal pour les discussions.", "Un environnement de bureau 64 bits"],
      ["Android", "L'application du téléphone : questions, tâches, manager, notifications. Tu la construis et tu l'installes sur le téléphone par câble.", "Android 12 ou plus récent"],
      ["Ton serveur", "Le hub, pour le téléphone et les ordinateurs supplémentaires. Il transmet ce qu'il ne peut pas lire.", "Ubuntu 24.04, 1 Go de mémoire, un nom de domaine"],
      ["iPhone", "Il n'y a pas d'application.", "Pas encore"],
    ],
    alsoHead: "Aussi sur ton ordinateur",
    also: [
      ["Pour construire l'application", "Node.js 22.12 ou plus récent, et git. L'application installée n'a pas besoin de Node.js."],
      ["Pour les discussions qui tournent seules", "Au moins un outil d'IA de la liste ci-dessus, connecté avec ton propre compte. Sans cela, les discussions marchent en copier-coller."],
      ["Pour construire l'application du téléphone", "Un terminal Mac ou Linux, JDK 17 ou plus récent et le SDK Android avec la plateforme 37.1."],
    ],
    link: "Installer l'application de bureau (en anglais)",
  },

  state: {
    head: "Où ça en est",
    tried: ["Essayé", "Sur un téléphone avec Android 12 et un vrai serveur : appairer, répondre, écrire au manager avec une image, arrêter, changer de réseau, recevoir des notifications téléphone verrouillé, donner une permission avec l'empreinte."],
    untried: ["Pas encore essayé", "Deux vrais Mac sur un projet. Un ordinateur Windows ou Linux sur le hub, au-delà des tests automatiques. L'application du téléphone avec un lecteur d'écran. La version signée de l'application du téléphone avec un vrai hub et sur un vrai téléphone."],
    next: ["Dans la prochaine version", "Plusieurs ordinateurs sur un projet, et changer depuis le téléphone ce qu'une discussion a le droit de faire. Les deux sont écrits et ne sont pas dans la version 0.3.0."],
    missing: ["Pas encore là", "Une application iPhone. Une application de bureau à télécharger toute prête : tu la construis depuis les sources, sur un Mac d'un double-clic."],
  },

  faq: {
    head: "Questions",
    items: [
      ["Est-ce qu'elle apporte sa propre IA ?", "Non. Elle lance les outils d'IA de ton ordinateur, comme Claude Code ou Codex, avec ta propre connexion et ton propre forfait. Une discussion que tu mènes à la main marche aussi, en copier-coller."],
      ["Ai-je besoin de la version cloud ?", "Pas sur un seul ordinateur. L'application de bureau y marche sans hub, sans téléphone et sans compte. Le hub sert au téléphone et aux ordinateurs supplémentaires."],
      ["Mon code passe-t-il par le hub ?", "Ton dépôt, non. Le plan, le tableau, les questions, les réponses et les images, oui, chiffrés pour tes appareils ; une discussion peut citer du code dans ce qu'elle écrit. Les outils d'IA parlent à leurs propres fournisseurs, comme ils le font sans cette application."],
      ["Mon ordinateur doit-il rester allumé ?", "Oui, les discussions et le manager y travaillent. Quand il est éteint, le téléphone montre quand il a été vu pour la dernière fois et le dernier tableau, et n'envoie rien."],
      ["Et si le hub est en panne ?", "Les discussions sur tes ordinateurs continuent. Le téléphone et les autres ordinateurs reçoivent ce qu'ils ont manqué quand le hub revient."],
      ["Que me laisse le manager ?", "Les dépenses, les comptes, les conditions juridiques, publier et supprimer."],
      ["Puis-je l'utiliser au travail ?", "Oui, et pour tes clients. Tu peux la lire, la modifier et la partager, mais pas la proposer à d'autres comme un produit commercial qui concurrence celui-ci. C'est le texte de la licence qui compte."],
    ],
  },

  term: {
    head: "Parle-lui",
    text: "Un terminal comme il se doit : il répond, et il ne garde rien.",
    label: "Tape une commande",
    hello: "tu es root. tape help, ou appuie sur une commande ci-dessous.",
    unknown: "commande inconnue. ici non plus, pas d'ordres. essaie help.",
    chips: ["help", "manifesto", "needs", "ra", "sudo"],
    replies: {
      help: "manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear",
      whoami: "root. c'est toi qui as écrit le plan.",
      sudo: "ni dieu ni maître. tu n'en as jamais eu besoin.",
      ra: "ra a cligné de l'œil. il te voit.",
      stop: "tout est arrêté. retape stop pour reprendre.",
      go: "tout reprend.",
      play: "suis la tâche allumée.",
      hub: "écris là. regarde ce que le hub reçoit.",
      guide: "chaque étape est écrite.",
      lang: "pas de frontières. tape lang et l'un de ceux-ci :",
    },
  },

  setup: {
    head: "Installe-la toi-même",
    text: "La version cloud n'est dans aucun magasin d'applications : tu fais tourner ton propre hub et tu construis toi-même l'application du téléphone. Le guide passe par chaque étape.",
    guideLink: "Ouvrir le guide d'installation (en anglais)",
    stepsHead: "En quoi consiste l'installation",
    steps: ["Le hub va sur ton serveur, avec un seul script.", "L'application du téléphone est construite, signée avec une clé à toi et installée sur le téléphone par câble.", "Tu tapes une fois le code de chaque appareil, sur l'ordinateur."],
    needHead: "Ce qu'il te faut",
    need: ["L'application de bureau sur ton ordinateur", "Un téléphone avec Android 12 ou plus récent, et un câble", "Un serveur avec Ubuntu 24.04 et 1 Go de mémoire, et un nom de domaine pour le hub"],
    source: "Le code source de l'application de bureau, du hub et de l'application du téléphone est sur GitHub, avec ses guides, sous la Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Ouvrir le dépôt",
  },

  foot: { line: "Pas de cookies, pas de pistage.", license: "Licence (en anglais)", changes: "Nouveautés (en anglais)", security: "Sécurité (en anglais)" },
};
