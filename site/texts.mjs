/**
 * Every word of the site, in both languages, with the same keys. It says what README.md says: change them together.
 * No prices, and nothing the product does not do yet.
 */

export const en = {
  lang: "en",
  other: { label: "Türkçe", lang: "tr" },
  title: "AI Tracking System: your AI coding chats, on your phone",
  description: "Run many AI coding chats side by side on your own computer. The cloud version shows what waits for you on your phone and takes your answer, over a hub that cannot read it.",
  skip: "Skip to the content",
  nav: { what: "What it is for", play: "Try it", phone: "On your phone", needs: "Requirements", questions: "Questions", setup: "Setup" },
  stop: ["Stop everything", "Go on"],

  shareAlt: "The logo, the words Leave the desk. Keep the swarm., and the phone app with a question and its answers as buttons",

  hero: {
    head: "Leave the desk. Keep the swarm.",
    text: "AI Tracking System runs many AI coding chats side by side on your own computer. The cloud version puts them in your pocket: an Android app shows what waits for you and takes your answer.",
    setup: "How to set it up",
    source: "See it on GitHub",
    logoAlt: "The logo: the Eye of Ra and .ai, sprayed in white; the a is a circled A",
  },

  manifesto: {
    head: "Manifesto",
    lines: [
      ["No masters. Just agents.", "Every chat runs in its own session. You write the plan, not the orders."],
      ["Follow the green task.", "Green: everything it waits for is done and its chat is free. Send it."],
      ["The board knows.", "Every task says why it waits. Every problem comes with its fix."],
      ["Sleep. Ra keeps watch.", "An AI of your choice answers, approves and re-plans while you are away."],
      ["You speak, Ra goes quiet.", "Write to a chat yourself, and its task is yours until you hand it back."],
      ["127.0.0.1 by default.", "No account. No telemetry. The plan is a file you commit."],
    ],
  },

  what: {
    head: "What it is for",
    text: "One AI chat is a conversation. Six of them are a mess of windows: who waits for whom, who asked something an hour ago, what is done? This app keeps them on one plan and one board, and tells you the one thing that needs you.",
    steps: [
      ["Write the plan", "The tasks, which chat takes each, and what waits for what. An AI can write it with you, and you see all of it before anything is saved."],
      ["Let the chats work", "With automatic dispatch, free chats start what is ready, several at once. Each works in your repository, in a session of its own, and reports back."],
      ["Answer from your phone", "A chat that needs a decision asks. Its question is on your phone with the options as buttons: tap one, and the chat goes on."],
    ],
  },

  play: {
    head: "Run a swarm",
    text: "Six tasks, three chats. The lit tasks are ready: send them. One chat will ask you something. Or hand it all to Ra and see what is still left to you.",
    note: "A replay on this page: no AI runs here, and nothing is sent.",
    lanes: ["Claude A", "Codex A", "Codex B"],
    tasks: [
      { id: "T-01", lane: 0, title: "Agree on the signup API", waits: [], steps: ["reads the plan", "writes the contract", "checks the contract"] },
      { id: "T-02", lane: 1, title: "Build the landing page", waits: ["T-01"], steps: ["reads the contract", "builds the form", "runs the tests"] },
      { id: "T-03", lane: 0, title: "Write the signup backend", waits: ["T-01"], steps: ["writes the endpoint", "sets the limit", "runs the tests"], ask: ["What should the signup limit count?", "Address and e-mail", "Address only"] },
      { id: "T-04", lane: 2, title: "Write the page's words", waits: [], steps: ["reads the plan", "writes both languages", "checks the length"] },
      { id: "T-05", lane: 1, title: "Connect the form", waits: ["T-02", "T-03"], steps: ["takes out the mock", "calls the real API", "runs the tests"] },
      { id: "T-06", lane: 2, title: "Publish the page", waits: ["T-04", "T-05"], steps: ["builds the page", "waits for your word", "publishes it"], ask: ["Everything is green. Publish the page?", "Publish", "Look once more first"], yours: true },
    ],
    states: { wait: "waits for", ready: "ready · send", lane: "ready · its chat is busy", ask: "asks you", done: "done", idle: "free", busy: "at work" },
    hand: "Your phone",
    calm: "Nothing waits for you.",
    raSees: "Ra looks at it…",
    yours: "This one is yours. Ra does not publish.",
    looked: "You looked. Publish now?",
    ra: "Hand over to Ra",
    again: "Again",
    sent: "sent to", answered: "you answered:", raAnswered: "Ra answered:", finished: "done:", end: "The plan is done. You decided:",
  },

  can: {
    head: "What you can do with it",
    imageAlt: "The desktop app: one lane for each chat, with the tasks that run, wait and need you",
    items: [
      ["Run chats side by side", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek or any command, with your own sign-in. Chats you run by hand fit in too."],
      ["Have a plan written", "By an AI on your computer, by any other with copy and paste, or by you. Edit tasks, prompts and what waits for what in the app."],
      ["See what is next", "A task unlocks when everything it depends on is done and its chat is free. Every other task says why it waits."],
      ["Leave it running overnight", "Ra, the manager, is an AI you choose. It answers chats, reviews work and sends failed tasks again."],
      ["Fix what broke", "What failed or was skipped is told in plain words, with a prompt that fixes it and buttons for decisions."],
      ["Outlast usage limits", "A chat that used up its plan waits for the reset, and then goes on by itself."],
      ["Set how far a chat may go", "Only read, edit files, or full access. A refused step comes to you with its risk, to allow or not."],
      ["Keep it above everything", "A small window stays on top of your editor: who does what, and one click to act."],
      ["Know what a run took", "Time, tool calls, tokens and how full the conversation is, while it runs."],
    ],
  },

  phone: {
    head: "On your phone",
    text: "Four screens of the Android app, with an example project.",
    screens: [
      ["What waits for you", "The question, with its options as buttons. The recommended one is filled.", "The phone app: the eye, one task waits, its question with two answers as buttons"],
      ["Every task", "Why it waits and what its chat wrote last. Write to it, look at it later, or stop it.", "A task on the phone: its question, why it waits, what the chat wrote, a field to write to it"],
      ["Every project", "Its board: what waits for you, what runs, what is next.", "A project's board on the phone: what waits for you, what is running, what is next"],
      ["The manager", "The same conversation as at the desk, with images from the camera or your photos.", "The conversation with the manager on the phone"],
    ],
    more: [
      ["Notifications", "While the app is closed, if you want them. The lock screen says only that something waits."],
      ["Stop everything", "One button, on every computer that can be reached."],
      ["Your finger for risky things", "Giving a chat a right from the phone needs a second key that asks for your fingerprint each time. In the next version that key also changes how much a chat may do, once you allow it at the computer."],
    ],
  },

  computers: {
    head: "Several computers, one project",
    text: "Open the project on a second computer too, and both work on it, over the same hub.",
    items: [
      ["One plan.", "A task you add or change on one is changed on the other, also when that one was off. If both changed the same thing, you see both versions and choose."],
      ["One board.", "Each task says on which computer its chat works. What is finished on one is finished on all."],
      ["Work goes where there is room.", "With automatic dispatch, a ready task goes to the other computer when its chat is not set up here, has reached its usage limit, or enough chats run. That computer decides by its own settings."],
      ["Answer from any of them.", "What a chat asks shows on your other computers, and the manager answers the plain questions. A right is given at the computer the chat runs on."],
    ],
    note: "This comes with the next version. It was tried with two copies of the app on one Mac and a real hub, not yet with two Macs.",
    imageAlt: "Two lanes of the board: Claude A works on a MacBook Air and its task needs you, with its question; Codex A works on this computer",
    caption: "Claude A runs on the MacBook Air and asks. Codex A runs on this computer.",
  },

  way: {
    head: "The hub in the middle cannot read it",
    text: "Between your computers and your phone is the hub, a small server of your own. It passes on what is encrypted for the devices you approved. The chats never run there.",
    message: "What should the signup limit count?",
    computer: ["Your computer", "The chats and the manager work here."],
    hub: ["The hub", "It passes this on."],
    phone: ["Your phone", "You read it and answer."],
    type: "Write something here",
    live: "Encrypted in your browser as you type, with AES-256-GCM, and sent nowhere. The app uses the same cipher, with keys that only your devices have.",
    noiseLabel: "Unreadable characters",
  },

  security: {
    head: "Security in short",
    items: [
      ["The hub cannot read", "your tasks, conversations, images or commands. They are encrypted for the devices you approved."],
      ["The hub cannot give orders.", "Your computer does only what a device it trusts has signed. Trust comes from a code that you type."],
      ["A lost phone", "is taken out on the computer. What is written afterwards is closed to it."],
      ["What the hub does see:", "device names, project ids, when and how much is sent, and from which address."],
      ["What this does not stop:", "a chat with full access runs as you, and could take your computer's keys."],
      ["How far to trust it:", "no security expert has reviewed it. A separate AI chat did, in four rounds in December 2026. What it rated critical, high or medium is closed; some small points are still open. It has not seen what is newer, such as several computers on one project."],
    ],
    link: "Read all of it on GitHub",
    imageAlt: "The desktop app's Cloud settings: this computer's code, the field to approve a device, and an approved computer and phone",
    caption: "You decide which device is in: Settings → Cloud in the desktop app.",
  },

  needs: {
    head: "Where it runs",
    text: "One computer is enough. The phone and further computers are optional, and only they need a server.",
    columns: ["System", "What it does there", "What it needs"],
    rows: [
      ["macOS", "The desktop app, with everything: installs with a double-click, updates itself, opens chats in Terminal windows.", "macOS 13 or newer"],
      ["Windows", "The desktop app. You build the installer (.exe) from the source; it is not code-signed. No one-click update and no Terminal windows for chats yet.", "Windows 10 or newer"],
      ["Linux", "The desktop app, as an .AppImage that you build from the source. No one-click update and no Terminal windows for chats yet.", "A 64-bit desktop"],
      ["Android", "The phone app: questions, tasks, the manager, notifications. You build it and put it on the phone by cable.", "Android 12 or newer"],
      ["Your server", "The hub, for the phone and further computers. It passes on what it cannot read.", "Ubuntu 24.04, 1 GB of memory, a domain name"],
      ["iPhone", "There is no app for it.", "Not yet"],
    ],
    alsoHead: "Also on your computer",
    also: [
      ["To build the app", "Node.js 22.12 or newer, and git. The installed app does not need Node.js."],
      ["For chats that run by themselves", "At least one AI tool of the list above, signed in with your own account. Without one, chats work by copy and paste."],
      ["To build the phone app", "A Mac or Linux terminal, JDK 17 or newer and the Android SDK with platform 37.1."],
    ],
    link: "Install the desktop app",
  },

  state: {
    head: "Where it stands",
    tried: ["Tried", "On a phone with Android 12 and a real server: pairing, answering, writing to the manager with an image, stopping, changing networks, notifications with the phone locked, giving a permission with the fingerprint."],
    untried: ["Not tried yet", "Two real Macs on one project. A Windows or Linux computer on the hub, beyond the automatic tests. The phone app with a screen reader. The signed release of the phone app with a real hub and on a real phone."],
    next: ["In the next version", "Several computers on one project, and changing how much a chat may do from the phone. Both are written and not in version 0.3.0."],
    missing: ["Not there yet", "An iPhone app. A desktop app to download ready-made: you build it from the source, on a Mac with a double-click."],
  },

  faq: {
    head: "Questions",
    items: [
      ["Does it bring its own AI?", "No. It starts the AI tools on your computer, such as Claude Code or Codex, with your own sign-in and plan. A chat that you run by hand works too, with copy and paste."],
      ["Do I need the cloud version?", "Not on one computer. The desktop app works there without a hub, a phone or an account. The hub is for the phone and for further computers."],
      ["Does my code go to the hub?", "Your repository does not. The plan, the board, questions, answers and images do, encrypted for your devices; a chat may quote code in what it writes. The AI tools talk to their own providers, as they do without this app."],
      ["Does my computer have to stay on?", "Yes, the chats and the manager work there. While it is off, the phone shows when it was last seen and the last board, and sends nothing."],
      ["What if the hub is down?", "The chats on your computers go on. The phone and the other computers get what they missed when the hub is back."],
      ["What does the manager leave to me?", "Spending money, accounts, legal terms, publishing and deleting."],
      ["May I use it at work?", "Yes, and for your clients. You may read, change and share it, but not offer it to others as a commercial product that competes with this one. What counts is the text of the license."],
    ],
  },

  term: {
    head: "Talk to it",
    text: "A terminal, as it should be: it answers, and it keeps nothing.",
    label: "Type a command",
    hello: "you are root. type help, or press one below.",
    unknown: "no such command. there are no orders here either. try help.",
    chips: ["help", "manifesto", "needs", "ra", "sudo"],
    replies: {
      help: "manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear",
      whoami: "root. you wrote the plan.",
      sudo: "no masters. you never needed it.",
      ra: "ra blinked. it saw you.",
      stop: "everything stopped. type stop again to go on.",
      go: "everything goes on.",
      play: "follow the lit task.",
      hub: "type there. see what the hub gets.",
      guide: "every step is written down.",
      lang: "türkçe konuşalım.",
    },
  },

  setup: {
    head: "Set it up yourself",
    text: "The cloud version is in no app store: you run your own hub and build the phone app yourself. The guide goes through every step.",
    guideLink: "Open the setup guide",
    stepsHead: "What the setup consists of",
    steps: ["The hub goes onto your server, with one script.", "The phone app is built, signed with a key of your own and put on the phone by cable.", "You type each device's code once, at the computer."],
    needHead: "What you need",
    need: ["The desktop app on your computer", "A phone with Android 12 or newer, and a cable", "A server with Ubuntu 24.04 and 1 GB of memory, and a domain name for the hub"],
    source: "The source of the desktop app, the hub and the phone app is on GitHub, with its guides, under the Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Open the repository",
  },

  foot: { line: "No cookies, no tracking.", license: "License", changes: "What is new", security: "Security" },
};

export const tr = {
  lang: "tr",
  other: { label: "English", lang: "en" },
  title: "AI Tracking System: yapay zekâ kod sohbetlerin telefonunda",
  description: "Birçok yapay zekâ kod sohbetini kendi bilgisayarında yan yana çalıştır. Bulut sürümü seni neyin beklediğini telefonunda gösterir ve yanıtını alır; aradaki hub okuyamaz.",
  skip: "İçeriğe geç",
  nav: { what: "Ne işe yarar", play: "Dene", phone: "Telefonunda", needs: "Gereksinimler", questions: "Sorular", setup: "Kurulum" },
  stop: ["Hepsini durdur", "Devam et"],

  shareAlt: "Logo, Masadan kalk. Sürü sende kalsın. sözleri ve bir soruyla yanıt düğmelerini gösteren telefon uygulaması",

  hero: {
    head: "Masadan kalk. Sürü sende kalsın.",
    text: "AI Tracking System, birçok yapay zekâ kod sohbetini kendi bilgisayarında yan yana çalıştırır. Bulut sürümü onları cebine koyar: bir Android uygulaması seni neyin beklediğini gösterir ve yanıtını alır.",
    setup: "Nasıl kurulur",
    source: "GitHub'da gör",
    logoAlt: "Logo: beyaz spreyle Ra'nın Gözü ve .ai; a harfi daire içinde A",
  },

  manifesto: {
    head: "Manifesto",
    lines: [
      ["Efendi yok. Sadece ajanlar.", "Her sohbet kendi oturumunda çalışır. Sen emir değil plan yazarsın."],
      ["Yeşil görevi takip et.", "Yeşil: beklediği her şey bitti ve sohbeti boşta. Gönder."],
      ["Pano bilir.", "Her görev neden beklediğini söyler. Her sorun çözümüyle gelir."],
      ["Sen uyu. Ra nöbette.", "Seçtiğin bir yapay zekâ sen yokken yanıtlar, onaylar, yeniden planlar."],
      ["Sen konuşunca Ra susar.", "Bir sohbete kendin yazınca görevi sende, sen geri bırakana kadar."],
      ["Varsayılan 127.0.0.1.", "Hesap yok. Telemetri yok. Plan, commit'lediğin bir dosya."],
    ],
  },

  what: {
    head: "Ne işe yarar",
    text: "Tek bir yapay zekâ sohbeti konuşmadır. Altısı birden pencere yığınıdır: kim kimi bekliyor, bir saat önce kim ne sordu, ne bitti? Bu uygulama hepsini tek planda ve tek panoda tutar, sana yalnız seni bekleyen işi söyler.",
    steps: [
      ["Planı yaz", "Görevler, her birini hangi sohbetin alacağı ve neyin neyi beklediği. Planı bir yapay zekâ seninle birlikte yazabilir; kaydetmeden önce hepsini görürsün."],
      ["Sohbetleri çalıştır", "Otomatik dağıtım açıkken boştaki sohbetler hazır olanı alır, aynı anda birkaçı birden. Her biri senin deponda, kendi oturumunda çalışır ve sonucunu bildirir."],
      ["Telefonundan yanıtla", "Karar bekleyen sohbet sorar. Sorusu, seçenekleri düğme olarak telefonundadır: birine dokun, sohbet devam etsin."],
    ],
  },

  play: {
    head: "Sürüyü sen yönet",
    text: "Altı görev, üç sohbet. Yanan görevler hazır: gönder. Sohbetlerden biri sana bir şey soracak. İstersen hepsini Ra'ya bırak ve geriye sana ne kaldığını gör.",
    note: "Bu sayfadaki bir canlandırma: burada yapay zekâ çalışmaz, hiçbir yere bir şey gönderilmez.",
    lanes: ["Claude A", "Codex A", "Codex B"],
    tasks: [
      { id: "T-01", lane: 0, title: "Kayıt API'sinde anlaş", waits: [], steps: ["planı okuyor", "sözleşmeyi yazıyor", "sözleşmeyi denetliyor"] },
      { id: "T-02", lane: 1, title: "Tanıtım sayfasını yap", waits: ["T-01"], steps: ["sözleşmeyi okuyor", "formu yapıyor", "testleri çalıştırıyor"] },
      { id: "T-03", lane: 0, title: "Kayıt sunucusunu yaz", waits: ["T-01"], steps: ["uç noktayı yazıyor", "sınırı koyuyor", "testleri çalıştırıyor"], ask: ["Kayıt sınırı neyi saysın?", "Adres ve e-posta", "Yalnız adres"] },
      { id: "T-04", lane: 2, title: "Sayfanın metnini yaz", waits: [], steps: ["planı okuyor", "iki dilde yazıyor", "uzunluğa bakıyor"] },
      { id: "T-05", lane: 1, title: "Formu bağla", waits: ["T-02", "T-03"], steps: ["sahte veriyi çıkarıyor", "gerçek API'yi çağırıyor", "testleri çalıştırıyor"] },
      { id: "T-06", lane: 2, title: "Sayfayı yayınla", waits: ["T-04", "T-05"], steps: ["sayfayı derliyor", "sözünü bekliyor", "yayınlıyor"], ask: ["Her şey yeşil. Sayfa yayınlansın mı?", "Yayınla", "Önce bir daha bakayım"], yours: true },
    ],
    states: { wait: "bekliyor:", ready: "hazır · gönder", lane: "hazır · sohbeti meşgul", ask: "sana soruyor", done: "bitti", idle: "boşta", busy: "çalışıyor" },
    hand: "Telefonun",
    calm: "Seni bekleyen bir şey yok.",
    raSees: "Ra bakıyor…",
    yours: "Bu senin kararın. Ra yayınlamaz.",
    looked: "Baktın. Şimdi yayınlansın mı?",
    ra: "Ra'ya bırak",
    again: "Baştan",
    sent: "gönderildi:", answered: "sen yanıtladın:", raAnswered: "Ra yanıtladı:", finished: "bitti:", end: "Plan bitti. Senin verdiğin karar sayısı:",
  },

  can: {
    head: "Neler yapabilirsin",
    imageAlt: "Masaüstü uygulaması: her sohbet için bir şerit; çalışan, bekleyen ve seni bekleyen görevler",
    items: [
      ["Sohbetleri yan yana çalıştır", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek ya da herhangi bir komut; kendi girişinle. Elle yürüttüğün sohbetler de katılır."],
      ["Planı yazdır", "Bilgisayarındaki bir yapay zekâya, kopyala yapıştırla bir başkasına ya da kendin yaz. Görevleri, promptları ve neyin neyi beklediğini uygulamada düzenle."],
      ["Sırada ne var, gör", "Bir görev, bağlı olduğu her şey bitince ve sohbeti boşalınca açılır. Diğer her görev neden beklediğini söyler."],
      ["Geceye bırak", "Yönetici Ra, seçtiğin bir yapay zekâdır. Sohbetleri yanıtlar, işi inceler, başarısız görevi yeniden gönderir."],
      ["Bozulanı düzelt", "Başarısız olan ya da atlanan iş düz sözlerle anlatılır; çözüm promptu ve kararlar için düğmelerle gelir."],
      ["Sınır dolunca kaldığı yerden sürsün", "Planının sınırına gelen sohbet, sınır sıfırlanınca kendiliğinden devam eder."],
      ["Sohbetin nereye kadar gideceğini seç", "Yalnız okuma, dosya düzenleme ya da tam erişim. Reddedilen adım, riskiyle birlikte sana gelir."],
      ["Her şeyin üstünde tut", "Küçük bir pencere düzenleyicinin üstünde durur: kim ne yapıyor, tek tıkla karar."],
      ["Ne harcadığını bil", "Süre, araç çağrıları, tokenlar ve konuşmanın ne kadar dolduğu; daha çalışırken."],
    ],
  },

  phone: {
    head: "Telefonunda",
    text: "Android uygulamasının dört ekranı, örnek bir projeyle. Bu sayfadaki görüntüler İngilizce; iki uygulamanın da Türkçesi var.",
    screens: [
      ["Seni bekleyenler", "Soru ve düğme olarak seçenekleri. Önerilen, dolu renkte.", "Telefon uygulaması: göz, bekleyen bir görev, sorusu ve düğme olarak iki yanıtı"],
      ["Her görev", "Neden beklediği ve sohbetinin son yazdığı. Ona yaz, sonra bak ya da durdur.", "Telefonda bir görev: sorusu, neden beklediği, sohbetin yazdığı ve ona yazma alanı"],
      ["Her proje", "Panosu: seni ne bekliyor, ne çalışıyor, sırada ne var.", "Telefonda bir projenin panosu: seni bekleyen, çalışan ve sıradaki görevler"],
      ["Yönetici", "Masadaki konuşmanın aynısı; kameradan ya da fotoğraflarından görselle.", "Telefonda yöneticiyle konuşma"],
    ],
    more: [
      ["Bildirimler", "İstersen, uygulama kapalıyken. Kilit ekranı yalnız bir şeyin beklediğini söyler."],
      ["Her şeyi durdur", "Tek düğme, ulaşılabilen bütün bilgisayarlarda."],
      ["Riskli işler için parmağın", "Telefondan bir sohbete izin vermek, her seferinde parmak izini isteyen ikinci bir anahtar ister. Bir sonraki sürümde, bilgisayarda izin verirsen, aynı anahtar bir sohbetin neler yapabileceğini de değiştirir."],
    ],
  },

  computers: {
    head: "Birden çok bilgisayar, tek proje",
    text: "Projeyi ikinci bir bilgisayarda da aç: ikisi, aynı hub üzerinden birlikte çalışır.",
    items: [
      ["Tek plan.", "Birinde eklediğin ya da değiştirdiğin görev ötekinde de değişir, o sırada kapalı olsa bile. İkisi aynı şeyi değiştirdiyse iki hâlini de görür, sen seçersin."],
      ["Tek pano.", "Her görev, sohbetinin hangi bilgisayarda çalıştığını söyler. Birinde biten görev hepsinde biter."],
      ["İş, yer olan bilgisayara gider.", "Otomatik dağıtımla, sohbeti burada kurulu değilse, kullanım sınırı dolduysa ya da yeterince sohbet çalışıyorsa hazır görev öteki bilgisayara gider. Orada neyin yapılacağına o bilgisayarın kendi ayarları karar verir."],
      ["Hangisindeysen oradan yanıtla.", "Bir sohbetin sorusu öteki bilgisayarlarında da görünür; düz soruları yönetici yanıtlar. İzin ise sohbetin çalıştığı bilgisayarda verilir."],
    ],
    note: "Bu, bir sonraki sürümle geliyor. Tek bir Mac'te uygulamanın iki kopyası ve gerçek bir hub ile denendi; iki ayrı Mac'le henüz denenmedi.",
    imageAlt: "Panodan iki şerit: Claude A bir MacBook Air'de çalışıyor, görevi sorusuyla birlikte seni bekliyor; Codex A bu bilgisayarda çalışıyor",
    caption: "Claude A, MacBook Air'de çalışıyor ve soruyor. Codex A bu bilgisayarda çalışıyor.",
  },

  way: {
    head: "Aradaki hub okuyamaz",
    text: "Bilgisayarlarınla telefonun arasında hub durur: sana ait küçük bir sunucu. Onayladığın cihazlar için şifrelenmiş olanı iletir. Sohbetler asla orada çalışmaz.",
    message: "Kayıt sınırı neyi saysın?",
    computer: ["Bilgisayarın", "Sohbetler ve yönetici burada çalışır."],
    hub: ["Hub", "Bunu iletir."],
    phone: ["Telefonun", "Okur ve yanıtlarsın."],
    type: "Buraya bir şey yaz",
    live: "Sen yazdıkça tarayıcında AES-256-GCM ile şifreleniyor ve hiçbir yere gönderilmiyor. Uygulama da aynı şifrelemeyi, anahtarları yalnız cihazlarında olacak biçimde kullanır.",
    noiseLabel: "Okunamayan karakterler",
  },

  security: {
    head: "Kısaca güvenlik",
    items: [
      ["Hub okuyamaz.", "Görevlerin, konuşmaların, görsellerin ve komutların onayladığın cihazlar için şifrelenir."],
      ["Hub emir veremez.", "Bilgisayarın yalnız güvendiği bir cihazın imzaladığını yapar. Güven, senin yazdığın bir koddan gelir."],
      ["Kaybolan telefon", "bilgisayardan çıkarılır. Sonradan yazılanlar ona kapalıdır."],
      ["Hub'ın gördükleri:", "cihaz adları, proje kimlikleri, ne zaman, ne kadar ve hangi adresten gönderildiği."],
      ["Bunun engellemediği:", "tam erişimli bir sohbet senin adına çalışır ve bilgisayarının anahtarlarını alabilir."],
      ["Ne kadar güvenmeli:", "kodu bir güvenlik uzmanı incelemedi. Ayrı bir yapay zekâ sohbeti Aralık 2026'da dört turda inceledi. Kritik, yüksek ya da orta önemde bulduklarının hepsi kapatıldı; birkaç küçük nokta hâlâ açık. Daha yeni olanı, örneğin tek projede birden çok bilgisayarı, henüz görmedi."],
    ],
    link: "Tamamını GitHub'da oku (İngilizce)",
    imageAlt: "Masaüstü uygulamasının Bulut ayarları: bu bilgisayarın kodu, cihaz onaylama alanı, onaylanmış bir bilgisayar ve telefon",
    caption: "Hangi cihazın içeride olduğuna sen karar verirsin: masaüstü uygulamasında Ayarlar → Bulut.",
  },

  needs: {
    head: "Nerede çalışır",
    text: "Tek bir bilgisayar yeter. Telefon ve başka bilgisayarlar isteğe bağlı; yalnız onlar için bir sunucu gerekir.",
    columns: ["Sistem", "Orada ne yapar", "Ne ister"],
    rows: [
      ["macOS", "Masaüstü uygulaması, her şeyiyle: çift tıklamayla kurulur, kendini günceller, sohbetleri Terminal pencerelerinde açar.", "macOS 13 ya da yenisi"],
      ["Windows", "Masaüstü uygulaması. Kurulum dosyasını (.exe) kaynağından sen derlersin; kod imzalı değildir. Tek tıkla güncelleme ve sohbetler için Terminal penceresi henüz yok.", "Windows 10 ya da yenisi"],
      ["Linux", "Masaüstü uygulaması; kaynağından derlediğin bir .AppImage. Tek tıkla güncelleme ve sohbetler için Terminal penceresi henüz yok.", "64 bit masaüstü"],
      ["Android", "Telefon uygulaması: sorular, görevler, yönetici, bildirimler. Sen derler ve kabloyla telefona yüklersin.", "Android 12 ya da yenisi"],
      ["Senin sunucun", "Hub; telefon ve başka bilgisayarlar için. Okuyamadığını iletir.", "Ubuntu 24.04, 1 GB bellek, bir alan adı"],
      ["iPhone", "Uygulaması yok.", "Henüz yok"],
    ],
    alsoHead: "Bilgisayarında ayrıca",
    also: [
      ["Uygulamayı derlemek için", "Node.js 22.12 ya da yenisi ve git. Kurulan uygulamanın Node.js'e ihtiyacı yok."],
      ["Kendi kendine çalışan sohbetler için", "Yukarıda sayılan yapay zekâ araçlarından en az biri, kendi hesabınla oturum açılmış. Yoksa sohbetler kopyala yapıştırla çalışır."],
      ["Telefon uygulamasını derlemek için", "Mac ya da Linux terminali, JDK 17 ya da yenisi ve 37.1 platformuyla Android SDK."],
    ],
    link: "Masaüstü uygulamasını kur",
  },

  state: {
    head: "Ne durumda",
    tried: ["Denendi", "Android 12'li bir telefon ve gerçek bir sunucuyla: eşleştirme, yanıtlama, yöneticiye görselle yazma, durdurma, ağ değiştirme, telefon kilitliyken bildirim, parmak iziyle izin verme."],
    untried: ["Henüz denenmedi", "Tek projede iki gerçek Mac. Hub'a bağlı Windows ya da Linux bilgisayar (otomatik testler dışında). Telefon uygulamasının ekran okuyucuyla kullanımı. Telefon uygulamasının imzalı sürümünün gerçek bir hub ile ve gerçek bir telefonda kullanımı."],
    next: ["Bir sonraki sürümde", "Tek projede birden çok bilgisayar ve bir sohbetin neler yapabileceğini telefondan değiştirme. İkisi de yazıldı ama 0.3.0 sürümünde yok."],
    missing: ["Henüz yok", "iPhone uygulaması. Hazır indirilen masaüstü uygulaması: şimdilik kaynağından derlenir, Mac'te bir çift tıklamayla."],
  },

  faq: {
    head: "Sorular",
    items: [
      ["Kendi yapay zekâsı var mı?", "Hayır. Bilgisayarındaki yapay zekâ araçlarını, örneğin Claude Code ya da Codex'i, senin girişin ve planınla başlatır. Elle yürüttüğün bir sohbet de kopyala yapıştırla çalışır."],
      ["Bulut sürümü şart mı?", "Tek bilgisayarda değil. Masaüstü uygulaması orada hub, telefon ya da hesap olmadan çalışır. Hub, telefon ve başka bilgisayarlar içindir."],
      ["Kodum hub'a gider mi?", "Depon gitmez. Plan, pano, sorular, yanıtlar ve görseller cihazların için şifrelenmiş olarak geçer; bir sohbet yazdıklarında koddan alıntı yapabilir. Yapay zekâ araçları, bu uygulama olmadan da yaptıkları gibi kendi sağlayıcılarıyla konuşur."],
      ["Bilgisayarım açık mı kalmalı?", "Evet, sohbetler ve yönetici orada çalışır. Kapalıyken telefon en son ne zaman görüldüğünü ve son panoyu gösterir, hiçbir şey göndermez."],
      ["Hub kapanırsa ne olur?", "Bilgisayarlarındaki sohbetler devam eder. Telefon ve öteki bilgisayarlar, hub dönünce kaçırdıklarını alır."],
      ["Yönetici neyi bana bırakır?", "Para harcamayı, hesapları, yasal koşulları, yayınlamayı ve silmeyi."],
      ["İşte kullanabilir miyim?", "Evet, müşterilerin için de. Okuyabilir, değiştirebilir ve paylaşabilirsin; ama başkalarına bununla rekabet eden ticari bir ürün olarak sunamazsın. Geçerli olan lisansın metnidir."],
    ],
  },

  term: {
    head: "Onunla konuş",
    text: "Olması gerektiği gibi bir terminal: yanıtlar ve hiçbir şey saklamaz.",
    label: "Bir komut yaz",
    hello: "root sensin. help yaz ya da aşağıdakilerden birine bas.",
    unknown: "böyle bir komut yok. burada emir de yok. help yazmayı dene.",
    chips: ["help", "manifesto", "needs", "ra", "sudo"],
    replies: {
      help: "manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear",
      whoami: "root. planı sen yazdın.",
      sudo: "efendi yok. buna hiç ihtiyacın olmadı.",
      ra: "ra göz kırptı. seni gördü.",
      stop: "her şey durdu. devam için yeniden stop yaz.",
      go: "her şey devam ediyor.",
      play: "yanan görevi takip et.",
      hub: "oraya yaz. hub'ın ne gördüğüne bak.",
      guide: "her adımı yazılı.",
      lang: "let's speak english.",
    },
  },

  setup: {
    head: "Kendin kur",
    text: "Bulut sürümü hiçbir uygulama mağazasında yok: hub'ı kendi sunucunda çalıştırır, telefon uygulamasını kendin derlersin. Kılavuz her adımı anlatır.",
    guideLink: "Kurulum kılavuzunu aç (İngilizce)",
    stepsHead: "Kurulumda ne yapılır",
    steps: ["Hub, tek bir betikle sunucuna kurulur.", "Telefon uygulaması derlenir, sana ait bir anahtarla imzalanır ve kabloyla telefona yüklenir.", "Her cihazın kodunu bilgisayarda bir kez yazarsın."],
    needHead: "Gerekenler",
    need: ["Bilgisayarında masaüstü uygulaması", "Android 12 ya da yenisi yüklü bir telefon ve bir kablo", "Hub için Ubuntu 24.04 yüklü, 1 GB bellekli bir sunucu ve bir alan adı"],
    source: "Masaüstü uygulamasının, hub'ın ve telefon uygulamasının kaynak kodu, kılavuzlarıyla birlikte GitHub'da; lisansı Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Depoyu aç",
  },

  foot: { line: "Çerez yok, izleme yok.", license: "Lisans", changes: "Yenilikler (İngilizce)", security: "Güvenlik (İngilizce)" },
};

/** 404.html: one page for both languages, as nobody knows which one was asked for. */
export const lost = {
  title: "Not found · Bulunamadı",
  en: ["This page is not here.", "Go to the start page"],
  tr: ["Bu sayfa burada yok.", "Ana sayfaya git"],
};
