export default {
  /** As in lang="", the direction of writing, its own name in the menu, and as og:locale. */
  lang: "de",
  dir: "ltr",
  name: "Deutsch",
  locale: "de_DE",
  languages: "Sprachen",
  lost: ["Diese Seite gibt es hier nicht.", "Zur Startseite"],

  title: "AI Tracking System: deine KI-Coding-Chats auf dem Handy",
  description: "Lass viele KI-Coding-Chats nebeneinander auf deinem eigenen Computer laufen. Die Cloud-Version zeigt dir auf dem Handy, was auf dich wartet, und nimmt deine Antwort entgegen, über einen Hub, der sie nicht lesen kann.",
  skip: "Zum Inhalt springen",
  nav: { what: "Wofür es da ist", play: "Ausprobieren", phone: "Auf dem Handy", needs: "Voraussetzungen", questions: "Fragen", setup: "Einrichtung" },
  stop: ["Alles anhalten", "Weiter"],

  shareAlt: "Das Logo, die Worte Weg vom Schreibtisch. Behalt den Schwarm. und die Handy-App mit einer Frage und ihren Antworten als Buttons",

  hero: {
    head: ["Weg vom Schreibtisch.", "Behalt den Schwarm."],
    text: "AI Tracking System erledigt viele Aufgaben gleichzeitig mit den KI-Coding-Tools verschiedener Anbieter, auf einem Computer oder mehreren, unter einem Manager. Eine Android-App zeigt, was auf dich wartet, und nimmt deine Antwort entgegen.",
    setup: "So richtest du es ein",
    source: "Auf GitHub ansehen",
    logoAlt: "Das Logo: das Auge des Ra und .ai, in Weiß gesprüht; das a ist ein A im Kreis",
  },

  many: {
    head: ["Viele Computer.", "Viele KI-Tools.", "Viele Aufgaben.", "Ein Manager."],
    text: "Claude Code auf einem Computer, Codex daneben, Copilot auf dem nächsten: Jeder nimmt sich seine eigene Aufgabe aus demselben Plan, alle gleichzeitig. Ra wacht über sie und bringt dir nur, was du entscheiden musst.",
    label: "Ein Beispiel",
    machines: [
      ["MacBook Air", [["Claude Code", "Anmelde-Backend schreiben", "arbeitet"], ["Codex", "Landingpage bauen", "arbeitet"]]],
      ["Mac mini", [["Copilot", "Texte der Seite schreiben", "fertig"], ["Antigravity", "Vor dem Start prüfen", "fragt"]]],
    ],
    ra: ["Ra, der Manager", "antwortet, prüft, schickt die nächste Aufgabe los"],
    you: ["Du", "entscheidest, was nur du entscheiden kannst"],
    items: [
      ["Misch die Anbieter", "Codex, Claude Code, Copilot, Antigravity, Cursor und DeepSeek in einem Plan, jeder mit deinem eigenen Login. Erreicht einer sein Nutzungslimit, machen die anderen weiter."],
      ["Viele Aufgaben gleichzeitig", "So viele, wie du einstellst, in einem Projekt oder in mehreren. Was auf etwas warten muss, wartet; der Rest läuft."],
      ["Ein Plan auf jedem Computer", "Dieselben Aufgaben und dasselbe Board auf jedem. Eine bereite Aufgabe geht an den Computer, der Platz für sie hat."],
      ["Ein Manager für jedes Projekt", "Du wählst, welche KI das ist. Er arbeitet auf einem deiner Computer und beantwortet auch die einfachen Fragen der Chats auf den anderen."],
    ],
    note: "Mehrere Computer an einem Projekt kommen mit der nächsten Version. Was einem Chat auf einem anderen Computer ein Recht gibt, wartet immer auf dich.",
  },

  manifesto: {
    head: "Manifest",
    lines: [
      ["Keine Götter, keine Herren. Nur Agenten.", "Jeder Chat läuft in seiner eigenen Sitzung. Du schreibst den Plan, nicht die Befehle."],
      ["Folge der grünen Aufgabe.", "Grün: Alles, worauf sie wartet, ist fertig, und ihr Chat ist frei. Schick sie los."],
      ["Das Board weiß es.", "Jede Aufgabe sagt, warum sie wartet. Jedes Problem bringt seine Lösung mit."],
      ["Schlaf. Ra hält Wache.", "Eine KI deiner Wahl antwortet, genehmigt und plant um, während du weg bist."],
      ["Du sprichst, Ra schweigt.", "Schreib einem Chat selbst, und seine Aufgabe gehört dir, bis du sie zurückgibst."],
      ["127.0.0.1 ist Standard.", "Kein Konto. Keine Telemetrie. Der Plan ist eine Datei, die du committest."],
    ],
  },

  what: {
    head: "Wofür es da ist",
    text: "Ein KI-Chat ist ein Gespräch. Sechs davon sind ein Haufen Fenster: Wer wartet auf wen, wer hat vor einer Stunde etwas gefragt, was ist fertig? Diese App hält sie auf einem Plan und einem Board zusammen und sagt dir das eine, was dich braucht.",
    steps: [
      ["Schreib den Plan", "Die Aufgaben, welcher Chat welche übernimmt und was worauf wartet. Eine KI kann ihn mit dir schreiben, und du siehst alles, bevor etwas gespeichert wird."],
      ["Lass die Chats arbeiten", "Mit automatischer Verteilung beginnen freie Chats, was bereit ist, mehrere gleichzeitig. Jeder arbeitet in deinem Repository, in einer eigenen Sitzung, und meldet sich zurück."],
      ["Antworte vom Handy", "Ein Chat, der eine Entscheidung braucht, fragt. Seine Frage ist auf deinem Handy, mit den Optionen als Buttons: Tipp auf einen, und der Chat macht weiter."],
    ],
  },

  play: {
    head: "Lass einen Schwarm laufen",
    text: "Sechs Aufgaben, drei Chats. Die leuchtenden Aufgaben sind bereit: Schick sie los. Ein Chat wird dich etwas fragen. Oder überlass alles Ra und sieh, was dann noch bei dir bleibt.",
    note: "Eine Nachstellung auf dieser Seite: Hier läuft keine KI, und nichts wird gesendet.",
    lanes: ["Claude A", "Codex A", "Codex B"],
    tasks: [
      { id: "T-01", lane: 0, title: "Anmelde-API festlegen", waits: [], steps: ["liest den Plan", "schreibt den Vertrag", "prüft den Vertrag"] },
      { id: "T-02", lane: 1, title: "Landingpage bauen", waits: ["T-01"], steps: ["liest den Vertrag", "baut das Formular", "startet die Tests"] },
      { id: "T-03", lane: 0, title: "Anmelde-Backend schreiben", waits: ["T-01"], steps: ["schreibt den Endpunkt", "setzt das Limit", "startet die Tests"], ask: ["Was soll das Anmeldelimit zählen?", "Adresse und E-Mail", "Nur die Adresse"] },
      { id: "T-04", lane: 2, title: "Texte der Seite schreiben", waits: [], steps: ["liest den Plan", "schreibt beide Sprachen", "prüft die Länge"] },
      { id: "T-05", lane: 1, title: "Formular anbinden", waits: ["T-02", "T-03"], steps: ["nimmt den Mock raus", "ruft die echte API auf", "startet die Tests"] },
      { id: "T-06", lane: 2, title: "Seite veröffentlichen", waits: ["T-04", "T-05"], steps: ["baut die Seite", "wartet auf dein Wort", "veröffentlicht sie"], ask: ["Alles ist grün. Seite veröffentlichen?", "Veröffentlichen", "Erst noch mal ansehen"], yours: true },
    ],
    states: { wait: "wartet auf", ready: "bereit · senden", lane: "bereit · Chat ist belegt", ask: "fragt dich", done: "fertig", idle: "frei", busy: "arbeitet" },
    hand: "Dein Handy",
    calm: "Nichts wartet auf dich.",
    raSees: "Ra sieht es sich an…",
    yours: "Das ist deine Sache. Ra veröffentlicht nicht.",
    looked: "Du hast nachgesehen. Jetzt veröffentlichen?",
    ra: "An Ra übergeben",
    again: "Noch mal",
    sent: "gesendet an", answered: "du hast geantwortet:", raAnswered: "Ra hat geantwortet:", finished: "fertig:", end: "Der Plan ist fertig. Von dir entschieden:",
  },

  can: {
    head: "Was du damit machen kannst",
    imageAlt: "Die Desktop-App: eine Spur für jeden Chat, mit den Aufgaben, die laufen, warten und dich brauchen",
    items: [
      ["Chats nebeneinander laufen lassen", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek oder ein beliebiger Befehl, mit deinem eigenen Login. Chats, die du von Hand führst, passen auch dazu."],
      ["Einen Plan schreiben lassen", "Von einer KI auf deinem Computer, von jeder anderen per Copy-and-paste oder von dir. Aufgaben, Prompts und was worauf wartet, bearbeitest du in der App."],
      ["Sehen, was als Nächstes kommt", "Eine Aufgabe wird frei, wenn alles fertig ist, wovon sie abhängt, und ihr Chat frei ist. Jede andere Aufgabe sagt, warum sie wartet."],
      ["Über Nacht laufen lassen", "Ra, der Manager, ist eine KI, die du aussuchst. Er antwortet Chats, prüft Arbeit und schickt gescheiterte Aufgaben noch einmal los."],
      ["Reparieren, was kaputtging", "Was gescheitert ist oder übersprungen wurde, steht da in klaren Worten, mit einem Prompt, der es behebt, und Buttons für Entscheidungen."],
      ["Nutzungslimits aussitzen", "Ein Chat, der sein Kontingent aufgebraucht hat, wartet, bis es zurückgesetzt wird, und macht dann von selbst weiter."],
      ["Festlegen, wie weit ein Chat geht", "Nur lesen, Dateien bearbeiten oder voller Zugriff. Ein abgelehnter Schritt kommt mit seinem Risiko zu dir, und du erlaubst ihn oder nicht."],
      ["Immer im Vordergrund behalten", "Ein kleines Fenster bleibt über deinem Editor: wer was macht, und ein Klick zum Handeln."],
      ["Wissen, was ein Lauf braucht", "Zeit, Tool-Aufrufe, Tokens und wie voll die Unterhaltung ist, noch während er läuft."],
    ],
  },

  phone: {
    head: "Auf deinem Handy",
    text: "Vier Ansichten der Android-App, mit einem Beispielprojekt. Die Bilder auf dieser Seite sind auf Englisch. Die Apps gibt es auf Englisch und Türkisch.",
    screens: [
      ["Was auf dich wartet", "Die Frage, mit ihren Optionen als Buttons. Die empfohlene ist ausgefüllt.", "Die Handy-App: das Auge, eine Aufgabe wartet, ihre Frage mit zwei Antworten als Buttons"],
      ["Jede Aufgabe", "Warum sie wartet und was ihr Chat zuletzt geschrieben hat. Schreib ihm, sieh es dir später an oder halt sie an.", "Eine Aufgabe auf dem Handy: ihre Frage, warum sie wartet, was der Chat geschrieben hat, ein Feld, um ihm zu schreiben"],
      ["Jedes Projekt", "Sein Board: was auf dich wartet, was läuft, was als Nächstes kommt.", "Das Board eines Projekts auf dem Handy: was auf dich wartet, was läuft, was als Nächstes kommt"],
      ["Der Manager", "Dieselbe Unterhaltung wie am Schreibtisch, mit Bildern aus der Kamera oder deinen Fotos.", "Die Unterhaltung mit dem Manager auf dem Handy"],
    ],
    more: [
      ["Benachrichtigungen", "Während die App geschlossen ist, wenn du sie willst. Der Sperrbildschirm sagt nur, dass etwas wartet."],
      ["Alles anhalten", "Ein Button, auf jedem Computer, der erreichbar ist."],
      ["Dein Finger für Riskantes", "Einem Chat vom Handy aus ein Recht zu geben, braucht einen zweiten Schlüssel, der jedes Mal deinen Fingerabdruck verlangt. In der nächsten Version ändert dieser Schlüssel auch, wie viel ein Chat darf, sobald du das am Computer erlaubt hast."],
    ],
  },

  computers: {
    head: "Mehrere Computer, ein Projekt",
    text: "Öffne das Projekt auch auf einem zweiten Computer, und beide arbeiten daran, über denselben Hub.",
    items: [
      ["Ein Plan.", "Eine Aufgabe, die du auf dem einen hinzufügst oder änderst, ändert sich auch auf dem anderen, selbst wenn der aus war. Haben beide dasselbe geändert, siehst du beide Fassungen und wählst."],
      ["Ein Board.", "Jede Aufgabe sagt, auf welchem Computer ihr Chat arbeitet. Was auf einem fertig ist, ist auf allen fertig."],
      ["Arbeit geht dorthin, wo Platz ist.", "Mit automatischer Verteilung geht eine bereite Aufgabe an den anderen Computer, wenn ihr Chat hier nicht eingerichtet ist, sein Nutzungslimit erreicht hat oder genug Chats laufen. Jener Computer entscheidet nach seinen eigenen Einstellungen."],
      ["Antworte von jedem aus.", "Was ein Chat fragt, erscheint auch auf deinen anderen Computern, und der Manager beantwortet die einfachen Fragen. Ein Recht gibst du an dem Computer, auf dem der Chat läuft."],
    ],
    note: "Das kommt mit der nächsten Version. Ausprobiert wurde es mit zwei Kopien der App auf einem Mac und einem echten Hub, noch nicht mit zwei Macs.",
    imageAlt: "Zwei Spuren des Boards: Claude A arbeitet auf einem MacBook Air, und seine Aufgabe braucht dich, mit ihrer Frage; Codex A arbeitet auf diesem Computer",
    caption: "Claude A läuft auf dem MacBook Air und fragt. Codex A läuft auf diesem Computer.",
  },

  way: {
    head: "Der Hub kann nicht mitlesen",
    text: "Zwischen deinen Computern und deinem Handy steht der Hub, ein kleiner Server, der dir gehört. Er gibt weiter, was für die Geräte verschlüsselt ist, die du freigegeben hast. Die Chats laufen nie dort.",
    message: "Was soll das Anmeldelimit zählen?",
    computer: ["Dein Computer", "Hier arbeiten die Chats und der Manager."],
    hub: ["Der Hub", "Er gibt das hier weiter."],
    phone: ["Dein Handy", "Du liest es und antwortest."],
    type: "Schreib hier etwas",
    live: "Beim Tippen in deinem Browser verschlüsselt, mit AES-256-GCM, und nirgendwohin gesendet. Die App nutzt dieselbe Verschlüsselung, mit Schlüsseln, die nur deine Geräte haben.",
    noiseLabel: "Unlesbare Zeichen",
  },

  security: {
    head: "Sicherheit in Kürze",
    items: [
      ["Was der Hub nicht lesen kann:", "deine Aufgaben, Unterhaltungen, Bilder und Befehle. Sie sind für die Geräte verschlüsselt, die du freigegeben hast."],
      ["Der Hub kann keine Befehle geben.", "Dein Computer tut nur, was ein Gerät signiert hat, dem er vertraut. Vertrauen entsteht durch einen Code, den du eintippst."],
      ["Ein verlorenes Handy", "wird am Computer entfernt. Was danach geschrieben wird, bleibt ihm verschlossen."],
      ["Was der Hub doch sieht:", "Gerätenamen, Projekt-IDs, wann und wie viel gesendet wird und von welcher Adresse."],
      ["Was das nicht verhindert:", "Ein Chat mit vollem Zugriff läuft unter deinem Benutzerkonto und könnte die Schlüssel deines Computers nehmen."],
      ["Wie weit du dem trauen kannst:", "Kein Sicherheitsexperte hat es geprüft. Ein separater KI-Chat hat es getan, in vier Runden im Dezember 2026. Was er als kritisch, hoch oder mittel eingestuft hat, ist geschlossen; einige kleine Punkte sind noch offen. Was neuer ist, etwa mehrere Computer an einem Projekt, hat er nicht gesehen."],
    ],
    link: "Alles auf GitHub lesen (auf Englisch)",
    imageAlt: "Die Cloud-Einstellungen der Desktop-App: der Code dieses Computers, das Feld zum Freigeben eines Geräts, ein freigegebener Computer und ein freigegebenes Handy",
    caption: "Du entscheidest, welches Gerät dabei ist: Settings → Cloud in der Desktop-App.",
  },

  needs: {
    head: "Wo es läuft",
    text: "Ein Computer reicht. Das Handy und weitere Computer sind optional, und nur sie brauchen einen Server.",
    columns: ["System", "Was es dort tut", "Was es braucht"],
    rows: [
      ["macOS", "Die Desktop-App, mit allem: Sie wird per Doppelklick installiert, aktualisiert sich selbst und öffnet Chats in Terminal-Fenstern.", "macOS 13 oder neuer"],
      ["Windows", "Die Desktop-App. Den Installer (.exe) baust du aus dem Quellcode; er hat keine Code-Signatur. Noch keine Updates mit einem Klick und keine Terminal-Fenster für Chats.", "Windows 10 oder neuer"],
      ["Linux", "Die Desktop-App, als .AppImage, das du aus dem Quellcode baust. Noch keine Updates mit einem Klick und keine Terminal-Fenster für Chats.", "Ein 64-Bit-Desktop"],
      ["Android", "Die Handy-App: Fragen, Aufgaben, der Manager, Benachrichtigungen. Du baust sie und spielst sie per Kabel aufs Handy.", "Android 12 oder neuer"],
      ["Dein Server", "Der Hub, für das Handy und weitere Computer. Er gibt weiter, was er nicht lesen kann.", "Ubuntu 24.04, 1 GB Arbeitsspeicher, eine Domain"],
      ["iPhone", "Dafür gibt es keine App.", "Noch nicht"],
    ],
    alsoHead: "Außerdem auf deinem Computer",
    also: [
      ["Um die App zu bauen", "Node.js 22.12 oder neuer und git. Die installierte App braucht kein Node.js."],
      ["Für Chats, die von selbst laufen", "Mindestens ein KI-Tool aus der Liste oben, angemeldet mit deinem eigenen Konto. Ohne eines laufen Chats per Copy-and-paste."],
      ["Um die Handy-App zu bauen", "Ein Mac- oder Linux-Terminal, JDK 17 oder neuer und das Android SDK mit Plattform 37.1."],
    ],
    link: "Die Desktop-App installieren (auf Englisch)",
  },

  state: {
    head: "Stand der Dinge",
    tried: ["Ausprobiert", "Auf einem Handy mit Android 12 und mit einem echten Server: koppeln, antworten, dem Manager mit einem Bild schreiben, anhalten, das Netz wechseln, Benachrichtigungen bei gesperrtem Handy, eine Berechtigung per Fingerabdruck geben."],
    untried: ["Noch nicht ausprobiert", "Zwei echte Macs an einem Projekt. Ein Windows- oder Linux-Computer am Hub, über die automatischen Tests hinaus. Die Handy-App mit einem Screenreader. Der signierte Release der Handy-App mit einem echten Hub und auf einem echten Handy."],
    next: ["In der nächsten Version", "Mehrere Computer an einem Projekt, und vom Handy aus ändern, wie viel ein Chat darf. Beides ist geschrieben und nicht in Version 0.3.0."],
    missing: ["Noch nicht da", "Eine iPhone-App. Eine fertige Desktop-App zum Herunterladen: Du baust sie aus dem Quellcode, auf einem Mac mit einem Doppelklick."],
  },

  faq: {
    head: "Fragen",
    items: [
      ["Bringt es eine eigene KI mit?", "Nein. Es startet die KI-Tools auf deinem Computer, etwa Claude Code oder Codex, mit deinem eigenen Login und Tarif. Ein Chat, den du von Hand führst, geht auch, per Copy-and-paste."],
      ["Brauche ich die Cloud-Version?", "Nicht auf einem einzelnen Computer. Dort läuft die Desktop-App ohne Hub, Handy oder Konto. Der Hub ist für das Handy und für weitere Computer."],
      ["Geht mein Code an den Hub?", "Dein Repository nicht. Plan, Board, Fragen, Antworten und Bilder schon, verschlüsselt für deine Geräte; ein Chat kann in dem, was er schreibt, Code zitieren. Die KI-Tools sprechen mit ihren eigenen Anbietern, wie sie es auch ohne diese App tun."],
      ["Muss mein Computer anbleiben?", "Ja, die Chats und der Manager arbeiten dort. Solange er aus ist, zeigt das Handy, wann er zuletzt gesehen wurde, und das letzte Board, und sendet nichts."],
      ["Was, wenn der Hub ausfällt?", "Die Chats auf deinen Computern laufen weiter. Das Handy und die anderen Computer bekommen, was sie verpasst haben, wenn der Hub wieder da ist."],
      ["Was überlässt der Manager mir?", "Geld ausgeben, Konten, rechtliche Bedingungen, Veröffentlichen und Löschen."],
      ["Darf ich es bei der Arbeit nutzen?", "Ja, und für deine Kunden. Du darfst es lesen, ändern und weitergeben, aber anderen nicht als kommerzielles Produkt anbieten, das mit diesem konkurriert. Es gilt der Text der Lizenz."],
    ],
  },

  term: {
    head: "Sprich mit dem Terminal",
    text: "Ein Terminal, wie es sein soll: Es antwortet, und es behält nichts.",
    label: "Gib einen Befehl ein",
    hello: "du bist root. tipp help oder drück unten auf einen befehl.",
    unknown: "kein solches kommando. befehle gibt es hier auch keine. versuch help.",
    chips: ["help", "manifesto", "needs", "ra", "sudo"],
    replies: {
      help: "manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear",
      whoami: "root. du hast den plan geschrieben.",
      sudo: "keine götter, keine herren. du hast es nie gebraucht.",
      ra: "ra hat geblinzelt. er hat dich gesehen.",
      stop: "alles steht. tipp noch mal stop, dann geht es weiter.",
      go: "alles läuft weiter.",
      play: "folge der leuchtenden aufgabe.",
      hub: "schreib dort. sieh, was der hub bekommt.",
      guide: "jeder schritt steht geschrieben.",
      lang: "keine grenzen. tipp lang und eins davon:",
    },
  },

  setup: {
    head: "Richte es selbst ein",
    text: "Die Cloud-Version gibt es in keinem App-Store: Du betreibst deinen eigenen Hub und baust die Handy-App selbst. Die Anleitung geht jeden Schritt durch.",
    guideLink: "Zur Anleitung (auf Englisch)",
    stepsHead: "Woraus die Einrichtung besteht",
    steps: ["Der Hub kommt auf deinen Server, mit einem Skript.", "Die Handy-App wird gebaut, mit einem eigenen Schlüssel signiert und per Kabel aufs Handy gespielt.", "Du tippst den Code jedes Geräts einmal ein, am Computer."],
    needHead: "Was du brauchst",
    need: ["Die Desktop-App auf deinem Computer", "Ein Handy mit Android 12 oder neuer und ein Kabel", "Einen Server mit Ubuntu 24.04 und 1 GB Arbeitsspeicher und eine Domain für den Hub"],
    source: "Der Quellcode der Desktop-App, des Hubs und der Handy-App liegt mit seinen Anleitungen auf GitHub, unter der Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Repository öffnen",
  },

  foot: { line: "Keine Cookies, kein Tracking.", license: "Lizenz (auf Englisch)", changes: "Neuigkeiten (auf Englisch)", security: "Sicherheit (auf Englisch)" },
};
