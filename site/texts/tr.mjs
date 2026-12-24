export default {
  /** As in lang="", the direction of writing, its own name in the menu, and as og:locale. */
  lang: "tr",
  dir: "ltr",
  name: "Türkçe",
  locale: "tr_TR",
  languages: "Diller",
  lost: ["Bu sayfa burada yok.", "Ana sayfaya git"],

  title: "AI Tracking System: yapay zekâ kod sohbetlerin telefonunda",
  description: "Birçok yapay zekâ kod sohbetini kendi bilgisayarında yan yana çalıştır. Bulut sürümü seni neyin beklediğini telefonunda gösterir ve yanıtını alır; aradaki hub okuyamaz.",
  skip: "İçeriğe geç",
  nav: { what: "Ne işe yarar", play: "Dene", phone: "Telefonunda", needs: "Gereksinimler", questions: "Sorular", setup: "Kurulum" },
  stop: ["Hepsini durdur", "Devam et"],

  shareAlt: "Logo, Masadan kalk. Sürü sende kalsın. sözleri ve bir soruyla yanıt düğmelerini gösteren telefon uygulaması",

  hero: {
    head: ["Masadan kalk.", "Sürü sende kalsın."],
    text: "AI Tracking System, farklı sağlayıcıların yapay zekâ kod araçlarıyla birçok işi aynı anda yürütür: bir ya da birkaç bilgisayarda, tek yöneticiyle. Bir Android uygulaması seni neyin beklediğini gösterir ve yanıtını alır.",
    setup: "Nasıl kurulur",
    source: "GitHub'da gör",
    logoAlt: "Logo: beyaz spreyle Ra'nın Gözü ve .ai; a harfi daire içinde A",
  },

  many: {
    head: ["Çok bilgisayar.", "Çok yapay zekâ.", "Çok iş.", "Tek yönetici."],
    text: "Bir bilgisayarda Claude Code, yanında Codex, ötekinde Copilot: her biri aynı plandan kendi görevini alır, hepsi aynı anda çalışır. Ra başlarında nöbet tutar, sana yalnız senin vereceğin kararları getirir.",
    label: "Bir örnek",
    machines: [
      ["MacBook Air", [["Claude Code", "Kayıt sunucusunu yaz", "çalışıyor"], ["Codex", "Tanıtım sayfasını yap", "çalışıyor"]]],
      ["Mac mini", [["Copilot", "Sayfanın metnini yaz", "bitti"], ["Antigravity", "Yayından önce denetle", "soruyor"]]],
    ],
    ra: ["Ra, yönetici", "yanıtlar, inceler, sıradaki görevi gönderir"],
    you: ["Sen", "yalnız senin verebileceğin kararı verirsin"],
    items: [
      ["Sağlayıcıları karıştır", "Codex, Claude Code, Copilot, Antigravity, Cursor ve DeepSeek aynı planda, her biri kendi girişinle. Biri kullanım sınırına gelince ötekiler sürer."],
      ["Aynı anda birçok iş", "Kaç tane dersen o kadar; tek projede ya da birkaçında. Bir şeyi beklemesi gereken bekler, gerisi çalışır."],
      ["Her bilgisayarda tek plan", "Hepsinde aynı görevler, aynı pano. Hazır görev, yeri olan bilgisayara gider."],
      ["Her projeye tek yönetici", "Hangi yapay zekâ olacağını sen seçersin. Bilgisayarlarından birinde çalışır, ötekilerdeki sohbetlerin düz sorularını da yanıtlar."],
    ],
    note: "Tek projede birden çok bilgisayar bir sonraki sürümle geliyor. Başka bilgisayardaki bir sohbete izin veren her şey seni bekler.",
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
      lang: "sınır yok. lang yaz ve şunlardan birini ekle:",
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
