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
  nav: { phone: "On your phone", security: "Security", contact: "Setup" },

  hero: {
    head: "Leave the desk. Keep the swarm.",
    text: "AI Tracking System runs many AI coding chats side by side on your own computer. The cloud version puts them in your pocket: an Android app shows what waits for you and takes your answer.",
    contact: "Get in touch for setup",
    source: "See it on GitHub",
    logoAlt: "The logo: the Eye of Ra and .ai, sprayed in white; the a is a circled A",
  },

  what: {
    head: "One plan, many chats, one board",
    text: "You write the plan. Each chat gets its tasks, works in its own session in your repository and reports back. The board always knows what can go next.",
    imageAlt: "The desktop app: one lane for each chat, with the tasks that run, wait and need you",
    items: [
      ["A board that knows what's next", "A task unlocks when everything it depends on is done and its chat is free. Every other task says why it waits."],
      ["Chats that run themselves", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek or any command, with your own sign-in."],
      ["Ra, the manager", "An AI of your choice answers, approves and re-plans while you are away. Write to a chat yourself, and its task is yours until you hand it back."],
      ["Problems in plain words", "What failed, was skipped or needs you, with a prompt that fixes it and buttons for decisions."],
    ],
    local: "The desktop app runs on macOS, Windows and Linux, needs no account and works without the cloud version.",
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
      ["Your finger for risky things", "Giving a chat a right from the phone needs a second key that asks for your fingerprint each time."],
    ],
  },

  way: {
    head: "The hub in the middle cannot read it",
    text: "Between your computer and your phone is the hub, a small server of your own. It passes on what is encrypted for the devices you approved. The chats never run there.",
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
      ["How far to trust it:", "no security expert has reviewed it. A separate AI chat did, in four rounds in December 2026. What it rated critical, high or medium is closed; some small points are still open."],
    ],
    link: "Read all of it on GitHub",
    imageAlt: "The desktop app's Cloud settings: this computer's code, the field to approve a device, and an approved phone",
    caption: "You decide which device is in: Settings → Cloud in the desktop app.",
  },

  state: {
    head: "Where it stands",
    tried: ["Tried", "On a phone with Android 12 and a real server: pairing, answering, writing to the manager with an image, stopping, changing networks, notifications with the phone locked."],
    untried: ["Not tried yet", "A Windows or Linux computer on the hub, beyond the automatic tests. The phone app with a screen reader. The signed release of the phone app with a real hub and on a real phone."],
    missing: ["Not there yet", "An iPhone app. One plan shared by several computers: they see what happens to each other's tasks, but each has its own copy of the plan."],
  },

  contact: {
    head: "Get in touch for setup",
    text: "The cloud version is in no app store. For download and setup, write to:",
    placeholder: "The contact address comes here",
    needHead: "What you need",
    need: ["The desktop app on your computer", "A phone with Android 12 or newer", "A small server and a domain name for the hub"],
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
  nav: { phone: "Telefonunda", security: "Güvenlik", contact: "Kurulum" },

  hero: {
    head: "Masadan kalk. Sürü sende kalsın.",
    text: "AI Tracking System, birçok yapay zekâ kod sohbetini kendi bilgisayarında yan yana çalıştırır. Bulut sürümü onları cebine koyar: bir Android uygulaması seni neyin beklediğini gösterir ve yanıtını alır.",
    contact: "Kurulum için iletişime geç",
    source: "GitHub'da gör",
    logoAlt: "Logo: beyaz spreyle Ra'nın Gözü ve .ai; a harfi daire içinde A",
  },

  what: {
    head: "Tek plan, çok sohbet, tek pano",
    text: "Planı sen yazarsın. Her sohbet kendi görevlerini alır, senin deponda kendi oturumunda çalışır ve geri bildirir. Pano sırada ne olduğunu hep bilir.",
    imageAlt: "Masaüstü uygulaması: her sohbet için bir şerit; çalışan, bekleyen ve seni bekleyen görevler",
    items: [
      ["Sırada ne olduğunu bilen pano", "Bir görev, bağlı olduğu her şey bitince ve sohbeti boştayken açılır. Diğer her görev neden beklediğini söyler."],
      ["Kendi kendine çalışan sohbetler", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek ya da herhangi bir komut; kendi hesabınla."],
      ["Ra, yönetici", "Seçtiğin bir yapay zekâ sen yokken yanıtlar, onaylar, yeniden planlar. Bir sohbete kendin yazınca görevi, geri bırakana kadar sende kalır."],
      ["Anlaşılır sorunlar", "Başarısız olan, atlanan ya da seni bekleyen; çözen promptuyla ve kararlar için düğmelerle."],
    ],
    local: "Masaüstü uygulaması macOS, Windows ve Linux'ta çalışır, hesap istemez ve bulut sürümü olmadan da kullanılır.",
    localLink: "Masaüstü uygulamasını GitHub'dan al",
  },

  phone: {
    head: "Telefonunda",
    text: "Android uygulamasının dört ekranı, örnek bir projeyle. Görüntüler İngilizce; uygulamanın Türkçesi de var.",
    screens: [
      ["Seni bekleyenler", "Soru ve düğme olarak seçenekleri. Önerilen, dolu renkte.", "Telefon uygulaması: göz, bekleyen bir görev, sorusu ve düğme olarak iki yanıtı"],
      ["Her görev", "Neden beklediği ve sohbetinin son yazdığı. Ona yaz, sonra bak ya da durdur.", "Telefonda bir görev: sorusu, neden beklediği, sohbetin yazdığı ve ona yazma alanı"],
      ["Her proje", "Panosu: seni ne bekliyor, ne çalışıyor, sırada ne var.", "Telefonda bir projenin panosu: seni bekleyen, çalışan ve sıradaki görevler"],
      ["Yönetici", "Masadaki konuşmanın aynısı; kameradan ya da fotoğraflarından görselle.", "Telefonda yöneticiyle konuşma"],
    ],
    more: [
      ["Bildirimler", "İstersen, uygulama kapalıyken. Kilit ekranı yalnız bir şeyin beklediğini söyler."],
      ["Her şeyi durdur", "Tek düğme, ulaşılabilen bütün bilgisayarlarda."],
      ["Riskli işler için parmağın", "Telefondan bir sohbete izin vermek, her seferinde parmak izini isteyen ikinci bir anahtar ister."],
    ],
  },

  way: {
    head: "Aradaki hub okuyamaz",
    text: "Bilgisayarınla telefonun arasında hub durur: sana ait küçük bir sunucu. Onayladığın cihazlar için şifrelenmiş olanı iletir. Sohbetler asla orada çalışmaz.",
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
      ["Ne kadar güvenmeli:", "kodu bir güvenlik uzmanı incelemedi. Ayrı bir yapay zekâ sohbeti Aralık 2026'da dört turda inceledi. Kritik, yüksek ya da orta önemde bulduklarının hepsi kapatıldı; birkaç küçük nokta hâlâ açık."],
    ],
    link: "Tamamını GitHub'da oku (İngilizce)",
    imageAlt: "Masaüstü uygulamasının Bulut ayarları: bu bilgisayarın kodu, cihaz onaylama alanı ve onaylanmış bir telefon",
    caption: "Hangi cihazın içeride olduğuna sen karar verirsin: masaüstü uygulamasında Ayarlar → Bulut.",
  },

  state: {
    head: "Ne durumda",
    tried: ["Denendi", "Android 12'li bir telefon ve gerçek bir sunucuyla: eşleştirme, yanıtlama, yöneticiye görselle yazma, durdurma, ağ değiştirme, telefon kilitliyken bildirim."],
    untried: ["Henüz denenmedi", "Hub'a bağlı Windows ya da Linux bilgisayar (otomatik testler dışında). Telefon uygulamasının ekran okuyucuyla kullanımı. Telefon uygulamasının imzalı sürümünün gerçek bir hub ile ve gerçek bir telefonda kullanımı."],
    missing: ["Henüz yok", "iPhone uygulaması. Birden çok bilgisayarın paylaştığı tek plan: birbirlerinin görevlerine ne olduğunu görürler, ama her birinin kendi plan kopyası var."],
  },

  contact: {
    head: "Kurulum için iletişime geç",
    text: "Bulut sürümü hiçbir uygulama mağazasında yok. İndirme ve kurulum için şu adrese yaz:",
    placeholder: "İletişim adresi buraya gelecek",
    needHead: "Gerekenler",
    need: ["Bilgisayarında masaüstü uygulaması", "Android 12 ya da yenisi yüklü bir telefon", "Hub için küçük bir sunucu ve bir alan adı"],
    source: "Masaüstü uygulamasının, hub'ın ve telefon uygulamasının kaynak kodu, kılavuzlarıyla birlikte GitHub'da; lisansı Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Depoyu aç",
  },

  foot: { line: "Çerez yok, izleme yok.", license: "Lisans", changes: "Yenilikler (İngilizce)", security: "Güvenlik (İngilizce)" },
};
