<div align="center">

<img src="docs/images/matrix-tr.svg" width="100%" alt="Akan kod yağmurunun üstünde beyaz blok harflerle AI TRACKING SYSTEM, logo (Ra'nın Gözü ve a'sı daire içinde A olan sprey .ai) ve bir glider; bir satır kendini yazar: plan programdır, ajanlar süreçlerdir, root sensin.">

# AI Tracking System

**Bir yapay zekâ kod sohbetleri sürüsü için kontrol masası.**
Yerel. Efendisiz. Ra'nın gözetiminde.

![sürüm](https://img.shields.io/badge/s%C3%BCr%C3%BCm-0.3.0-f5f4ef?style=flat-square&labelColor=111111)
![platformlar](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-masa%C3%BCst%C3%BC-f5f4ef?style=flat-square&labelColor=111111)
![ajanlar](https://img.shields.io/badge/%C3%A7al%C4%B1%C5%9Ft%C4%B1r%C4%B1r-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Copilot%20%C2%B7%20Antigravity-f5f4ef?style=flat-square&labelColor=111111)
![yerel](https://img.shields.io/badge/%C3%A7al%C4%B1%C5%9Ft%C4%B1%C4%9F%C4%B1%20yer-127.0.0.1-8fcfa6?style=flat-square&labelColor=111111)
![telemetri yok](https://img.shields.io/badge/telemetri-yok-8fcfa6?style=flat-square&labelColor=111111)
![ilke](https://img.shields.io/badge/%E2%92%B6-efendi%20yok%2C%20sadece%20ajanlar-f5f4ef?style=flat-square&labelColor=000000)

[English](README.md) · **Türkçe**

</div>

```text
$ cat /etc/manifesto
  efendi yok. sadece ajanlar.    her sohbet kendi oturumunda çalışır. sen emir değil plan yazarsın.
  yeşil görevi takip et.         yeşil = beklediği her şey bitti ve sohbeti boşta. gönder.
  pano bilir.                    her görev neden beklediğini söyler. her sorun çözümüyle gelir.
  sen uyu. ra nöbette.           bir yapay zekâ CLI'ı sen yokken yanıtlar, onaylar, yeniden planlar.
  sen konuşunca ra susar.        bir sohbete kendin yazınca görevi sende, sen geri bırakana kadar.
  varsayılan 127.0.0.1.          hesap yok. telemetri yok. plan commit'lediğin bir dosya.
  telefon mu? kendi hub'ın.      kendi küçük sunucun kapalı taşır. tek kelimesini okuyamaz.
```

<details>
<summary><b>İçindekiler</b></summary>

- [The Eye Watch](#-the-eye-watch)
- [Döngü](#-döngü)
- [Neler var](#-neler-var)
- [Sisteme gir](#-sisteme-gir)
- [Güncellemeler](#-güncellemeler)
- [İlk çalıştırma](#-i̇lk-çalıştırma)
- [Kendi kendine çalışan sohbetler](#-kendi-kendine-çalışan-sohbetler)
- [Bir şey bozulunca](#-bir-şey-bozulunca)
- [Telefonunda](#-telefonunda)
- [Nasıl çalışır](#-nasıl-çalışır)
- [Sohbetten bildirim](#-sohbetten-bildirim)
- [Kendine göre ayarla](#-kendine-göre-ayarla)
- [Komutlar](#-komutlar)
- [Verilerin nerede · Güvenlik](#-verilerin-nerede--güvenlik)
- [Sık sorulanlar](#-sık-sorulanlar)
- [Yığının dibine](#-yığının-dibine)
- [Yol haritası](#%EF%B8%8F-yol-haritası)
- [Lisans](#-lisans)

</details>

## 👁 The Eye Watch

`>_ sen uyu. ra nöbette.`

<img src="docs/images/ra-tr.svg" width="100%" alt="THE EYE WATCH: siyah cam bir diskte beyaz logo (Ra'nın Gözü ve altında sprey .ai), arkasında akan kod; bir terminal izlediklerini sıralıyor: Codex T-07'yi derliyor, T-12 için CI sırada, Claude T-09 için soruyor, T-04 onaylandı ve birleşti, T-11 sende, Ra susuyor.">

**Yönetici** anahtarını aç ve projeyi seçtiğin bir yapay zekâ CLI'ına devret — gece için, hafta sonu için, sıkıcı kısım için. O yöneticidir; gözü de Ra.

**Sürekli kontrol etmez.** Bir şey kıpırdayana kadar uyur — bir rapor, bir soru, biten bir çalıştırma — sonra CLI'ını uyandırır, karar verir ve yeniden uyur.

**Sen yokken yaptıkları**

- bekleyen sohbetlere yanıt verir, sorularında seçenek seçer, başka görevleri bekleyenleri bekletir, başarısız olanları yeniden gönderir, sonraya bırakılan işleri plana katar
- başlattığı bir şeyi izlerken onay isteyen sohbete yanıt verir — diğer PR'ın CI'ı sürerken yeşil olanı birleştir — izleme de sürer
- *Tam otomatik* ile: biten işi kendisi inceler (değişikliği ve kontrollerini), olmayanı geri gönderir, kalanı onaylar
- *Yeşil PR'ları main'e birleştirsin* ile: incelenen görevin kendi sohbetine, kontroller yeşilse PR'larını birleştirtir
- *Tam yetki* ile: senin yerine karar verir — sohbetlerin ihtiyaç duyduğu izinleri verir, görevleri sohbetler arasında taşır, tekrar edenleri çıkarır, her sohbetin modelini ve düşünme düzeyini ayarlar, neyin önce gideceğine karar verir, makineye salt okunur komutlarla bakar, gerçekten takılanı durdurur
- **⚡ Token ve hız optimizasyonu** bütün projeye bir kez baktırır
- **🧭 Yöneticiye kontrol ettir** tek bir göreve hemen baktırır — bitmiş ama engelli, hiçbir şey çalışmazken *CI bekleniyor*, raporu kaybolmuş — ve görevi gerçekte olduğu yere koyar: incelenip onaylanır, sohbetine ne yapacağı söylenir ya da neyle sana bırakılır

**Göz.** Yönetici çalışırken Ra bütün uygulamaların üstünde süzülür — istediğin yere sürükle. Her şey sakinken etrafa bakar, yönetici düşünürken hızlanır, bir şey bozulunca kırmızıya döner. Tıkla, bir hologram yansıtsın:

- **şu an ne yaptığı** — baktığı görev, son adımı, uzun bir komut ve nedeni; istediğin an **■ Durdur**
- **çalışan modeller** — her çalışan sohbet, görevi, son adımı, süresi
- **ne izledikleri** — *CI bekleniyor*, *CI sırada*, *Birleştiriyor*, *Test / derleme*, *Dağıtım*, *Cihazda test*
- **ilerleme**, **hatalar**, **son haberler** ve neyi neden **onayladığı**
- **ona yaz**: "T-05'i onayla", "Claude A'ya devam etmesini söyle" — yapar ve oracıkta yanıtlar. Görsel ekle; bekleyen mesajı değiştir ya da geri al; **■** yanıtı durdurur
- birden çok proje çalışırken sekmeler; bozulanın sekmesinde kırmızı **!**

Üç görünüm: yeşil hologram, siyah camda Ra'nın Gözü, beyaz sıvı cam.

<img src="docs/images/eye-tr.gif" alt="Yönetici anahtarı yöneticinin neler yapabileceğini gösteriyor; Yönetimi devret'e tıklanınca panonun üstünde yeşil bir göz beliriyor. Göze tıklanınca bir ışık konisi ve hologram panel açılıyor: projenin %11'i bitti, görevleri ve süreleriyle çalışan üç model ve son haberler" width="100%">

> [!IMPORTANT]
> **Sen konuşunca Ra susar.** Bir sohbete kendin yaz — Terminal penceresinde ya da uygulamadan — görevi **Sende** olur: Ra ona yanıt vermez, onaylamaz, taşımaz, durdurmaz; raporu seni bekler. Yalnız durumunu sormak (*"ne durumda?"*, *"bitti mi?"*) görevi Ra'dan almaz. Geri bırakmak için kartın altındaki **Yöneticiye bırak**'a bas, sohbete *"yöneticiye raporla"* de ya da Ra'ya söyle; üst çubuktaki **👤 Sende** hepsini birden geri bırakır.
>
> **Bazı anahtarlar elinden hiç çıkmaz:** ödemeler, hesaplar, yasal koşullar, yayınlama, silme. **İşe özerklik. İnsana egemenlik.**

Ayrıntı: [docs/agent-runners.md → The manager](docs/agent-runners.md#the-manager).

## ⚡ Döngü

`>_ yeşil görevi takip et.`

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png">
  <img src="docs/images/hero-dark.png" alt="Pano: her sohbet için bir şerit, siyah beyaz; şu an gönderilebilecek görevler yeşil" width="100%">
</picture>

> [!TIP]
> Bir görev, bağlı olduğu her şey bitince ve sohbeti boştayken **yeşil** yanar. Gönder: promptu o sohbete yapıştır ya da Codex / Claude Code / Copilot / Antigravity sohbetinin **kendi kendine çalıştırmasına** bırak. Sohbet geri bildirir, pano ilerler, sıradaki görevler yeşile döner. Bir şey bozulursa görev, gönderilmeye hazır bir çözüm promptuyla kırmızı **!** alır.

<img src="docs/images/board.gif" alt="T-01 ve T-02 kopyalanıp gönderildi işaretleniyor, sohbetler başladı ve bitti bildiriyor, T-03, T-04 ve T-05 yeşile dönüyor, sonra T-04 gönderiliyor ve bir nedenle engelleniyor" width="100%">

<details>
<summary>Bu klipte ne oluyor</summary>

1. **T-01** ve **T-02** yeşil: hiçbir şeye bağlı değiller ve sohbetleri boşta.
2. Yeşil bir göreve tıklayınca çekmece açılır: **hangi sohbet** alacak ve **tam prompt** — ortak bağlam, görev, izinli yollar, kabul ölçütleri ve nasıl bildirileceği.
3. **Promptu kopyala ve gönderildi işaretle** promptu panoya kopyalar; görev *Gönderildi*'ye geçer.
4. Sohbetler `started`, sonra `done` bildirir. **T-03**, **T-04** ve **T-05** açılır ve yeşile döner.
5. **T-04** gönderilir ve sohbeti bir nedenle `blocked` bildirir — kartta nedeniyle birlikte *Seni bekliyor* yazar, bildirim gelir.

</details>

**Otomatik dağıtım**'ı aç: boştaki sohbetler hazır görevlerini kendileri başlatır; komutlar akar, bir sohbet soru sorar, sen çekmeceden yanıtlarsın, biten iş sıradakileri açar:

<img src="docs/images/runners.gif" alt="Otomatik dağıtım açılıyor: Codex ve Claude Code sohbetleri görevlerine başlıyor, Claude yanıt bekliyor, yanıt görev çekmecesinden çalıştırmanın süresi, araç çağrıları, bağlamı ve tokenlarıyla gönderiliyor, biten görevler sıradakileri açıyor" width="100%">

<table>
<tr>
<td width="300"><img src="docs/images/floating.gif" alt="Kayan pencere: tek tıkla T-02, T-03 ve T-04 sohbetlerine gönderiliyor; canlı komutlar, süreler, bağlam kullanımı ve sorunlu bir görev için kırmızı !" width="300"></td>
<td>

**Kayan pencere** her uygulamanın üstünde durur — editörün, Codex uygulaması, Claude — her masaüstünde:

- her sohbetin şu an ne yaptığı, canlı komutu ve süresiyle
- **seni bekleyenler**: gönderilecek görevler, yanıtlar, onaylar, sorunlar (**!**)
- **tek tık** sıradaki görevi gönderir, bir sohbeti yanıtlar, reddedilen bir adıma izin verir, bir çalıştırmayı durdurur
- görünümler: genel bakış, kısa liste, mini şeritler

<kbd>⇧</kbd><kbd>⌘</kbd><kbd>F</kbd> ya da kenar çubuğundan.

</td>
</tr>
</table>

## ✨ Neler var

`>_ bir sürüyü yönetmek için gereken her şey. eve telefon açan hiçbir şey.`

| | |
| --- | --- |
| 🆕 **Yeni proje sihirbazı** | Klasör, sohbetler (makinendeki yapay zekâ CLI'ları arasından) ve Claude Code ya da Codex'in yazdığı bir plan — ya da kopyala-yapıştırla başka bir yapay zekânın ya da senin. JSON yazmak yok. |
| ✏️ **Plan düzenleyici** | Görevler, promptlar, bağımlılıklar, izinli yollar ve kabul ölçütleri, uygulamada düzenlenir. |
| 🟢 **Sırada ne olduğunu bilen pano** | Görevler bağımlılıkları bitince ve sohbetinde yer varken açılır; diğer her görev neden beklediğini söyler. |
| 🤖 **Kendi kendine çalışan sohbetler** | Codex CLI, Claude Code, Copilot CLI, Antigravity CLI, Cursor CLI, DeepSeek CLI ya da herhangi bir komut; kendi oturumunda, senin deponda, canlı akışla. |
| ⚡ **Otomatik dağıtım** | Boştaki sohbetler en acil hazır görevlerini alır, aynı anda en çok *N* tane. |
| 👁 **Ra, yönetici** | Sen yokken projeyi bir yapay zekâ CLI'ı yürütür — [yukarıda](#-the-eye-watch). Takılmış bir karttaki **🧭** o göreve hemen baktırır. |
| 🖥️ **Bilgisayar kullanımı** | Claude Code sohbetleri bir Terminal penceresinde açılabilir; uygulama pencereyi okur, klasör sorularını yanıtlar, sıradaki mesajları yazar. Karttaki **🪟** o pencereyi öne getirir. |
| ⏰ **Sonra bakarız** | Bir görevi bir zamana kadar beklet; zamanı gelince sıranın başına geçer. |
| 📋 **Önerilen görevler** | Bir sohbetin sonraya bıraktığı iş önerilen görev olur: ekle, yok say ya da hepsini plana kat. |
| ❗ **Anlaşılır sorunlar** | Başarısız olan, atlanan ya da senden bir şey bekleyen — kendi dilinde, çözüm promptuyla ve kararlar için düğmelerle. |
| ⏱️ **Çalıştırma bilgileri** | Süre, araç çağrıları, tokenlar, turlar, liste fiyatı, bağlam kullanımı — canlı. |
| 🪟 **Kayan pencere** | Sürü her uygulamanın üstünde, harekete geçmek tek tık. |
| 🧩 **Paneller ve düzenler** | Kendi ekranlarını kur; siyah beyaz, renk yalnızca durumu anlatırken. |
| 🔄 **Tek tıkla güncelleme** | macOS'te uygulama kendini klonundan günceller. |
| 📱 **Telefonun** | Bir Android uygulaması seni neyin beklediğini gösterir ve yanıtını alır; kendi küçük sunucun üzerinden, sunucu okuyamadan — [aşağıda](#-telefonunda). İsteğe bağlı. |
| 🔌 **Her sohbetle çalışır** | Elle yürüttüğün sohbetler HTTP, CLI, gelen kutusu dosyası, yapıştırılan blok ya da hook ile bildirir. |

## 📦 Sisteme gir

`>_ hesap yok. sadece senin makinen.`

| Gerekenler | Neden |
| --- | --- |
| **Node.js 22.12+** | Uygulamayı derlemek için. Kurulan uygulamanın ihtiyacı yok. |
| **git** | Klonlamak ve güncellemek için. macOS'te: `xcode-select --install`. |
| Bir yapay zekâ CLI'ı *(isteğe bağlı)* | Kendi kendine çalışan sohbetler için oturum açılmış `codex`, `claude`, `copilot` ya da `gemini`. Yoksa sohbetler kopyala-yapıştırla çalışır. |

**macOS — çift tıkla kurulum** (önerilen):

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
```

Klasörü Finder'da aç ve **`install-macos.command`**'a çift tıkla. Bağımlılıkları kurar (ilk seferde Electron iner, ~150 MB), derler, uygulamayı bu Mac için paketler, **AI Tracking System**'i Uygulamalar'a koyar ve açar. `.aitrack` dosyaları uygulamada açılır.

> [!IMPORTANT]
> Klonlanan klasörü sakla — güncellemeler orada derlenir. macOS kurucuyu açmazsa bir kez **sağ tık → Aç**. Uygulama kendi makinende ad hoc imzalanır: senin bilgisayarın içindir, indirme olarak paylaşmak için değil.

<details>
<summary><b>macOS disk görüntüsü · Windows · Linux · kaynaktan</b></summary>

**Disk görüntüsü:** **`make-dmg-macos.command`**'a çift tıkla — `release/AI-Tracking-System-<sürüm>-<commit>-<mimari>.dmg` dosyasını yapar ve açar; uygulamadan çık, Uygulamalar'a sürükle.

**Windows ve Linux:**

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system
npm install
npm run dist        # kurulum dosyaları apps/desktop/release/ içinde (.exe, .AppImage)
```

Derlemeler kod imzalı değildir; Windows'ta *Ek bilgi → Yine de çalıştır*'ı seç.

**Kaynaktan ya da bir tarayıcı sekmesinde:**

```bash
npm install
npm run desktop                                   # masaüstü uygulamasını derle ve başlat
npm run serve -- examples/landing-page.aitrack    # aynı arayüz tarayıcıda, yazdığı bağlantıda
```

`serve` denetim tokenı içeren bir bağlantı yazar, her başladığında yenisini: tarayıcıda o bağlantıyı aç. Token olmadan açılan sayfa proje göstermez.

</details>

## 🔄 Güncellemeler

`>_ git pull, ama kibarca.`

<table>
<tr>
<td width="380"><img src="docs/images/updates.png" alt="Ayarlar → Güncellemeler: bu sürüm, commit mesajlarıyla GitHub'daki 3 yeni değişiklik, Şimdi denetle, Güncelle ve yeniden başlat ve iki otomatik seçenek" width="380"></td>
<td>

**macOS'te uygulama kendini günceller.** GitHub'da yeni bir şey olunca kenar çubuğunun altında **↑ Güncelleme var** görünür: tıkla, yeni commit'leri oku, **Güncelle ve yeniden başlat**. Yeni sürüm derlenirken çalışmaya devam eder, sonra *"… sürümüne güncellendi"* notuyla yeniden açılır. Projeler, düzenler, çalıştırma ayarları ve görev durumları kalır.

Açılışta ve 6 saatte bir denetler; hiçbir sohbet çalışmıyorken kendiliğinden de kurabilir.

Yalnızca senin klonunda olan commit'leri uygulama görmez: bir kez `./install-macos.command` çalıştır.

</td>
</tr>
</table>

<details>
<summary><b>Nasıl işler · diğer yollar · sorun giderme</b></summary>

Ayrı bir indirme sunucusu yok: uygulama, kurulduğu git klonunu senin de çift tıklayabileceğin betiklerle günceller.

1. **Denetle.** Klonda `git fetch`; dalın, izlediği dalla (genellikle `origin/main`) karşılaştırılır. Hiçbir şey değişmez.
2. **Güncelle.** `update-macos.command` arka planda çalışır: `git pull --ff-only`, sonra `install-macos.command`.
3. **Derle ve değiştir.** Kilitli bağımlılıklar, derleme, paketleme, uygulamadan çıkış, değiştirme, yeni sürümü açma.
4. **Geri bildir.** İlerleme `~/.aitrack/update-status.json`'da, çıktı `~/.aitrack/update.log`'da.

Yalnızca **fast-forward** güncellemeler: hiçbir şey birleştirilmez, yeniden yazılmaz ya da üzerine yazılmaz; yerel değişiklikler güncellemeyi durdurur (yeniden yazılmış bir `package-lock.json` dışında, o geri alınır). Uygulama yeniden başlayınca çalışan sohbetler durur, bu yüzden önce sorar; yarıda kalanlar **Yanıtla** ya da **Gönder** ile devam eder.

| Diğer yollar | Nasıl |
| --- | --- |
| macOS | `update-macos.command`'a çift tıkla ya da `npm run update:mac` |
| Windows / Linux | `git pull && npm install && npm run dist`, sonra yeni derlemeyi kur |
| Kaynaktan | `git pull && npm install && npm run desktop` |

| Mesaj | Ne yapmalı |
| --- | --- |
| *Uygulama hangi klasörden kurulduğunu bilmiyor.* | Klonundaki `install-macos.command`'a bir kez çift tıkla. |
| *git bulunamadı.* | `xcode-select --install` |
| *Klonda yerel değişiklikler var.* | Commit'le ya da kenara koy (`git stash`), sonra güncelle. |
| *Hem klonunda hem GitHub'da yeni commit'ler var.* | Klonda `git pull`, sonra güncelle. |
| *Güncelleme başarısız oldu: …* | `~/.aitrack/update.log`'u oku, nedenini düzelt (çoğu zaman eski bir Node.js ya da ağ yok), yeniden dene. |

</details>

## 🚀 İlk çalıştırma

`>_ boş bir klasörden çalışan bir sürüye.`

<table>
<tr>
<td width="440"><img src="docs/images/new-project.png" alt="Yeni proje sihirbazı, 3. adım: Burada yapay zekâyla oluştur, Başka bir yapay zekâ kullan ya da Boş başla; Claude Code'un yazdığı plan, hiçbir şey kaydedilmeden önce sohbetleri ve bağımlılıklarıyla dört görev olarak gösteriliyor" width="440"></td>
<td>

1. **+ Yeni proje** — bir ad, klasör (genellikle deponun kökü) ve planın dili.
2. **Sohbetler** — sihirbaz makinendeki Claude Code, Codex, Copilot ve Antigravity'yi bulur ve bir ekip önerir; adlarını değiştir, her birinin neyde iyi olduğunu yaz, kendi kendine çalışmalarına izin ver.
3. **Plan** — **Burada yapay zekâyla oluştur** (bir CLI görevleri yazar, klasöründe salt okunur), **Başka bir yapay zekâ kullan** (kopyala, yapıştır, denetle) ya da **Boş başla**. Hiçbir şey kaydedilmeden görevleri ve neyi beklediklerini görürsün.
4. **Yeşil görevleri gönder** — **Gönder ▶**, **Promptu kopyala ve gönderildi işaretle** ya da **Otomatik dağıtım**.
5. **İzle.** Sohbetler `started`, `done`, `blocked` bildirir; **Senden bekleyenler** seni bekleyenleri toplar.

Önce denemek için `examples/landing-page.aitrack`'i aç.

</td>
</tr>
</table>

<table>
<tr>
<td width="440"><img src="docs/images/task-editor.png" alt="Görev düzenleyici: başlık, görevi alan sohbet, onu da alabilecek sohbetler, beklediği görevler (döngü yaratacak görevler kapalı), sırasıyla promptlar, talimatlar, kabul, izinli yollar, tahmin ve etiketler" width="440"></td>
<td>

**Plan programdır. Canlı düzenle.** Başlıktaki ya da bir şeritteki **+ Görev**; bir görevi aç → **Düzenle** ile kimin alacağını, neyi beklediğini (döngü yok), promptlarını, talimatlarını, izinli yollarını ve kabulünü değiştir. **Promptlar** kütüphaneyi açar. Her değişiklik biçimi korunarak `.aitrack` dosyasına yazılır, fark küçük kalır.

</td>
</tr>
</table>

## 🤖 Kendi kendine çalışan sohbetler

`>_ efendi yok. sadece ajanlar.`

Bir şeridin **⚙ elle** rozetine bir kez tıkla, bir CLI seç; **Gönder** görevi doğrudan ona verir.

| | |
| --- | --- |
| **Çalıştırır** | Codex CLI · Claude Code · GitHub Copilot CLI · Antigravity CLI · Cursor CLI · DeepSeek CLI · herhangi bir komut. Kurulu CLI'lar sürümleriyle bulunur. |
| **Model ve düşünme düzeyi** | Her CLI'ın kendi listesinden seçilir; **Varsayılan** seçimi CLI'a bırakır. |
| **Nerede** | Projenin kod klasöründe ya da sohbet başına bir klasörde (birden çok sohbet kod düzenliyorsa bir git worktree). |
| **Erişim** | Salt okunur · dosya düzenleme (varsayılan) · tam erişim. Reddedilen adımlar **İzin ver ve devam et** ile tek kartta gelir. |
| **Bilgisayar kullanımı** | macOS'te Claude Code: **Terminal penceresinde aç**. Python 3 varsa uygulama pencereyi okur, klasör sorularını yanıtlar, diğer sorularını göreve koyar ve sıradaki mesajları yazar. **🪟 Pencereyi göster** onu sekmesi seçili olarak öne getirir. |
| **Sohbet oturumu** | Devam eden tek oturum ya da her görev için yenisi. |
| **Durum** | *Başladı*, rapordan *bitti*, sorduğunda **yanıtını bekliyor** — **Yanıtla** ile (<kbd>⌘</kbd><kbd>↵</kbd>). Başlattığı bir şeyi izleyen sohbet neyi izlediğini söyler: *CI sırada*, *Birleştiriyor*, *Test / derleme*… — aynı anda soru da sorabilir: 🔴 *Onay bekliyor* (Ra yanıtlar) ya da 🟠 *Seni bekliyor*. Başka biçimde yazılmış rapor yine okunur; okunamayan rapor görevi nedeniyle birlikte engelli yapar. |
| **Durdur ve devam et** | Her yerden **Durdur**; **Yanıtla** ya da **Gönder** kaldığı yerden sürdürür. |
| **Kullanım sınırları** | Görev sıfırlanma saatiyle bekler; o CLI'a yeni bir şey gitmez; saati gelince kendiliğinden devam eder. |
| **Kendi oturumların** | Claude Code ve Codex için tek satırlık bir hook, kendin açtığın oturumda çalışırken panoyu ilerletir. |

> [!IMPORTANT]
> CLI'lar senin makinende, **senin oturumun ve planınla** çalışır. Çalıştırma ayarları `~/.aitrack/runners.json`'da kalır, proje dosyasına asla girmez; izleyici yalnız uygulamanın denetim tokenına cevap verir, yani paylaşılan bir `.aitrack` dosyası ya da bir web sayfası hiçbir şey başlatamaz.

Geri kalan her şey: **[docs/agent-runners.md](docs/agent-runners.md)**.

## ❗ Bir şey bozulunca

`>_ bir şey bozulunca söyler. senin dilinde.`

<table>
<tr>
<td width="380"><img src="docs/images/problems.png" alt="Görev çekmecesi: sohbetin anlaşılır sözlerle bildirdiği, her biri çözüm promptlu iki sorun ve çalıştırmanın süresi, araç çağrıları, bağlamı ve tokenları" width="380"></td>
<td>

**Anlaşılır sorunlar.** Bir sohbetin yapamadığı, atladığı ya da senden beklediği şey kartlarda, şeritlerde, *Senden bekleyenler*'de ve kayan pencerede kırmızı **!** alır. Her biri bir **çözüm promptuyla** gelir — tek tıkla düzenle, kopyala ya da gönder. Bir karar, sohbetin seçenekleriyle düğme olarak gelir. Reddedilen adımlar, her birinin ne yaptığını ve ne kadar riskli olduğunu söyleyen tek bir kartta **İzin ver ve devam et** ile gelir. Bir sorunu **Çözüldü** işaretle ya da **Yoksay**.

**Çalıştırma bilgileri.** Süre, araç çağrıları, tokenlar, turlar, liste fiyatı ve bağlamın ne kadar dolu olduğu.

**Kendi promptların.** Gönderirken talimat ekle, bir sohbete istediğin an yaz, tekrar kullandıklarını **Promptlarım**'da sakla.

</td>
</tr>
</table>

## 📱 Telefonunda

`>_ masadan kalk. sürü sende kalsın.`

Bir **Android uygulaması** seni neyin beklediğini gösterir ve yanıtını alır. Bilgisayarınla arasında **hub** durur: kendi çalıştırdığın küçük bir sunucu. Google bildirimi yok, başka bir servis yok. Hepsi isteğe bağlı: hub olmadan uygulama her zamanki gibi çalışır.

<img src="docs/images/phone.png" alt="Telefon uygulamasının örnek projeyle dört ekranı: bir soru ve düğme olarak seçenekleriyle göz; o sorunun görevi, neden beklediği ve sohbetinin yazdıkları; projenin panosu; yöneticiyle konuşma" width="100%">

- **Seni bekleyenler** gözün altındadır: soru, düğme olarak seçenekleri, önerilen dolu renkte. Biten işi onayla ya da sözle geri gönder.
- **Her proje ve görev**: sohbetinin son yazdığı; ona yaz, sonra bak, penceresini bilgisayarda öne getir, durdur.
- **Yönetici**: gözdeki konuşmanın aynısı; kameradan ya da fotoğraflarından görselle.
- **Bildirimler**, istersen, uygulama kapalıyken. Kilit ekranı yalnız bir şeyin beklediğini söyler.
- **Her şeyi durdur**, ulaşılabilen bütün bilgisayarlarda.

```mermaid
flowchart LR
    subgraph home["Bilgisayarların"]
      D["🖥️ Masaüstü uygulaması<br/>sohbetler · pano · Ra<br/>hangi cihazı dinleyeceğine o karar verir"]
    end
    subgraph server["Sunucun"]
      H["Hub, Caddy'nin arkasında (HTTPS)<br/>okuyamadığını iletir"]
    end
    subgraph hand["Elin"]
      P["📱 Android uygulaması<br/>anahtarları telefonda kalır"]
    end
    D -- "pano, konuşma, sonuçlar" --> H
    H -- "pano, konuşma, sonuçlar" --> P
    P -- "komutlar: yanıtla, yaz, durdur" --> H
    H -- "komutlar" --> D
```

Yapay zekâ sohbetleri ve yönetici senin bilgisayarlarında çalışır, asla sunucuda değil. Oklardan geçen her şeyi gönderen cihaz imzalar ve onayladığın cihazlar için kapatır.

### Kurulum

| Gereken | |
| --- | --- |
| **Bir sunucu ve bir alan adı** | 1 GB bellekli herhangi bir Ubuntu 24.04 sunucusu: AWS Lightsail'de ayda yaklaşık 7 dolar. |
| **Masaüstü uygulaması** | Bilgisayarında [kurulu](#-sisteme-gir). |
| **Bir Android telefon** | Android 12 ya da yenisi ve veri taşıyan bir USB kablosu. Uygulama hiçbir mağazada yok: kendin derleyip telefona koyarsın. |
| **Derlemek için** | Mac ya da Linux terminali, JDK 17 ya da yenisi ve platform 37.1 ile Android SDK. İkisini de [Android Studio](https://developer.android.com/studio) kurar. |

**1 · Hub.** Sunucuyu, açılış betiği (launch script) olarak şu satırlarla oluştur; `hub.example.com` yerine kendi adını yaz. Ya da satırları sunucuda root olarak çalıştır. Ad verilmezse betik hiçbir şeyi değiştirmeden durur:

```sh
#!/bin/sh
export HUB_HOST=hub.example.com
curl -fsSL --retry 10 --retry-all-errors -o /root/aitrack-setup.sh \
  https://raw.githubusercontent.com/mitradeniz/ai-tracking-system/main/deploy/server-setup.sh &&
  bash /root/aitrack-setup.sh
```

Bu adla bir DNS `A` kaydını sunucunun adresine yönelt; 80 ve 443 portlarını herkese, SSH'yi yalnız kendine aç. 5-10 dakika sonra `https://hub.example.com/v1/health` adresi `{"ok":true,…}` yanıtını verir; DNS kaydı hub'dan sonra geldiyse bir kez `sudo docker restart aitrack-caddy-1` çalıştır. Sunucuda `sudo aitrack-hub-code` ilk cihazının kodunu yazar; kod bir kez geçerlidir. Lightsail'deki her tıklama, güncelleme ve yedekler: [docs/cloud/deploy.md](docs/cloud/deploy.md) (İngilizce).

**2 · Bilgisayarın.** Masaüstü uygulamasında **Ayarlar → Bulut → Aç**. Hub'ın adresini (`https://hub.example.com`), bu bilgisayar için bir ad ve kurulum kodunu yaz, sonra **Bağlan**. Ekran artık bu bilgisayarın kendi kodunu gösterir.

<img src="docs/images/cloud.png" alt="Ayarlar → Bulut: hub'a bağlı, bu bilgisayarın kodu, cihaz onaylama alanı ve cihazlar listesinde onaylanmış telefon" width="560">

**3 · Telefonun.** Uygulamayı kendi anahtarınla imzalarsın. Anahtarı bir kez oluştur; senden yeni bir parola ister. Dosyayı ve parolayı güvenli bir yerde, deponun dışında sakla ([nasıl](mobile/README.md#on-your-own-phone), İngilizce):

```bash
umask 077
mkdir -p "$HOME/aitrack-phone-key"
"$JAVA_HOME/bin/keytool" -genkeypair -storetype PKCS12 -keystore "$HOME/aitrack-phone-key/phone.p12" \
  -alias phone -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=AI Tracking System"
```

Uygulamayı derle ve imzala; imza aracı o parolayı sorar:

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system/mobile
./release.sh "$HOME/aitrack-phone-key/phone.p12"
```

Telefonda USB hata ayıklamayı aç, telefonu tak ([nasıl](mobile/README.md#on-your-own-phone), İngilizce) ve kur:

```bash
adb install -r androidApp/build/outputs/apk/release/androidApp-release.apk
```

> [!IMPORTANT]
> **Şimdi, eşleştirmeden önce, USB hata ayıklamayı yeniden kapat.** Açık kaldıkça telefonun izin verdiği bilgisayardaki bir program ekranı okuyabilir ve düğmelere basabilir. `adb devices` artık telefonu göstermemeli.

Başka bir anahtarla imzalanmış uygulama, örneğin önceden kurduğun hata ayıklama sürümü, önce kaldırılmalıdır; telefon sonra [yeniden eşleştirilir](mobile/README.md#changing-the-key) (İngilizce).

Gradle Java'yı ya da SDK'yı bulamazsa: `JAVA_HOME` Android Studio'nun kendi Java'sıdır (Mac'te `/Applications/Android Studio.app/Contents/jbr/Contents/Home`), `ANDROID_HOME` SDK'dır (Mac'te `~/Library/Android/sdk`), `adb` de onun `platform-tools` klasöründedir.

Telefonda **AI Tracking System**'i aç. *Hub adresi* altına **kendi** hub'ının adresini yaz. Bilgisayarın kodunu yaz ve **Bağlan**'a bas. Şimdi telefonun kodunu bilgisayarda **Cihaz onayla** altına yaz, *O cihaz bir bilgisayar* kutusunu boş bırak ve **Onayla**'ya bas. Göz açılır. Her kodu yalnız ait olduğu cihazın ekranından al.

<details>
<summary><b>Önce sunucusuz bir bak</b></summary>

Bilgisayarında [Go](https://go.dev/dl/) varsa hub orada çalışır, aynı bilgisayardaki bir Android emülatörü de (Android Studio'da var) ona ulaşır:

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system
(cd hub && go run . -data /tmp/aitrack-hub)       # açık kalsın; kurulum kodu /tmp/aitrack-hub/setup-code dosyasında
```

İkinci bir terminalde, aynı klasörde:

```bash
npm install && npm run desktop:test               # test sürümü: verisi ayrı, içinde yalnız örnek proje
```

Üçüncüsünde, bir emülatör açıkken. Hata ayıklama sürümü yalnız denemek içindir: 3. adımdaki uygulama yalnız https kabul eder, bu sürüm de kullandığın telefona kurulmaz:

```bash
cd ai-tracking-system/mobile
./gradlew :androidApp:assembleDebug
adb install -r androidApp/build/outputs/apk/debug/androidApp-debug.apk
adb reverse tcp:8080 tcp:8080
```

Sonra bilgisayarı bağla (2. adım) ve uygulamayı 3. adımın sonundaki gibi eşleştir; ikisinde de hub adresi `http://localhost:8080`. Hub açık kaldıkça çalışır.

</details>

### Kısaca güvenlik

- **Hub okuyamaz.** Görevlerin, konuşmaların, görsellerin ve komutların onayladığın cihazlar için şifrelenir (P-256, AES-256-GCM).
- **Hub emir veremez.** Bilgisayarın yalnız güvendiği bir cihazın imzaladığını yapar; bir kez yapar ve beş dakikadan eskisini yapmaz. Güven senin yazdığın koddan gelir, asla hub'dan değil.
- **Kaybolan telefon** bilgisayardan çıkarılır (**İptal et**). İmza anahtarı telefondan kopyalanamaz ve sonradan yazılanlar ona kapalıdır.
- **Riskli işler parmak ister.** Bir sohbete izin vermek ve bir cihazı almak ya da çıkarmak için bilgisayar gerekir ya da telefonda her seferinde parmak izini isteyen ikinci bir anahtar. Yöneticiye yazdığın mesajı da onunla gönderebilirsin; o zaman bilgisayarda yazılmış gibi sayılır.
- **Hub'ın gördükleri**: cihaz adları, proje kimlikleri, ne zaman, ne kadar ve hangi adresten gönderildiği.
- **Bunun engellemediği**: tam erişimli bir sohbet senin adına çalışır ve bilgisayarının anahtarlarını alabilir.
- **Ne kadar güvenmeli**: **kodu bir güvenlik uzmanı incelemedi.** Ayrı bir yapay zekâ sohbeti Aralık 2026'da dört turda inceledi. Kritik, yüksek ya da orta önemde bulduklarının hepsi kapatıldı; birkaç küçük nokta hâlâ açık, [burada yazılı](SECURITY.md#how-far-to-trust-it) (İngilizce).

Daha fazlası (İngilizce): [docs/cloud/security.md](docs/cloud/security.md) · [protokol](docs/cloud/protocol.md).

### Ne denendi, ne denenmedi

| | |
| --- | --- |
| **Bu adımlar** | 23 Aralık 2026'da boş bir klasörden başlayarak izlendi: sunucu betiği, bir kapsayıcıdaki yeni bir Ubuntu 24.04'te, herkese açık sertifika yerine kendi sertifikasıyla; sunucusuz yol, bir Mac'te masaüstü uygulamasının test sürümü ve bir Android 15 emülatörüyle. Anahtar oluşturma, `release.sh`, başka anahtarın üstüne kurma ve uygulamayı açma aynı gün sonradan denendi: bir Mac'te ve o emülatörde, geçici anahtarlarla. |
| **Gerçek bir telefon** | Android 12'li bir Xiaomi ve gerçek bir sunucu: eşleştirme, yanıtlama, yöneticiye görselle yazma, durdurma, ağ değiştirme, telefon kilitliyken bildirim. [Listenin tamamı](mobile/README.md) (İngilizce). |
| **İşler ters gidince** | Gerçek bir hub ile [on bir senaryo](docs/cloud/trial.md) (İngilizce): hub kapanır, bilgisayar uyur, saatler yanlıştır, ağ yavaştır, disk doludur, bir komut iki kez gelir. |
| **Denenmedi** | Hub'a bağlı Windows ya da Linux bilgisayar (otomatik testler dışında). Gerçekten uyuyan bir Mac (denemede taklit edildi). Tailscale ile kurulan yol. Telefon uygulamasının ekran okuyucuyla kullanımı ve bir gecelik pil tüketimi. İmzalı yayın sürümünün gerçek bir hub ile ve gerçek bir telefonda kullanımı (yukarıdaki telefonda hata ayıklama sürümü vardı) ve `release.sh`'ın Linux'ta çalışması. |
| **Henüz yok** | iPhone uygulaması: kodu hiç derlenmedi. Birden çok bilgisayar için tek pano: bugün her birinin kendi panosu var, yalnız kimin yöneteceğinde anlaşırlar. |

## 🧭 Nasıl çalışır

`>_ plan programdır. ajanlar süreçlerdir. root sensin.`

```mermaid
flowchart LR
    F["📄 .aitrack dosyası<br/>sohbetler · görevler · dependsOn · promptlar"] --> T
    subgraph T["Yerel izleyici · 127.0.0.1:4317"]
      direction TB
      G[görev grafiği] --> B[pano durumu]
      L[(olay günlüğü)] --> B
    end
    T --> UI["🖥️ Masaüstü uygulaması<br/>paneller · kayan pencere · Ra"]
    UI -- "promptu kopyala ve gönderildi işaretle" --> C["🤖 Yapay zekâ sohbetleri<br/>Claude · Codex · Copilot · Antigravity · sen"]
    T -- "Gönder ▶ CLI'ı çalıştırır" --> C
    C -- "started / blocked / done / issues" --> L
```

1. **Planla.** Bir `.aitrack` dosyası: sohbetler, görevler ve gerçekten neyi bekledikleri, promptlar. Elle yaz ya da [bir yapay zekâya yazdır](docs/authoring-with-ai.md).
2. **Aç.** Uygulama denetler (bilinmeyen kimlikler, döngüler, eksik promptlar) ve bir grafik olarak dizer.
3. **Dağıt.** Elle, **Gönder ▶** ile ya da **otomatik dağıtımla**.
4. **İzle.** Her rapor bir günlüğe yazılan bir olaydır; pano onun tekrar oynatımıdır. Panoyu kaybet, günlüğü tut, hiçbir şey kaybolmaz.

<details>
<summary><b>Görevin yaşam döngüsü</b></summary>

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Bekliyor
    Bekliyor --> Hazır: bağımlılıklar bitti
    Hazır --> Gönderildi: gönder
    Gönderildi --> Sürüyor: started
    Sürüyor --> Engelli: blocked / yanıtını bekliyor
    Engelli --> Sürüyor: yanıtlarsın
    Sürüyor --> İncelemede: done (onay açık)
    Sürüyor --> Bitti: done
    İncelemede --> Bitti: onaylandı
    Sürüyor --> Başarısız: failed
    Başarısız --> Hazır: yeniden aç
    Bitti --> [*]
```

| Durum | Anlamı |
| --- | --- |
| Bekliyor | Bazı bağımlılıkları henüz bitmedi. |
| Hazır / **Şimdi gönder** | Bağımlılıkları bitti ve bir sohbette yer var. Yeşil. |
| Gönderildi | Bir sohbete verildi; henüz başlamadı. |
| Sürüyor | Sohbet `started` ya da `progress` bildirdi ya da çalıştırması çıktı üretiyor — ya da başlattığı bir şeyi izliyor (*CI sırada*, *Birleştiriyor*…). |
| Engelli | Sohbet bir şey bekliyor ya da sana soruyor (*yanıtını bekliyor*). |
| İncelemede | Onay bekliyor — seninkini ya da izin verirsen Ra'nınkini. |
| Bitti | Onu bekleyenleri açar. |
| Başarısız | Sohbet bir nedenle vazgeçti. Yeniden göndermek için yeniden aç. |

</details>

Dosya biçimi: [docs/file-format.md](docs/file-format.md) · JSON Schema: [`schema/aitrack.schema.json`](schema/aitrack.schema.json) · `npm run validate -- yol/proje.aitrack`.

## 📡 Sohbetten bildirim

`>_ bilgi takip edilmek ister.`

Her prompt kısa bir **REPORTING** bölümüyle biter, böylece sohbetler nasıl bildireceklerini bilir:

| Kanal | Ne zaman |
| --- | --- |
| **Komut** `~/.aitrack/tell report '{…}'` | Sohbet senin makinende çalışıyor. |
| **CLI** `aitrack-report --task T-03 --status done` | Aynısı, gelen kutusuna geri düşüşle. |
| **Gelen kutusu dosyası** `.aitrack/inbox/<görev>-<durum>-<ms>.json` | Sohbet localhost'a ulaşamayan bir sanal alanda. |
| ` ```aitrack-report ` bloğu **yapıştır** | Diskine ulaşamayan bulut sohbetleri. |
| **Çalıştırma çıktısı** | Kendi kendine çalışan sohbetler: otomatik okunur. |
| **Hook'lar** | Kendin açtığın Claude Code ve Codex oturumları. |

Bir rapor çözüm promptlu **sorunlar**, başka görevleri beklemek için `waitingFor`, sonrası için `followUps` ve bir karar için `choices` içerebilir:

```json
{
  "task": "T-05",
  "status": "done",
  "summary": "Hız sınırlı kayıt ucu",
  "issues": [
    { "title": "E-posta gönderimi denenmedi", "kind": "needs-you",
      "fix": "SMTP ayarları artık .env.local'da. Deneme kaydı yap ve yeniden bildir." }
  ]
}
```

Ayrıntı: [docs/agent-reporting.md](docs/agent-reporting.md).

## 🎨 Kendine göre ayarla

`>_ senin panon. senin kuralların.`

<img src="docs/images/customize.gif" alt="Genel bakış düzenini özelleştirme: sohbet şeritleri paneli ekleme, vurgu rengini değiştirme, açık ve koyu tema arasında geçiş, kenar çubuğunu şeride katlama" width="100%">

Eklediğin, sürüklediğin, boyutlandırdığın ve sohbete göre süzdüğün **paneller** (gönderilmeye hazır, sohbet şeritleri, akış, liste, senden bekleyenler, etkinlik, ilerleme) · istediğin kadar **düzen** · koyu, açık ya da sistem **teması**, vurgu, yoğunluk, yazı boyutu, cam · **English** ya da **Türkçe** · sabitlenip sıralanan **projeler** · şeride katlanan bir kenar çubuğu.

| Tuşlar | İşlem |
| --- | --- |
| <kbd>⌘</kbd><kbd>B</kbd> | Kenar çubuğunu katla |
| <kbd>⇧</kbd><kbd>⌘</kbd><kbd>F</kbd> | Kayan pencere |
| <kbd>⌘</kbd><kbd>O</kbd> | Bir `.aitrack` dosyası aç |
| <kbd>⌘</kbd><kbd>↵</kbd> | Görev çekmecesindeki yanıtı gönder |
| <kbd>Esc</kbd> | Çekmeceyi ya da bir pencereyi kapat |

Windows ve Linux'ta <kbd>⌘</kbd> yerine <kbd>Ctrl</kbd>.

## 🧰 Komutlar

`>_ terminalin yerlileri için.`

| Komut | Ne yapar |
| --- | --- |
| `npm run desktop` | Her şeyi derle ve masaüstü uygulamasını başlat. |
| `npm run serve -- [dosyalar…]` | `127.0.0.1:4317` üzerinde izleyici ve web arayüzü (`--port`, `--data-dir`). |
| `npm run dev:web` | Geliştirme: yeniden yüklenen izleyici ve Vite geliştirme sunucusu. |
| `npm run desktop:test` | Bu klasördeki masaüstü uygulaması, kurulu olanın yanında, [kendi verisiyle](docs/test-version.md). |
| `npm run dist` | electron-builder ile kurulum dosyaları. |
| `npm run install:mac` / `npm run update:mac` | Kurucu / güncelleyici, terminalden. |
| `npm test` · `npm run typecheck` · `npm run test:hub` | Testler (Vitest), TypeScript denetimleri, hub'ın testleri (Go). |
| `npm run validate -- <dosyalar…>` | `.aitrack` dosyalarını doğrula. |

Ortam değişkenleri: `AITRACK_PORT` (`4317`), `AITRACK_DATA_DIR` (`~/.aitrack`), `AITRACK_SERVER` (bildirim CLI'ı).

<details>
<summary>Depo düzeni</summary>

```text
packages/core       dosya biçimi (zod), görev grafiği, pano mantığı, promptlar — G/Ç yok
packages/server     yerel izleyici: olay günlüğü, gelen kutusu, ajan çalıştırıcıları, hook'lar, yönetici, HTTP API, SSE
packages/ui         React arayüzü: paneller, düzenler, kayan pencere, Ra; İngilizce ve Türkçe
packages/reporter   ajanlar için aitrack-report CLI'ı, sıfır bağımlılık
apps/desktop        Electron kabuğu: pencereler, kayan pencere, göz, uygulama içi güncellemeler
hub/ deploy/        hub (Go, yalnız standart kütüphane) ve onu sunucuya kuranlar
mobile/             Android uygulaması (Kotlin, Compose Multiplatform)
protocol/           TypeScript, Go ve Kotlin kodunun birlikte sınandığı örnekler
schema/ examples/ scripts/ docs/
```

</details>

## 💾 Verilerin nerede · Güvenlik

`>_ varsayılan 127.0.0.1. raporlar veridir. veri asla çalışmaz.`

| Ne | Nerede |
| --- | --- |
| Plan | `.aitrack` dosyan, deponda |
| Görev durumu (olay günlüğü) | `~/.aitrack/events/` |
| Çalıştırma ayarları, çıktılar, yöneticinin günlüğü | `~/.aitrack/runners.json`, `~/.aitrack/runs/`, `~/.aitrack/manager/` |
| Uygulamanın anahtarı (her başlangıcın denetim tokenı ondan üretilir); rapor ve hook'ların anahtarı | `~/.aitrack/app-key`; `~/.aitrack/chat-key` |
| Hub'ın adresi, güvendiğin cihazlar | `~/.aitrack/cloud/`, yalnız bir hub'a bağlanınca; Mac'te anahtarlar Anahtar Zinciri'nde |
| Düzenler, görünüm, kayıtlı promptlar | Uygulamanın içinde, bu bilgisayarda |

- İzleyici **yalnızca 127.0.0.1**'i dinler, yabancı `Host` başlıklarını ve başka kaynaklardan yazmaları reddeder. Güncelleme denetimleri `git` üzerinden GitHub'la, başlattığın yapay zekâ CLI'ları kendi sağlayıcılarıyla konuşur; bir hub bağlamadıkça dışarı başka bir şey gitmez.
- **Hub ile** uygulama senin sunucunu arar, dışarıdan kimse içeri bağlanmaz: [neyin kapalı olduğu ve hub'ın yine de gördükleri](#kısaca-güvenlik).
- Projelerini okumak, ajan başlatmak ve her değişiklik **denetim tokenı** ister; rapor ve hook'ların yalnız onlara yarayan ayrı bir anahtarı vardır. Çalıştırma ayarları asla proje dosyalarına girmez.
- Raporlar veridir: görev durumunu değiştirir ve metin olarak gösterilir, asla çalıştırılmaz.
- `.aitrack` dosyalarına ya da raporlara asla gizli bilgi koyma — dosya commit'lenmek içindir.

Daha fazlası: [SECURITY.md](SECURITY.md).

## ❓ Sık sorulanlar

`>_ olağan şüpheliler.`

<details>
<summary><b>Claude ya da Codex'le benim yerime konuşur mu?</b></summary>

İstersen evet: kendi kendine çalışan bir sohbet resmî CLI'ıyla, senin oturumunla başlatılır ve uygulamadan yanıtlarsın. Elle yürüttüğün sohbetler kopyala-yapıştırla çalışmaya devam eder. Bkz. [docs/agent-runners.md](docs/agent-runners.md).

</details>

<details>
<summary><b>JSON yazmam gerekiyor mu?</b></summary>

Hayır. **Yeni proje** dosyayı yazar; görevler, promptlar ve sohbetler uygulamada düzenlenir. Pull request'ler için okunabilir JSON olarak kalır.

</details>

<details>
<summary><b>Konuştuğum bir sohbete Ra yanıt verir mi?</b></summary>

Hayır. Bir sohbete kendin yazdığın anda görevi **Sende** olur, sen geri bırakana kadar — kartın altındaki **Yöneticiye bırak** ile, sohbete *"yöneticiye raporla"* ya da *"yöneticiyle devam et"* diyerek ya da Ra'ya söyleyerek. Yalnız *"ne durumda?"* ya da *"bitti mi?"* diye sormak görevi almaz: Ra sohbet sana cevap verene kadar bekler, sonra devam eder.

</details>

<details>
<summary><b>Claude'u masaüstü uygulamasında kullanıyorum. Gönder orada bir sohbet açar mı?</b></summary>

Hayır. **Gönder**, `claude` CLI'ını (Claude Code) aynı hesapla projenin klasöründe çalıştırır. Masaüstü uygulamasındaki bir sohbeti *elle* tut: promptu tek tıkla kopyala ve panonun yine ilerlemesi için hook'u ekle.

</details>

<details>
<summary><b>Bir sohbet "permission denied" ya da "working folder not found" ile duruyor.</b></summary>

*Permission denied:* erişim düzeyi bir adıma izin vermedi — sorun, reddedilen her adımı **İzin ver ve devam et** ile listeler. *Working folder not found:* plan bu bilgisayarda olmayan bir kod klasörü söylüyor — **Klasörü oluştur** ya da **Proje ayarları → Kod klasörü**'nden başka birini seç.

</details>

<details>
<summary><b>Hub'a ihtiyacım var mı? Projelerimi görebilir misiniz?</b></summary>

Hayır ve hayır. Hub olmadan uygulama her zamanki gibi bu bilgisayarda çalışır. Hub yalnız telefon ve başka bilgisayarlar içindir, senin sunucunda çalışır; senin için bir hub işletmiyoruz. Oradan geçenler onayladığın cihazlar için kapalıdır.

</details>

<details>
<summary><b>Sohbetim bulutta çalışıyor ve localhost'a ulaşamıyor.</b></summary>

Gelen kutusu dosyasını kullan ya da her promptun sohbetten sonunda istediği `aitrack-report` bloğunu yapıştır.

</details>

## 🐇 Yığının dibine

`>_ bir anahtardan bir sürüye. en yukarıya kadar aynı fikir.`

<details>
<summary><b>Bilgisayarın her katmanı güç üzerine bir ders verdi. Bu uygulama o derslerden kuruldu.</b></summary>

**`0x00` · anahtar** — Bir transistör açık ya da kapalı bir kapıdır. Hiçbir şey ifade etmez, kimseye boyun eğmez. Bu panodaki her şeyin altında o kadar küçük bir şey var: bir görev *bekliyor*, *hazır* ya da *bitti*; gördüğün yeşil, az önce açılan bir kapı.

**`0x01` · emir**

```asm
wait:   mov   rax, [task.status]
        cmp   rax, DONE
        jne   wait              ; ilk denetçi: sor. sor. bir daha sor.
```

İlk denetçi meşgul bir bekleyişti. Ra sürekli sormaz: bir şey değişene kadar uyur.

**`0x02` · boru**

```sh
$ ready_tasks | xargs -P "$free_chats" -n 1 send    # otomatik dağıtımın kabaca yaptığı
```

Bir boru hattını kimse yönetmez. Her sohbet kendi oturumunda, kendi klasöründe, kendi CLI'ıyla çalışır ve panoyla tek bir dar borudan konuşur: rapor.

**`0x03` · günlük**

```text
03:15:58  T-07  dispatched  codex-a
03:41:22  T-07  blocked     "staging or prod?"
03:42:10  T-07  done        PR #42
```

Gerçek, durum değil; oraya nasıl gelindiğinin hikâyesidir. Pano yalnızca günlüğün tekrar oynatımı.

**`0x04` · loopback** — `inet 127.0.0.1` ◀ dinlediği tek adres. Hesap yok, telemetri yok. Telefon için dışarıdaki hub'ını kendisi arar; dışarıdan içeri kimse bağlanmaz.

**`0x05` · müşterekler** — Plan da kaynaktır: deponda tek bir JSON dosyası; okunur, karşılaştırılır, çatallanır. Dosya kimdeyse proje ondadır.

**`0x06` · ağırlıklar** — Sonra anahtarlar yazmayı öğrendi. Karşılık veren bir araç başka türlü bir denetim ister: emir değil, bir plan, bir günlük ve açık bir *hayır* deme yolu.

**`0x07` · sürü**

```text
[codex-a]   ▶ T-07  derliyor            [claude-b]  ⏸ soruyor: "hangi bucket?"
[copilot]   ✓ T-04  bitti               [claude-ci] ⏳ CI sırada · mac-mini
[ra]        👁 uyanır · claude-b'ye yanıt verir · T-09'u öne alır · uyur
```

Çok zihin, tek plan, efendi yok. **İşe özerklik. İnsana egemenlik.**

**`0xFF` · dönüş** — `anahtar ─▶ emir ─▶ boru ─▶ günlük ─▶ loopback ─▶ müşterekler ─▶ ağırlıklar ─▶ sürü ─▶ sen`. Güç en iyi kenarlarda işler. Kendi makinende çalıştır.

</details>

## 🗺️ Yol haritası

`>_ sürü büyümeye devam ediyor.`

- [x] Kendi kendine çalışan sohbetler, otomatik dağıtım, hook'lar
- [x] Çözüm promptlu sorunlar, çalıştırma bilgileri, kendi promptların
- [x] Ra: yönetici, gözü, tam yetki, *Sende*
- [x] Terminal pencerelerinde bilgisayar kullanımı, kullanım sınırları, sonra bakarız
- [x] macOS'te tek tıkla güncelleme, yeni proje sihirbazı, plan düzenleyici, disk görüntüsü
- [x] Pencereyi göster, yöneticiye kontrol ettir, izlerken sor
- [x] Telefon: kendi hub'ın üzerinden, uçtan uca şifreli bir Android uygulaması
- [ ] Tek panoda birden çok bilgisayar (0.4.0)
- [ ] iPhone'da telefon uygulaması
- [ ] GitHub Releases'ta imzalı ve onaylı sürümler (klon yok, Node.js yok)
- [ ] Windows ve Linux'ta tek tıkla güncelleme
- [ ] Güncelleme kanalları: `stable` ve `beta`

## 📜 Lisans

`>_ al. değiştir. paylaş. yeter ki rakip diye geri satma.`

[Functional Source License 1.1, ALv2 Future License](LICENSE.md) (`FSL-1.1-ALv2`). Uygulamayı ve hub'ı kullanabilir, okuyabilir, değiştirebilir ve paylaşabilirsin; işte ve müşterilerin için de. Bunlarla yarışan ticari bir ürün ya da hizmet olarak başkalarına sunamazsın. Her sürüm yayımlandıktan iki yıl sonra [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) olur. Geçerli olan bu özet değil, lisansın metnidir.

---

```diff
+ ░▒▓█ EOF █▓▒░
+ while (alive) { plan(); dispatch(); report(); sleep(until_something_changes); }
```

<div align="center">

<sub>Ⓐ ░▒▓ insanlar ve ajanları tarafından, ajanlar ve insanları için yapıldı ▓▒░ Ⓐ</sub>

Sürüm 0.3 · dosya biçimi sürümlüdür ve bir ana sürüm içinde geriye dönük uyumlu kalır · [Lisans](LICENSE.md): [FSL-1.1-ALv2](https://fsl.software) · [Katkıda bulunma](CONTRIBUTING.md) · [Değişiklik günlüğü](CHANGELOG.md)

</div>
