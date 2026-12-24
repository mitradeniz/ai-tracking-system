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
  nav: { how: "How it works", phone: "On your phone", computers: "Several computers", questions: "Questions", contact: "Setup" },

  shareAlt: "The logo, the words Leave the desk. Keep the swarm., and the phone app with a question and its answers as buttons",

  hero: {
    head: "Leave the desk. Keep the swarm.",
    text: "AI Tracking System runs many AI coding chats side by side on your own computer. The cloud version puts them in your pocket: an Android app shows what waits for you and takes your answer.",
    contact: "Get in touch for setup",
    source: "See it on GitHub",
    logoAlt: "The logo: the Eye of Ra and .ai, sprayed in white; the a is a circled A",
  },

  what: {
    head: "One plan, many chats, one board",
    steps: [
      ["Write the plan", "The tasks, which chat takes each, and what waits for what. An AI can write it with you, and you see all of it before anything is saved."],
      ["Let the chats work", "With automatic dispatch, free chats start what is ready, several at once. Each works in your repository, in a session of its own, and reports back."],
      ["Answer from your phone", "A chat that needs a decision asks. Its question is on your phone with the options as buttons: tap one, and the chat goes on."],
    ],
    imageAlt: "The desktop app: one lane for each chat, with the tasks that run, wait and need you",
    items: [
      ["A board that knows what's next", "A task unlocks when everything it depends on is done and its chat is free. Every other task says why it waits."],
      ["Chats that run themselves", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek or any command, with your own sign-in."],
      ["Ra, the manager", "An AI of your choice answers, approves and re-plans while you are away. Write to a chat yourself, and its task is yours until you hand it back."],
      ["Problems in plain words", "What failed, was skipped or needs you, with a prompt that fixes it and buttons for decisions."],
    ],
    local: "The desktop app runs on macOS, Windows and Linux.",
    localLink: "Get the desktop app on GitHub",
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

  contact: {
    head: "Get in touch for setup",
    text: "The cloud version is in no app store. For download and setup, write to:",
    placeholder: "The contact address comes here",
    write: "Say which computers and which phone you have, and whether you have a server and a domain name.",
    stepsHead: "What the setup consists of",
    steps: ["The hub goes onto your server, with one script.", "The phone app is built, signed with a key of your own and put on the phone by cable.", "You type each device's code once, at the computer."],
    needHead: "What you need",
    need: ["The desktop app on your computer", "A phone with Android 12 or newer, and a cable", "A server with Ubuntu 24.04 and 1 GB of memory, and a domain name for the hub"],
    guide: "You can also do it yourself:",
    guideLink: "every step is in the guide",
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
  nav: { how: "Nasıl çalışır", phone: "Telefonunda", computers: "Birden çok bilgisayar", questions: "Sorular", contact: "Kurulum" },

  shareAlt: "Logo, Masadan kalk. Sürü sende kalsın. sözleri ve bir soruyla yanıt düğmelerini gösteren telefon uygulaması",

  hero: {
    head: "Masadan kalk. Sürü sende kalsın.",
    text: "AI Tracking System, birçok yapay zekâ kod sohbetini kendi bilgisayarında yan yana çalıştırır. Bulut sürümü onları cebine koyar: bir Android uygulaması seni neyin beklediğini gösterir ve yanıtını alır.",
    contact: "Kurulum için iletişime geç",
    source: "GitHub'da gör",
    logoAlt: "Logo: beyaz spreyle Ra'nın Gözü ve .ai; a harfi daire içinde A",
  },

  what: {
    head: "Tek plan, çok sohbet, tek pano",
    steps: [
      ["Planı yaz", "Görevler, her birini hangi sohbetin alacağı ve neyin neyi beklediği. Planı bir yapay zekâ seninle birlikte yazabilir; kaydetmeden önce hepsini görürsün."],
      ["Sohbetler çalışsın", "Otomatik dağıtımla, boşta olan sohbetler hazır görevlere kendileri başlar, birkaçı aynı anda. Her biri senin deponda, kendi oturumunda çalışır ve geri bildirir."],
      ["Telefondan yanıtla", "Karar gereken yerde sohbet sorar. Sorusu, düğme olarak seçenekleriyle telefonundadır: birine dokunursun, sohbet devam eder."],
    ],
    imageAlt: "Masaüstü uygulaması: her sohbet için bir şerit; çalışan, bekleyen ve seni bekleyen görevler",
    items: [
      ["Sırada ne olduğunu bilen pano", "Bir görev, bağlı olduğu her şey bitince ve sohbeti boştayken açılır. Diğer her görev neden beklediğini söyler."],
      ["Kendi kendine çalışan sohbetler", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek ya da herhangi bir komut; kendi hesabınla."],
      ["Ra, yönetici", "Seçtiğin bir yapay zekâ sen yokken yanıtlar, onaylar, yeniden planlar. Bir sohbete kendin yazınca görevi, geri bırakana kadar sende kalır."],
      ["Anlaşılır sorunlar", "Başarısız olan, atlanan ya da seni bekleyen; çözen promptuyla ve kararlar için düğmelerle."],
    ],
    local: "Masaüstü uygulaması macOS, Windows ve Linux'ta çalışır.",
    localLink: "Masaüstü uygulamasını GitHub'dan al",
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

  contact: {
    head: "Kurulum için iletişime geç",
    text: "Bulut sürümü hiçbir uygulama mağazasında yok. İndirme ve kurulum için şu adrese yaz:",
    placeholder: "İletişim adresi buraya gelecek",
    write: "Hangi bilgisayarların ve hangi telefonun olduğunu, bir sunucun ve alan adın olup olmadığını yaz.",
    stepsHead: "Kurulumda ne yapılır",
    steps: ["Hub, tek bir betikle sunucuna kurulur.", "Telefon uygulaması derlenir, sana ait bir anahtarla imzalanır ve kabloyla telefona yüklenir.", "Her cihazın kodunu bilgisayarda bir kez yazarsın."],
    needHead: "Gerekenler",
    need: ["Bilgisayarında masaüstü uygulaması", "Android 12 ya da yenisi yüklü bir telefon ve bir kablo", "Hub için Ubuntu 24.04 yüklü, 1 GB bellekli bir sunucu ve bir alan adı"],
    guide: "Kendin de yapabilirsin:",
    guideLink: "her adım kılavuzda (İngilizce)",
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
