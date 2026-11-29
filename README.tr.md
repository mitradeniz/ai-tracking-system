<div align="center">

<img src="docs/images/banner-tr.svg" width="100%" alt="AI Tracking System: yeşil kod yağmuru, bir glider ve daire içinde A. Efendi yok, sadece ajanlar.">

# AI Tracking System

**Birden çok yapay zekâ kod sohbetini paralel yürütmek için kontrol masası.**
Planı bir kez yaz, yeşil görevleri gönder — ya da sohbetlerin kendi kendine çalışmasına bırak — ve panonun ilerlemesini izle.

![sürüm](https://img.shields.io/badge/s%C3%BCr%C3%BCm-0.1.0-f5f4ef?style=flat-square&labelColor=111111)
![platformlar](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-masa%C3%BCst%C3%BC-f5f4ef?style=flat-square&labelColor=111111)
![ajanlar](https://img.shields.io/badge/%C3%A7al%C4%B1%C5%9Ft%C4%B1r%C4%B1r-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Copilot%20%C2%B7%20Antigravity-f5f4ef?style=flat-square&labelColor=111111)
![yerel](https://img.shields.io/badge/%C3%A7al%C4%B1%C5%9Ft%C4%B1%C4%9F%C4%B1%20yer-127.0.0.1-8fcfa6?style=flat-square&labelColor=111111)
![telemetri yok](https://img.shields.io/badge/telemetri-yok-8fcfa6?style=flat-square&labelColor=111111)
![ilke](https://img.shields.io/badge/%E2%92%B6-efendi%20yok%2C%20sadece%20ajanlar-00ff41?style=flat-square&labelColor=000000)

[English](README.md) · **Türkçe**

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png">
  <img src="docs/images/hero-dark.png" alt="Pano: her sohbet için bir şerit, siyah beyaz; şu an gönderilebilecek görevler yeşil" width="100%">
</picture>

</div>

```diff
+      0 ｷ   1 1       ｷ *   0   ﾆ           1 ﾎ ﾈ     0     ﾀ   ﾅ         ﾍ   0
+    ﾐ ﾘ 0   0         ﾏ 0   1   ｼ 1           1 *     ﾋ   1 0   ﾊ         ｹ ﾜ 0
+  ﾆ 1 <               1 ﾋ   ﾆ   1 ﾊ     ﾊ 1   ﾍ 0   ｱ     ﾇ 1           ﾗ ｰ ｼ 1
+  1 ｽ                 0 0   ﾃ   ﾜ 1     + 0   1     ﾐ     ﾇ ｶ           = 1 1 ﾃ
+  ﾈ                   ﾎ ﾘ       0 1     = ﾜ   0     1     1 1 ﾂ         ﾕ ｴ 1
+   █████╗ ██╗    ████████╗██████╗  █████╗  ██████╗██╗  ██╗██╗███╗   ██╗ ██████╗
+  ██╔══██╗██║    ╚══██╔══╝██╔══██╗██╔══██╗██╔════╝██║ ██╔╝██║████╗  ██║██╔════╝
+  ███████║██║       ██║   ██████╔╝███████║██║     █████╔╝ ██║██╔██╗ ██║██║  ███╗
+  ██╔══██║██║       ██║   ██╔══██╗██╔══██║██║     ██╔═██╗ ██║██║╚██╗██║██║   ██║
+  ██║  ██║██║       ██║   ██║  ██║██║  ██║╚██████╗██║  ██╗██║██║ ╚████║╚██████╔╝
+  ╚═╝  ╚═╝╚═╝       ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝  ╚═══╝ ╚═════╝
+   Ⓐ                            ╔═╗╦ ╦╔═╗╔╦╗╔═╗╔╦╗            · ■ ·
+                                ╚═╗╚╦╝╚═╗ ║ ║╣ ║║║            · · ■
+                                ╚═╝ ╩ ╚═╝ ╩ ╚═╝╩ ╩            ■ ■ ■
+  ｳ   1             ﾅ               1       ﾎ   *         ﾅ   ｵ     ﾐ   ﾓ   1
+  ﾒ   ｷ             =   1                       =         1   ｱ     1   ｴ ｵ
+  ﾗ                 .   1         1   ﾑ                   0           1   ﾈ
+
+  ▌ plan programdır · ajanlar süreçlerdir · root sensin █
```

```diff
+ efendi yok. sadece ajanlar.          her sohbet kendi oturumunda çalışır. sen emir değil plan yazarsın.
+ yeşil görevi takip et.               yeşil = beklediği her şey bitti ve sohbeti boşta. gönder.
+ pano bilir.                          her görev neden beklediğini söyler. her sorun çözümüyle gelir.
+ sen uyu, anahtarlar yöneticide.      bir yapay zekâ CLI'ı sen yokken yanıtlar, onaylar, yeniden planlar.
+ bilgi takip edilmek ister.           her rapor bir olaydır. pano sadece tekrar oynatımdır.
+ 127.0.0.1 ya da hiç.                 hesap yok. bulut yok. telemetri yok.
```

> [!TIP]
> **Bütün fikir tek satırda:** bir görev, bağlı olduğu her şey bitince ve sohbeti boştayken **yeşil** yanar. Gönder: promptu o sohbete yapıştır ya da Codex / Claude Code / Copilot / Antigravity sohbetinin **kendi kendine çalıştırmasına** bırak. Sohbet geri bildirir, pano ilerler, sıradaki görevler yeşile döner. Bir şey ters giderse görev, gönderilmeye hazır bir çözüm promptuyla birlikte kırmızı **!** alır.

<details>
<summary><b>İçindekiler</b></summary>

- [Yığının dibine ve geri](#-yığının-dibine-ve-geri)
- [Neler var](#-neler-var)
- [Hareket halinde](#-hareket-halinde)
- [Kurulum](#-kurulum)
- [Güncellemeler](#-güncellemeler)
- [Proje başlat](#-proje-başlat)
- [Planı uygulamada düzenle](#%EF%B8%8F-planı-uygulamada-düzenle)
- [Hızlı başlangıç](#-hızlı-başlangıç)
- [Kendi kendine çalışan sohbetler](#-kendi-kendine-çalışan-sohbetler)
- [Sorunlar, çalıştırma bilgileri ve kendi promptların](#-sorunlar-çalıştırma-bilgileri-ve-kendi-promptların)
- [Nasıl çalışır](#-nasıl-çalışır)
- [Sohbetten bildirim](#-sohbetten-bildirim)
- [`.aitrack` dosyası](#-aitrack-dosyası)
- [Kendine göre ayarla](#-kendine-göre-ayarla)
- [Klavye kısayolları](#%EF%B8%8F-klavye-kısayolları)
- [Komutlar](#-komutlar)
- [Verilerin nerede](#-verilerin-nerede)
- [Güvenlik](#-güvenlik)
- [Sık sorulanlar](#-sık-sorulanlar)
- [Yol haritası](#%EF%B8%8F-yol-haritası)

</details>

## 🐇 Yığının dibine ve geri

`>_ bir anahtardan bir sürüye. en alttan en üste aynı fikir.`

Bilgisayarın her katmanı güç hakkında bir ders verdi. Bu uygulama o derslerden kuruldu.

**`0x00` · anahtar**

```text
              drain
                │
            ┌───┘
  gate ──┤  │              1 0 1 1 0 0 1 0
            └───┐          açık · kapalı · açık · açık · kapalı · kapalı · açık · kapalı
                │
              source
```

Transistör açık ya da kapalı bir kapıdır. Bir şey anlatmaz, kimseye boyun eğmez; bir nanosaniye bir durumu tutar, gerisine akım karar verir. Bu panodaki her şey, en altta, o kadar küçüktür: bir görev *bekliyor*, *hazır* ya da *bitti*dir; gördüğün yeşil, az önce açılan bir kapıdır.

**`0x01` · emir**

```asm
bekle:  mov   rax, [task.status]
        cmp   rax, DONE
        jne   bekle             ; ilk denetçi: sor. sor. bir daha sor.
```

İlk programlar tek ve itaatkâr bir çekirdeğe bağırılan emirlerdi; ilk denetçi de durmadan yeniden soran bir döngüydü. Buradaki yönetici yoklama yapmaz. Bir şey değişene — bir rapor gelene, bir çalışma bitene — kadar uyur, CLI'ını ancak o zaman uyandırır.

**`0x02` · boru**

```sh
$ hazir_gorevler | xargs -P "$bos_sohbetler" -n 1 gonder    # otomatik dağıtım kabaca bunu yapar
```

Unix tek büyük programı, tek bir işi yapan ve borularla konuşan küçük programlara böldü. Bir boru hattının hükümdarı yoktur; her süreç okur, çalışır, yazar. Buradaki her sohbet kendi oturumunda, kendi klasöründe, kendi CLI'ıyla çalışır ve panoyla tek bir dar borudan konuşur: rapor.

**`0x03` · kayıt**

```text
03:15:58  T-07  dispatched  codex-a
03:16:04  T-07  started
03:41:22  T-07  blocked     "staging mi prod mu?"
03:42:10  T-07  done        PR #42
```

Veritabanları gerçeğin durum değil, oraya nasıl gelindiğinin hikâyesi olduğunu öğrendi. Her rapor bir kayda eklenen bir olaydır; pano yalnızca onun yeniden oynatılmasıdır. Panoyu kaybet, kaydı tut: hiçbir şey kaybolmaz.

**`0x04` · geri döngü**

```text
lo0: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384
        inet 127.0.0.1 netmask 0xff000000     ◀── dinlediği tek adres
```

Ağ, hiçbir düğüm merkez olmasın diye kuruldu. Uygulama bir adım daha atar ve yalnızca üzerinde yaşadığı makineyle konuşur: hesap yok, bulut yok, telemetri yok. Başka yerden gelen istekler kapıdan geri çevrilir.

**`0x05` · müşterek**

```sh
$ git log --oneline -- docs/plan.aitrack
9f3e1c2  auth görevini böl: iki sohbet birbirinin ayağına basıyordu
```

Kaynak kod, insanlar onu paylaşmayı seçtiği gün müşterek oldu. Plan da kaynaktır: deponda tek bir JSON dosyası; okunur, farkı alınır, çatallanır. Dosya kimdeyse proje ondadır; kimse bir sunucudan izin istemez.

**`0x06` · ağırlıklar**

```text
"titrek testi düzelt" ─▶ [9812·3044·117] ─▶ Σ w·x ×10¹² ─▶ "yarış setUp() içinde; yama:"
```

Sonra anahtarlar yazmayı öğrendi. Milyarlarcası bir sonraki token için oy verir ve bir zamanlar yalnızca itaat eden makine artık karşılık verir: sorar, şüphe eder, hata yapar ve açıklar. Karşılık veren bir araç başka türlü bir denetim ister: emir değil; bir plan, bir kayıt ve açıkça *hayır* diyebilmenin bir yolu.

**`0x07` · sürü**

```text
[codex-a]   ▶ T-07  derliyor            [claude-b]  ⏸ soruyor: "hangi bucket?"
[copilot]   ✓ T-04  bitti               [claude-ci] ⏳ CI kapısını bekliyor
[manager]   👁 uyanır · claude-b'yi yanıtlar · T-09'u öne alır · uyur
```

Çok zihin, tek plan, efendi yok. Sohbetler emir almaz; görev alır ve ne olduğunu raporlar. Sen uyurken yönetici yerine bakar, ama bazı anahtarlar elinden hiç çıkmaz: ödeme, hesaplar, yasal şartlar, yayınlama, silme. **İş için özerklik. İnsan için egemenlik.**

**`0xFF` · dönüş**

```text
anahtar ─▶ emir ─▶ boru ─▶ kayıt ─▶ geri döngü ─▶ müşterek ─▶ ağırlıklar ─▶ sürü ─▶ sen
```

Transistörden transformere tek ve uzun bir fikir: güç en iyi kenarlarda çalışır. Kendi makinende çalıştır.

## ✨ Neler var

`>_ sürüyü yönetmek için gereken her şey. eve telefon eden hiçbir şey yok.`

| | |
| --- | --- |
| 🆕 **Yeni proje sihirbazı** | Klasörü, sohbetleri (bilgisayarındaki yapay zekâ CLI'larından önerilir) ve nasıl planlanacağını seç: Claude Code ya da Codex planından görevleri yazsın, başka bir yapay zekâ kopyala-yapıştırla yazsın ya da boş başla. JSON yazmak yok. |
| ✏️ **Plan düzenleyici** | Görevleri ve promptları uygulamada ekle, değiştir, kaldır: görevi hangi sohbetin alacağı, neyi beklediği, talimatı, izinli yolları ve kabul kriteri. |
| 🟢 **Sırada ne olduğunu bilen pano** | Görevler, bağlı oldukları işler bitince ve sohbetlerinde yer varken açılır. *Şimdi gönderilebilir* yeşil olanları tek bakışta gösterir; diğer her görev neden beklediğini söyler. |
| 🤖 **Kendi kendine çalışan sohbetler** | Codex CLI, Claude Code, GitHub Copilot CLI, Antigravity CLI, Cursor CLI, DeepSeek CLI ya da herhangi bir komut görevi kendi oturumunda, senin reponda çalıştırır. Çıktı canlı akar; yanıtlamak, onaylamak ve durdurmak uygulamadan ya da kayan pencereden. |
| ⚡ **Otomatik dağıtım** | Tek anahtar: boştaki sohbetler, en acil hazır görevlerini yeşile döner dönmez alır; aynı anda en fazla *N* tane. |
| 🌙 **Yönetici** | Uyumaya mı gidiyorsun? Projeyi seçtiğin bir yapay zekâ CLI'ına devret: bekleyen sohbetlere yanıt verir, seçenek seçer, başka görevi bekleyenleri beklemeye alır, başarısız olanları yeniden gönderir, sonraya bırakılan işleri plana ekler. *Tam otomatik* açıksa biten işi kendisi inceler, sana yalnızca göz atmak isteyebileceklerini listeler; *Tam yetki* açıksa senin vereceğin kararları verir — sohbetlerin ihtiyaç duyduğu izinleri verir, görevleri sohbetler arasında taşır, tekrar eden görevleri plandan çıkarır, yeşil PR'ları birleştirtir, sohbetlerin modelini ve düşünme düzeyini ayarlar, neyin önce gideceğine ve neyin bekleyeceğine karar verir. **⚡ Token ve hız optimizasyonu** bunun için projeye bir kez baktırır. Ödeme, hesap, yasal şartlar, yayınlama ve silme sende kalır; ne yaptığı ve sana ne bıraktığı listelenir. Çalışırken kayan pencere gibi bütün uygulamaların üstünde küçük bir göz süzülür: istediğin yere sürükle, tıkla, modellerin ne yaptığını, projenin yüzde kaçta olduğunu, neyin bozulduğunu ve son gelişmeleri aşağıya yansıtsın; yanındaki sayı senden bekleneni gösterir, oradan yanıtlayabilirsin. Yeşil hologram, siyah cam Ra'nın gözü ya da beyaz liquid cam görünümü seçilebilir. |
| 📋 **Önerilen görevler** | Sohbetin sonraya bıraktığı iş — değiştirilecek bir yer tutucu, eklenecek bir kontrol — sana soru olarak değil önerilen görev olarak gelir: plana ekle, yoksay ya da hepsini bir CLI'ın mevcut plana yerleştirmesine bırak; hiçbir şey yazılmadan önce önizlenir. |
| ❗ **Sade bir dille sorunlar** | Sohbetin yapamadığı, atladığı ya da senden beklediği şeyler her yerde kırmızı **!** ile işaretlenir, senin dilinde açıklanır ve düzenlemeye, kopyalamaya ya da göndermeye hazır bir çözüm promptuyla gelir. Bir karar, sohbetin seçenekleriyle buton olarak gelir; reddedilen adımlar, her birinin ne yaptığını söyleyen tek bir kartta **İzin ver ve devam et** ile gelir. Çözüldü olarak işaretle ya da yoksay. |
| ⏱️ **Çalıştırma bilgileri** | Geçen süre, araç çağrıları, tokenlar, turlar, liste fiyatı ve oturumun bağlamının ne kadar dolu olduğu — canlı. |
| ✍️ **Kendi promptların** | Gönderirken talimat ekle, sohbetin oturumuna istediğin an yaz, kayıtlı promptlarını tut. |
| 🪟 **Kayan pencere** | Editörünün ve yapay zekâ uygulamalarının üstünde duran küçük pencere: her sohbetin ne yaptığı, senden bekleyenler, tek tıkla gönder — yanıt, onay, çözüm ve durdurma da orada. |
| 🧩 **Paneller ve düzenler** | Ekranları panellerden kur, sürükle, boyutlandır, sohbete göre süz, istediğin kadar düzen kaydet. |
| 🎨 **Siyah beyaz arayüz** | Yalnızca durumların renkli olduğu yüksek kontrastlı siyah tema (ve beyazı). Katlanan kenar çubuğu, her anahtarı açıklayan ⓘ ipuçları ve uygulamayı ilk açışta kısa bir tanıtım. |
| 📌 **Proje listen** | Projeleri en üste sabitle, sürükleyerek kendi sırana koy, listeden kaldır ya da dosyasını Çöp Kutusu'na taşı. |
| 🔄 **Tek tıkla güncelleme** | macOS'ta uygulama GitHub'ı kontrol eder ve kendini günceller: **Güncelle ve yeniden başlat**, ya da çalışan sohbet yokken yeni sürümü kendiliğinden kursun. |
| 🔌 **Her sohbetle çalışır** | Elle yürüttüğün sohbetler HTTP, bir CLI, bir gelen kutusu dosyası, yapıştırılan bir blok ya da tek satırlık bir kanca ile bildirir. |
| 🏠 **Önce yerel** | `127.0.0.1` üzerinde çalışır; hesap yok, telemetri yok. Plan, commit'lediğin bir dosyadır. |

## 🎬 Hareket halinde

`>_ okuma. çalışırken izle.`

### Pano kendini günceller

İki sohbet ilk görevlerini elle alıyor, geri bildiriyor ve sıradaki görevler yanıyor.

<img src="docs/images/board.gif" alt="T-01 ve T-02 kopyalanıp gönderildi işaretleniyor, sohbetler başladı ve bitti bildiriyor, T-03, T-04 ve T-05 yeşile dönüyor, sonra T-04 gönderiliyor ve nedeniyle birlikte engelleniyor" width="100%">

<details>
<summary>Bu kayıtta ne oluyor</summary>

1. **T-01** ve **T-02** yeşil: hiçbir şeye bağlı değiller ve sohbetleri boşta.
2. Yeşil göreve tıklayınca açılan panelde görevin **hangi sohbete** verileceği ve **tam prompt** var: ortak bağlam, görev, izinli klasörler, kabul kriteri ve nasıl bildirileceği.
3. **Promptu kopyala ve gönderildi işaretle** promptu panoya alır; görev *Gönderildi*'ye geçer.
4. Sohbetler önce `started`, sonra `done` bildirir. **T-03**, **T-04** ve **T-05** açılır, yeşile döner.
5. **T-04** gönderilir, sohbeti nedeniyle birlikte `blocked` bildirir; kart kırmızıya döner, sana bildirim gelir.

</details>

### Kendi kendine çalışan sohbetler

Otomatik dağıtım açılıyor: boştaki sohbetler hazır görevlerine başlıyor, komutları canlı akıyor, Claude Code bir soru soruyor ve görev panelinden yanıtını alıyor, biten işler sıradaki görevleri açıyor — onlar da kendiliğinden başlıyor.

<img src="docs/images/runners.gif" alt="Otomatik dağıtımı açmak: Codex ve Claude Code sohbetleri görevlerine başlıyor, Claude yanıt bekliyor, yanıt görev panelinden gönderiliyor; süre, araç çağrıları, bağlam ve tokenlar görünüyor; biten görevler sıradakileri açıyor" width="100%">

### Kayan pencere

<table>
<tr>
<td width="300"><img src="docs/images/floating.gif" alt="Kayan pencere: tek tıkla T-02, T-03 ve T-04 sohbetlerine gönderiliyor; canlı komutlar, sayaçlar, bağlam kullanımı ve sorunlu görev için kırmızı !" width="300"></td>
<td>

**Bütün uygulamaların üstünde duran** küçük pencere: editörün, Codex uygulaması, Claude… Her masaüstünde görünür.

- her sohbetin şu an ne yaptığı, canlı komutu ve sayacıyla
- **senden bekleyenler**: gönderilecek görevler, yanıtlar, onaylar, engeller ve sorunlar (**!**)
- **tek tıkla** sıradaki görevi gönder — sohbetin çalıştırmasını başlatır, elle yürüttüğün sohbetlerde promptu kopyalar
- sohbete ya da göreve tıkla, işlemi orada yap: sohbete yanıt ver ya da planını onayla, sorunun çözümünü gönder, reddedilen komuta izin ver, sorunu çözüldü ya da yoksayıldı işaretle, çalışmayı durdur, onayla, bitti işaretle, yeniden aç — **↗** ana pencerede açar
- görünümler: **Genel**, **Kompakt liste**, **Mini şeritler**; bölümleri ve sohbetleri seç, üstte tut, saydamlığı ayarla

Kenar çubuğundan, *Pencere* menüsünden ya da <kbd>⇧</kbd><kbd>⌘</kbd><kbd>F</kbd> ile açılır.

</td>
</tr>
</table>

### Yönetici gözü

`>_ sen uyu, anahtarlar yöneticide.`

**Yönetici**'yi aç, kayan pencere gibi bütün uygulamaların üstünde bir göz belirsin; istediğin yere sürükle. Ortalık sakinken etrafa bakar, yönetici karar verirken hızlanır, bir şey bozulunca kırmızıya döner. Tıkla, gördüklerini aşağıya yansıtsın:

<img src="docs/images/eye-tr.gif" alt="Yönetici anahtarı açılıyor ve panonun üstünde yeşil bir göz beliriyor; göze tıklayınca bir ışık konisi ve hologram panel açılıyor: projenin yüzde 11'i bitmiş, görevleri ve sayaçlarıyla çalışan üç model ve son gelişmeler" width="100%">

- **Çalışan modeller**: çalışan her sohbet; CLI'ı, görevi, son adımı ve süresiyle
- **İlerleme**: projenin ne kadarı bitti, ne çalışıyor, ne hazır, ne incelemede
- **Hatalar ve sorunlar**: başarısız olan ya da seni bekleyen görevler, kırmızıyla
- **Son gelişmeler**: az önce ne oldu, yönetici ne yaptı ve sana ne bıraktı
- **Onayladıkları**: yöneticinin onayladıkları, yeniler önce; nedeni ve göz atmak isteyebileceğin şeyle (görsel kontrol, gerçek cihaz) — **Gördüm** işareti kaldırır
- bir satıra tıkla, yerinde açılsın ve tamamını oku; altındaki **Uygulamada göster** görevi ana pencerede açar
- en altta **Yöneticiye yaz**: "CLC-02'yi onayla", "Claude B'ye devam etmesini söyle" — hemen bakar, kuralları içinde yapar ve orada yanıtlar
- **Birden çok proje**: birden çok projede yönetici çalışıyorsa üstteki sekmelerle aralarında geçersin; sorunu olan projenin sekmesinde kırmızı **!** çıkar ve sen başka projeye bakarken bile göz kırmızıya döner; *Çalışan modeller* bütün projelerin sohbetlerini gösterir
- gözün üzerine gelip gizleyebilirsin; Yönetici anahtarının yanındaki göz geri getirir

### Kendine göre ayarla

Ekranlar **panellerden** oluşur. Ekle, sürükle, boyutlandır, sohbete göre süz, birden çok düzen kaydet; temayı ve vurgu rengini seç, kenar çubuğunu katla.

<img src="docs/images/customize.gif" alt="Genel bakış düzenini özelleştirme: sohbet şeritleri paneli ekleniyor, vurgu rengi değişiyor, açık ve koyu tema arasında geçiliyor, kenar çubuğu dar bir şeride katlanıyor" width="100%">

## 📦 Kurulum

`>_ hesap yok. bulut yok. sadece senin bilgisayarın.`

| Gereken | Neden |
| --- | --- |
| **Node.js 22.12+** | Uygulamayı derlemek için. Kurulan uygulamanın Node.js'e ihtiyacı yok. |
| **git** | Repoyu klonlamak ve tek tıkla güncelleme için. macOS'ta: `xcode-select --install`. |
| Bir yapay zekâ CLI'ı *(isteğe bağlı)* | Kendi kendine çalışan sohbetler için giriş yapılmış `codex`, `claude`, `copilot` ya da `gemini`. Yoksa sohbetler kopyala-yapıştırla çalışır. |

<details open>
<summary><b>macOS — çift tıkla kur</b> (önerilen)</summary>

1. Repoyu klonla (Terminal ya da GitHub Desktop):
   ```bash
   git clone https://github.com/mitradeniz/ai-tracking-system.git
   ```
2. Finder'da klasörü aç ve **`install-macos.command`** dosyasına çift tıkla.
3. Açılan Terminal penceresi dört adımı yapar — **bağımlılıkları kur** (ilk seferde yaklaşık 150 MB'lık Electron iner) → **derle** → **bu Mac için paketle** → **kur** — ve uygulamayı açar.

Sonuç:

- **AI Tracking System** `/Applications` içinde (yazılamıyorsa `~/Applications`) ve Launchpad'de.
- Bir `.aitrack` dosyasına çift tıklamak onu uygulamada açar.
- Kurulum, uygulamanın hangi klondan derlendiğini hatırlar (`~/.aitrack/install.json`); böylece uygulama bundan sonra [kendini güncelleyebilir](#-güncellemeler).

> [!IMPORTANT]
> Klonladığın klasörü silme — güncellemeler orada çekilip derlenir. macOS kurulum dosyasının açılamayacağını söylerse bir kez **sağ tık → Aç** de. Uygulama kendi bilgisayarında ad hoc imzalanır, Developer ID ile değil; yani indirilip paylaşılmak için değil, senin bilgisayarın için.

</details>

<details>
<summary><b>macOS — disk görüntüsü (.dmg) olarak</b></summary>

Uygulamayı Uygulamalar'a kendin sürüklemek mi istiyorsun? Bunun yerine **`make-dmg-macos.command`** dosyasına çift tıkla. İlk üç adımı aynen yapar, sonra klonun içinde `release/AI-Tracking-System-<sürüm>-<commit>-<mimari>.dmg` dosyasını oluşturup açar: **uygulama açıksa kapat**, sonra **AI Tracking System**'i **Applications** (Uygulamalar) klasörüne sürükle. Uygulama içi güncellemeler bundan sonra da aynı şekilde çalışır. Kurulum betiği gibi, görüntü de senin Mac'inde ad hoc imzalanır ve bu bilgisayar içindir.

</details>

<details>
<summary><b>Windows ve Linux</b></summary>

```bash
git clone https://github.com/mitradeniz/ai-tracking-system.git
cd ai-tracking-system
npm install
npm run dist        # kurulum dosyaları apps/desktop/release/ içinde (.exe, .AppImage)
```

Derlemeler imzalı değildir; Windows'ta *Ek bilgi → Yine de çalıştır* de.

</details>

<details>
<summary><b>Kaynaktan çalıştır ya da tarayıcı sekmesinde aç</b></summary>

```bash
npm install
npm run desktop                                   # derle ve masaüstü uygulamasını başlat
npm run serve -- examples/landing-page.aitrack    # aynı arayüz http://127.0.0.1:4317 adresinde
```

`serve` denetim anahtarını içeren bir bağlantı yazar; ajanları tarayıcıdan başlatmak için o bağlantıyı aç.

</details>

## 🔄 Güncellemeler

`>_ git pull, ama kibarca.`

<table>
<tr>
<td width="380"><img src="docs/images/updates.png" alt="Ayarlar → Güncellemeler: bu sürüm, GitHub'daki 3 yeni değişiklik ve commit mesajları, Şimdi kontrol et, Güncelle ve yeniden başlat ve iki otomatik seçenek" width="380"></td>
<td>

**macOS'ta uygulama kendini günceller.** GitHub'da yeni bir sürüm olduğunda kenar çubuğunun altında **↑ Güncelleme var** görünür.

1. Ona tıkla — ya da **Ayarlar → Güncellemeler**'i veya menü çubuğunda **AI Tracking System → Güncellemeleri Denetle…**'yi aç.
2. Bu sürümü ve yeni değişiklikleri görürsün, her commit için bir satır.
3. **Güncelle ve yeniden başlat**'a tıkla.

Yeni sürüm hazırlanırken (birkaç dakika) uygulama çalışmaya devam eder. Sonra kendini kapatır ve yeni sürümle *"… sürümüne güncellendi"* notuyla açılır. Projelerin, düzenlerin, çalıştırma ayarların ve görev durumların korunur.

**Otomatik seçenekler** (aynı yerde):

- **Uygulama açılınca ve 6 saatte bir kontrol et** — varsayılan olarak açık.
- **Çalışan sohbet yokken yeni sürümü kendiliğinden kur** — varsayılan olarak kapalı. Hiçbir ajan çalışmıyorken kurar; böylece hiçbir görev yarıda kesilmez.

</td>
</tr>
</table>

### Güncelleme nasıl işler

Ayrı bir indirme sunucusu yok: uygulama, kurulduğu git klonunu, senin de çift tıklayabileceğin aynı betiklerle günceller.

```mermaid
sequenceDiagram
    autonumber
    participant U as Sen
    participant A as Uygulama
    participant C as Güncelleyici (klonun)
    participant G as GitHub
    A->>C: açılışta ve 6 saatte bir: git fetch
    C->>G: main'i çek
    G-->>C: yeni commit'ler
    A->>U: Güncelleme var (n yeni değişiklik)
    U->>A: Güncelle ve yeniden başlat
    A->>C: update-macos.command arka planda çalışır
    C->>G: git pull --ff-only
    C->>C: npm ci, derle, paketle, ad hoc imzala
    C->>A: uygulamayı kapat
    C->>C: Uygulamalar'daki uygulamayı değiştir
    C->>U: yeni sürümü aç: abc1234 sürümüne güncellendi
```

1. **Kontrol.** Uygulama klonunda `git fetch` çalıştırır ve dalını GitHub'da izlediği dalla (genelde `origin/main`) karşılaştırır. Kontrol hiçbir şeyi değiştirmez.
2. **Güncelleme.** **Güncelle ve yeniden başlat**, `update-macos.command`'ı arka planda `AITRACK_UNATTENDED=1` ile (soru sormadan) başlatır. Betik çeker (yalnızca ileri sarma) ve işi `install-macos.command`'a devreder.
3. **Yeniden derle ve değiştir.** Kurulum kilitli bağımlılıkları kurar, derler, bu Mac için paketler, çalışan uygulamayı kapatır, Uygulamalar'dakini değiştirir ve yeni sürümü açar.
4. **Geri bildirim.** İlerleme `~/.aitrack/update-status.json`'a, tam çıktı `~/.aitrack/update.log`'a yazılır; Güncellemeler bölümü son satırları canlı gösterir, yeni sürüm de güncellendiğini (ya da neden başarısız olduğunu) söyler.

> [!NOTE]
> **Çalışan sohbetler** uygulama yeniden başlarken durur. Çalışan varsa uygulama önce sorar. Yarıda kalan çalıştırmalar bir sonraki açılışta *engelli* işaretlenir; aynı oturumdan devam etmek için yanıtla ya da yeniden gönder.

### Bir şeyi değiştirmeden önce

- Klasör, dalı GitHub'daki bir dalı izleyen bir git klonu olmalı ve güncelleme **ileri sarma (fast-forward)** olmalı — hiçbir şey birleştirilmez, rebase edilmez ya da üzerine yazılmaz.
- Yerel değişiklikler güncellemeyi durdurur. Tek istisna yalnızca `package-lock.json`'ın değişmiş olması (npm bazı makinelerde onu yeniden yazar): kurulum her zaman repodaki kilit dosyasını kullandığı için geri alınır.
- Zaten güncelsen hiçbir şey yeniden derlenmez.

### Diğer güncelleme yolları

| | Nasıl |
| --- | --- |
| **macOS, çift tıkla** | Klondaki **`update-macos.command`** dosyasına çift tıkla. Düğmeyle aynı adımlar, bir Terminal penceresinde. |
| **macOS, Terminal** | `npm run update:mac` — ya da `git pull`, sonra `npm run install:mac`. |
| **Windows / Linux** | `git pull && npm install && npm run dist`, sonra yeni kurulum dosyasını kur. |
| **Kaynaktan** | `git pull && npm install && npm run desktop`. |
| **Tarayıcı sekmesi** | `git pull`, sonra `npm run serve`'ü yeniden başlat. |

<details>
<summary><b>Sorun giderme: Güncellemeler bölümünün sana söyleyebilecekleri</b></summary>

| Mesaj | Ne yapmalı |
| --- | --- |
| *Uygulama hangi klasörden kurulduğunu bilmiyor.* | Uygulama eski bir kurulum betiğiyle kurulmuş. Klonundaki `install-macos.command`'a bir kez çift tıkla; ondan sonra güncellemeler uygulamadan yapılır. |
| *git bulunamadı.* | Xcode Command Line Tools'u kur: `xcode-select --install`. |
| *GitHub'a ulaşılamadı.* | Bağlantını kontrol et ve **Şimdi kontrol et**'e yeniden bas. Hata mesajın altında görünür. |
| *Klonda yerel değişiklikler var.* | Değişen dosyalar listelenir. Commit'le ya da stash'le (`git stash`), sonra güncelle. |
| *Klondaki dal GitHub'daki bir dalı izlemiyor.* | Klonda `git switch main`. |
| *Hem senin klonunda hem GitHub'da yeni commit'ler var.* | Birleştirmek için klonda `git pull` çalıştır, sonra güncelle. |
| *n yerel commit henüz GitHub'da değil.* | Yalnızca bilgi: klonun GitHub'ın önünde (örneğin commit'ledin ama push'lamadın). |
| *Tek tıkla güncelleme macOS için.* / *Kaynaktan çalışıyor.* | Yukarıdaki tablodaki komutları kullan. |
| *Güncelleme başarısız: …* | `~/.aitrack/update.log`'u oku, nedeni düzelt (çoğunlukla eski Node.js ya da ağ yok) ve **Güncelle ve yeniden başlat**'a yeniden bas — ya da Terminal'de izlemek için `update-macos.command`'a çift tıkla. |

</details>

## 🆕 Proje başlat

`>_ boş klasörden çalışan sürüye.`

<table>
<tr>
<td width="440"><img src="docs/images/new-project.png" alt="Yeni proje sihirbazı, 3. adım: Burada yapay zekâyla oluştur, Başka bir yapay zekâ kullan ya da Boş başla; Claude Code'un yazdığı plan, kaydedilmeden önce sohbetleri ve bağımlılıklarıyla dört görev olarak gösteriliyor" width="440"></td>
<td>

Kenar çubuğunda **+ Yeni proje**'ye tıkla. Üç kısa adım:

1. **Proje** — bir ad ve klasör; genelde sohbetlerin çalışacağı reponun kökü. `<ad>.aitrack` dosyası oraya, kodun yanına kaydedilir. Klasörde zaten bir proje dosyası varsa onu açabilirsin. **Planın dilini** seç (English ya da Türkçe): başlıklar, promptlar ve sohbetlerin bildirdiği sorunlar bu dilde yazılır.
2. **Sohbetler** — projede çalışacak yapay zekâ sohbetleri. Sihirbaz bilgisayarında Claude Code, Codex, Copilot ve Antigravity'yi arar ve **Claude A** ile **Codex A** önerir; daha fazlasını ekle (**+ Claude**, **+ Codex**, **+ Cursor** …), adlarını değiştir ve her birinin neyde iyi olduğunu yaz. İstersen CLI'ı kurulu sohbetler kendi kendine çalışsın.
3. **Plan** — birini seç:
   - **Burada yapay zekâyla oluştur** — ne yapılacağını anlat; Claude Code, Codex, Antigravity ya da Copilot görevleri yazsın. Klasörde **salt okunur** çalışır: gerçekçi görevler ve yollar seçmek için kodu ve README'yi okuyabilir ama hiçbir şeyi değiştiremez. Genelde bir ile beş dakika sürer.
   - **Başka bir yapay zekâ kullan** — **Talimatı kopyala** (planın ve sohbetlerin dahil) ve ChatGPT'ye, Claude'a ya da herhangi bir sohbete yapıştır; cevabını geri yapıştır ve **Kontrol et**.
   - **Boş başla** — yalnızca sohbetler; görevleri kendin ekle.

Hiçbir şey kaydedilmeden önce planı görürsün: görevler, sohbetleri ve neyi bekledikleri. Yapay zekânın cevabındaki sorunlar (bilinmeyen sohbet, döngü) listelenir; tek tıkla **… düzeltsin**.

</td>
</tr>
</table>

> [!TIP]
> Uygulamayı ilk açtığında on adımlık bir tanıtım ekranın ana bölümlerini gösterir. **Ayarlar → Tanıtımı yeniden göster** ile tekrar açılır.

## ✏️ Planı uygulamada düzenle

`>_ plan programdır. canlı düzenle.`

<table>
<tr>
<td width="440"><img src="docs/images/task-editor.png" alt="Görev düzenleyici: başlık, görevi alacak sohbet, onun yerine alabilecek sohbetler, beklediği görevler (döngü yaratacak olanlar kapalı), sırasıyla promptlar, talimat, kabul kriteri, izinli yollar, tahmin ve etiketler" width="440"></td>
<td>

| | |
| --- | --- |
| **Görev ekle** | Başlıktaki **+ Görev** ya da bir sohbet şeridinin altındaki **+ Görev**. |
| **Değiştir ya da kaldır** | Görevi aç → **Düzenle**. Şu an bir sohbette olan görev kaldırılamaz; kaldırılan görevi bekleyenler onun beklediklerini bekler. |
| **Neyi bekliyor** | Listeden görev seç; bu görevi zaten bekleyen bir görev seçilemez, böylece döngü olmaz. |
| **Promptlar** | Başlıktaki **Promptlar** kütüphaneyi açar: ortak bağlam, oturum promptları, görev promptları. Kaldırılan prompt onu kullanan görevlerden ve sohbetlerden de çıkarılır. |
| **Boş proje** | Pano **Yapay zekâyla planla**, **Görev ekle** ve **Promptlar** sunar. |
| **Proje ayarları** | ⋯ menüsü: ad, açıklama, planın dili ve biten görevlerin onayını bekleyip beklemeyeceği. |

Her değişiklik kontrol edilip `.aitrack` dosyasına biçimi korunarak yazılır: senin yazmadığın alanlar eklenmez, anahtar sırası kalır; diff küçük kalır.

</td>
</tr>
</table>

## 🚀 Hızlı başlangıç

`>_ ilk yeşil göreve giden en kısa yol.`

1. **+ Yeni proje** — [sihirbaz](#-proje-başlat) klasörü, sohbetleri ve planı kurar. Uygulamayı önce denemek için yanındaki klasör düğmesiyle `examples/landing-page.aitrack`'i aç.
2. **Sohbetleri başlat.** Elle yürüttüğün bir sohbet için **Oturum promptu**'nu bir kez yeni bir Claude / Codex / Cursor sohbetine kopyala. Bir sohbetin kendi kendine çalışması için şeridindeki **⚙ elle** rozetine tıkla ve bir CLI seç ([aşağıda](#-kendi-kendine-çalışan-sohbetler)).
3. **Yeşil görevleri gönder.** Yeşil karta tıkla → **Promptu kopyala ve gönderildi işaretle** (elle) ya da **Gönder ▶** (kendi kendine). Ya da başlıktaki **Otomatik dağıtım**'ı aç.
4. **İzle.** Sohbetler `started`, `done`, `blocked` bildirir; bağlı görevler açılır. **Senden bekleyenler** yanıtları, onayları, engelleri ve sorunları toplar.
5. **Ekranda tut.** **Kayan pencere**'yi aç (<kbd>⇧</kbd><kbd>⌘</kbd><kbd>F</kbd>) ve editörüne dön.
6. **Planı paylaş.** **Dışa aktar** planı — istersen durum anlık görüntüsüyle — commit'leyebileceğin bir dosyaya yazar.

## 🤖 Kendi kendine çalışan sohbetler

`>_ efendi yok. sadece ajanlar.`

Bir sohbeti bir kez ayarla — şeridindeki **⚙ elle** rozetine tıkla — artık **Gönder** görevi doğrudan ona verir: kopyala-yapıştır yok.

| | |
| --- | --- |
| **Çalıştıran** | Codex CLI · Claude Code · GitHub Copilot CLI · Antigravity CLI · Cursor CLI · DeepSeek CLI · herhangi bir komut (Aider, betikler). Kurulu CLI'lar sürümleriyle birlikte kendiliğinden bulunur. |
| **Model ve düşünme düzeyi** | Yazılmaz, listeden seçilir: Codex'in model kataloğu ve her modelin düşünme düzeyleri, Antigravity planının sunduğu modeller (Gemini, Claude, GPT; `agy models` ile, aileye göre gruplu), Copilot'un modelleri ve Claude Code için her zaman en güncel sürümü seçen takma adlar (`opus`, `sonnet`, `haiku`, `fable`). **Diğer** herhangi bir model kimliğini alır; **Varsayılan** seçimi CLI'a bırakır. |
| **Nerede** | Projenin kod klasöründe — proje dosyasının bulunduğu repo ya da planın gösterdiği klasör (**Proje ayarları → Kod klasörü**) — ya da sohbete özel bir klasörde (birden fazla sohbet kod değiştiriyorsa git worktree). Plan bu bilgisayarda henüz olmayan bir klasörü gösteriyorsa pano onu oluşturmayı önerir. |
| **Erişim** | Salt okunur · dosya düzenleme (varsayılan) · tam erişim. *Dosya düzenleme*'de Claude Code, kurulu sürümde varsa **otomatik modda** çalışır — bir güvenlik denetimi olağan adımları onaylar, riskli olanları engeller — ve olağan çalışma komutlarını sormadan çalıştırır: okuma ve arama, bu bilgisayarın bilgileri, `mkdir`/`cp`/`mv`, yerel git, derleme ve test. `git push`, `rm` ve diğerleri yine sorar. Reddedilen adımlar tek bir sorunda **İzin ver ve devam et** ile listelenir. |
| **Bilgisayar kullanımı** | macOS'te Claude Code sohbetleri: **Terminal penceresinde aç**. Her görev arka planda çalışmak yerine Terminal'de etkileşimli bir Claude Code oturumu olarak açılır; Claude Code bilgisayar kullanımını yalnızca orada sunar (`-p` ile değil). Bir kez `/mcp` yazıp `computer-use`'u etkinleştir, Ekran Kaydı ve Erişilebilirlik izinlerini Terminal'e ver. Mac'te Python 3 varsa uygulama pencereyi okur ve içine yazar: sohbetin kendi klasörleri için Claude Code'un "bu klasöre güveniyor musun" ve "bu dizini ekle" sorularına evet der, öbür sorularını seçenekleriyle göreve koyar, yanıtları, yöneticinin mesajlarını ve sıradaki görevleri aynı pencereye yazar, görevi başka sohbete geçen pencereyi kapatır. Pano pencereyi, birlikte başlatıldığı hook'larla izler. Ayrıntı: [docs/agent-runners.md](docs/agent-runners.md#computer-use-runs-in-a-terminal-window). |
| **Sohbet** | Açık tuttuğun bir sohbet gibi aynı oturumda devam eder — ya da her görevde yeni oturum. Var olan bir oturumun kimliğini yapıştırırsan tam *o* sohbet devam eder. |
| **Durum** | İlk çıktıda *başladı*, sondaki rapordan *bitti*, ajan bir şey sorunca **yanıtını bekliyor** — **Yanıtla** ile cevap ver (<kbd>⌘</kbd><kbd>↵</kbd>). |
| **Canlı** | Komutlar, düzenlemeler ve mesajlar görev paneline akar; istediğin an **Durdur** — şeritten, görev panelinden ya da kayan pencereden — ya da **Tümünü durdur**. Durdurduğun sohbete sen bir şey gönderene kadar otomatik dağıtım yeni görev vermez. |
| **Durdur ve sürdür** | Durdurduktan sonra **Yanıtla** ya da yeniden **Gönder**, aynı sohbeti sürdürür; sohbete kaldığı yerden devam etmesi ve biten adımları tekrarlamaması söylenir. Henüz bir sohbet başlamamışsa önce klasörde neyin yapıldığına bakar. |
| **Kullanım limitleri** | Bir CLI'ın plan limiti dolunca görev başarısız olmaz: ne zaman süreceği yazılı olarak bekler; bu arada o CLI'a yeni görev gitmez ve limit yenilenince sohbet kendiliğinden devam eder. Saat CLI'ın kendi mesajından, Codex'in kendi kayıtlarından ya da plandan (5 saatlik pencere, Gemini'nin günü, Copilot'un ayı) çıkarılır; arada sürekli deneme yapmaz. Başlıktaki *⏳* rozetine tıklayarak hemen devam ettirebilirsin. |
| **Kurulum yardımı** | Kurulu olmayan bir CLI, onu kuran komutu gösterir; giriş yapılmamış olan, giriş komutunu gösterir. |
| **Otomatik dağıtım** | Başlıktaki anahtar: boştaki sohbetler en acil hazır görevlerini alır, aynı anda en fazla *N* çalıştırma. |
| **Yönetici** | Yanındaki anahtar projeyi seçtiğin bir CLI'a devreder (örneğin gece için). Sürekli kontrol etmez: bir sohbet soru sorduğunda, onay beklediğinde, başarısız olduğunda ya da sonraya iş bıraktığında uyanır; güvenle verebileceği kararları verir, gerisini sana bırakır; *Biten işleri de onaylasın* açıksa, onay isteyen projelerde raporu işin bittiğini gösteren görevleri de onaylar; *Tam otomatik* açıksa biten işi kendisi inceler (değişikliği ve kontrollerini), istendiği gibi olmayanı geri gönderir, gerisini onaylar ve göz atmak isteyebileceklerini listeler; *Yeşil PR'ları main'e birleştirsin* açıksa incelenen görevin kendi sohbeti, kontroller yeşilse PR'larını birleştirir; *Tam yetki* açıksa izin verir, görev taşır, tekrar edenleri plandan çıkarır, sohbetlerin modelini ve düşünme düzeyini ayarlar, görevleri öne alır ya da beklemeye bağlar ve sana bırakacaklarını kendisi halleder; penceresindeki **⚡ Token ve hız optimizasyonu** *Tasarruf*'u açar ve maliyet ve hız için bütün projeye bir kez baktırır. Yanındaki *Tasarruf* her göreve kendi sohbet oturumunu verir ve sohbetlerin doğruladıklarını sonraki görevlere aktarır; daha az token harcanır. Bu sırada uygulama bilgisayarı uyanık tutar. Ayrıntılar: [docs/agent-runners.md](docs/agent-runners.md#the-manager). |
| **Kendi açtığın oturumlar** | Claude Code ve Codex için tek satırlık bir kanca, kendi açtığın bir oturumda çalışırken görevleri *çalışıyor* ve *yanıtını bekliyor* olarak işaretler. |

> [!IMPORTANT]
> CLI'lar senin bilgisayarında, **kendi girişin ve planınla** çalışır. Çalıştırma ayarları `~/.aitrack/runners.json` dosyasında kalır, proje dosyasına asla yazılmaz; ajan başlatmak uygulamanın denetim anahtarını ister — paylaşılan bir `.aitrack` dosyası ya da bir web sayfası hiçbir şey başlatamaz. İnsan gerektiren görevleri (ödeme, kimlik doğrulama, koşulları kabul etme) elle yürüttüğün bir sohbette tut.

Her şey — CLI başına komutlar, erişim düzeyleri, oturumlar, kancalar, API: **[docs/agent-runners.md](docs/agent-runners.md)** (İngilizce).

## ❗ Sorunlar, çalıştırma bilgileri ve kendi promptların

`>_ bir şey bozulunca söyler. senin dilinde.`

<table>
<tr>
<td width="380"><img src="docs/images/problems.png" alt="Görev paneli: sohbetin sade bir dille bildirdiği iki sorun, her birinin çözüm promptu, ve çalıştırmanın süresi, araç çağrıları, bağlamı ve tokenları" width="380"></td>
<td>

**Sorunlar, sade bir dille.** Sohbet bir şeyi yapamadığında, atladığında ya da senden bir şey beklediğinde bunu raporunda — projenin dilinde — listeler. Görev kartlarda, şeritlerde, *Senden bekleyenler*'de ve kayan pencerede kırmızı **!** alır. Görev paneli her sorunu bir **çözüm promptuyla** gösterir: aç ve düzenle, kopyala ya da tek tıkla sohbete gönder. Hatalar, sohbetin beklediği sorular ve CLI'ın reddettiği araçlar da burada, çalıştırma ayarlarına kısayoluyla birlikte çıkar. Bir karar, sohbetin seçenekleriyle buton olarak gelir; tek tıkla cevaplarsın. CLI'ın reddettiği adımlar tek bir kartta toplanır; her birinin ne yaptığı ve sadece okuyup okumadığı, değişiklik yapıp yapmadığı ya da riskli olup olmadığı yazar. **İzin ver ve devam et** güvenli olanlara o sohbet için izin verir ve sohbeti devam ettirir. Bir sorunu **Çözüldü** olarak işaretle ya da **Yoksay**: artık sayılmaz ama listede kalır, istersen yeniden açarsın. Sohbetin yazdıkları Markdown olarak gösterilir — başlıklar, listeler, tablolar, kod.

**Çalıştırma bilgileri.** Süre, giren ve çıkan tokenlar, araç çağrıları, turlar, liste fiyatı ve oturumun bağlam penceresinin ne kadar dolu olduğu (Claude Code bildirir) — şeritlerde, kartlarda, görev panelinde ve kayan pencerede.

**Kendi promptların.** Görevi gönderirken kendi talimatını ekle (plandan önce gelir), sohbetin oturumuna istediğin an yaz, tekrar kullandığın promptları **Promptlarım**'da tut.

</td>
</tr>
</table>

## 🧭 Nasıl çalışır

`>_ yeşil görevi takip et.`

```mermaid
flowchart LR
    F["📄 .aitrack dosyası<br/>sohbetler · görevler · dependsOn · promptlar"] --> T
    subgraph T["Yerel izleyici · 127.0.0.1:4317"]
      direction TB
      G[görev grafiği] --> B[pano durumu]
      L[(olay günlüğü)] --> B
    end
    T --> UI["🖥️ Masaüstü uygulaması<br/>paneller · kayan pencere"]
    UI -- "promptu kopyala & gönderildi işaretle" --> C["🤖 Yapay zekâ sohbetleri<br/>Claude · Codex · Copilot · Antigravity · sen"]
    T -- "Gönder ▶ CLI'ı çalıştırır<br/>codex · claude · copilot · gemini" --> C
    C -- "started / blocked / done / issues<br/>HTTP · CLI · gelen kutusu · yapıştır · çalıştırma çıktısı · kancalar" --> L
```

1. **Planla.** Bir `.aitrack` dosyası sohbetleri, gerçek bağımlılıklarıyla görevleri ve promptları listeler. Elle yaz ya da planından bir yapay zekâya yazdır — bkz. [Yapay zekâyla proje yazmak](docs/authoring-with-ai.md).
2. **Aç.** Uygulama dosyayı doğrular (bilinmeyen kimlikler, döngüler, eksik promptlar) ve bir grafik olarak dizer.
3. **Dağıt.** Yeşil görevleri gönder — elle, **Gönder ▶** ile ya da **otomatik dağıtım**la.
4. **İzle.** Sohbetler çalışırken bildirir; bağlı görevler açılır; engellenen görevler nedenini söyler; sorunlar **!** alır.
5. **Paylaş.** **Dışa aktar** planı, istersen durum anlık görüntüsüyle, commit'leyebileceğin bir dosyaya yazar.

<details>
<summary><b>Görevin yaşam döngüsü</b></summary>

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Bekliyor
    Bekliyor --> Hazir: bağımlılıklar bitti
    Hazir --> Gonderildi: gönder
    Gonderildi --> Calisiyor: started
    Calisiyor --> Engelli: blocked (neden) / yanıtını bekliyor
    Engelli --> Calisiyor: devam / sen yanıtlarsın
    Calisiyor --> Onayda: done (onay açık)
    Calisiyor --> Bitti: done
    Onayda --> Bitti: sen onaylarsın
    Calisiyor --> Basarisiz: failed (neden)
    Basarisiz --> Hazir: yeniden aç
    Bitti --> [*]
```

| Durum | Anlamı |
| --- | --- |
| Bekliyor | Bağımlılıklardan bazıları henüz bitmedi. |
| Hazır / **Şimdi gönder** | Bağımlılıklar bitti ve uygun bir sohbette yer var. Yeşil. |
| Hazır, sohbet meşgul | Bağımlılıklar bitti ama uygun her sohbet `maxParallel` sınırında. |
| Gönderildi | Görevi bir sohbete verdin (kopyaladın ya da çalıştırmasını başlattın); henüz başlamadı. |
| Çalışıyor | Sohbet `started` ya da `progress` bildirdi veya çalıştırması çıktı üretiyor. |
| Engelli | Sohbet nedeniyle `blocked` bildirdi ya da sana bir şey sormak için durdu (*yanıtını bekliyor*). Sohbeti tutmaya devam eder. |
| Onayda | Onayını bekliyor (`requireApproval` ya da sohbet `review` bildirdi). |
| Bitti | `done` bildirildi (onay gerekiyorsa onaylandı). Bağlı görevleri açar. |
| Başarısız | Sohbet nedeniyle birlikte vazgeçti. Yeniden göndermek için yeniden aç. |

Her durum, görev yeniden gönderilene, sorunsuz bitti bildirilene, onaylanana ya da yeniden açılana kadar **sorunlar** (kırmızı **!**) taşıyabilir. Her durum görev panelinden elle de ayarlanabilir.

</details>

## 📡 Sohbetten bildirim

`>_ bilgi takip edilmek ister.`

Her prompt kısa bir **REPORTING** bölümüyle biter; sohbetler ek kurulum olmadan nasıl bildireceklerini bilir:

| Kanal | Ne zaman |
| --- | --- |
| **HTTP** `POST /api/report` | Sohbet senin makinende çalışıyor. |
| **CLI** `aitrack-report --task T-03 --status done` | Aynısı, olmazsa gelen kutusuna kendiliğinden düşer. |
| **Gelen kutusu dosyası** `.aitrack/inbox/<görev>-<durum>-<ms>.json` | Sohbet localhost'a ulaşamayan bir kum havuzunda çalışıyor. Git worktree'leri de taranır. |
| **Yapıştır** bir ` ```aitrack-report ` bloğu | Diskine ulaşamayan bulut sohbetleri. |
| **Çalıştırma çıktısı** | [Kendi kendine çalışan](docs/agent-runners.md) sohbetler: son mesajın sonundaki blok kendiliğinden okunur. |
| **Kancalar** | Kendi açtığın Claude Code ve Codex oturumları: tur başı ve sonu. |

Bir rapor **sorunları** da listeleyebilir — başarısız olan, atlanan, eksik olan ya da bir insana ihtiyaç duyan şeyler — her biri bir çözüm promptuyla:

```json
{
  "task": "T-05",
  "status": "done",
  "summary": "Hız sınırlamalı kayıt uç noktası",
  "issues": [
    {
      "title": "E-posta gönderimi denenmedi",
      "detail": "SMTP ayarları yok; hoş geldin e-postası yazıldı ama hiç gönderilmedi.",
      "kind": "needs-you",
      "fix": "SMTP ayarları artık .env.local içinde. Deneme bir kayıt yap, hoş geldin e-postasının geldiğini kontrol et ve yeniden bildir."
    }
  ]
}
```

Başka bir görevi beklemesi gereken sohbet `"waitingFor": ["T-01"]` ile `blocked` bildirir: görev sorun açmadan bekler, bekleme plana bağımlılık olarak yazılır ve T-01 bitince görev aynı sohbete geri döner. Sonraya bıraktığı işleri `"followUps": [{"title": "Yer tutucu görselleri değiştir", "after": ["T-05"]}]` ile yazar ve bunlar önerilen görev olarak görünür; bilgi notları özete gider, `warning` türü bir sorun değil nottur. Sohbetin kendisinin veremeyeceği bir karar `choices` taşıyabilir — `[{"label": "Ayrı repo", "reply": "Commit'leri oraya taşırım.", "recommended": true}, …]` — ve buton olarak gösterilir.

Ayrıntılar ve rapor şeması: [docs/agent-reporting.md](docs/agent-reporting.md) (İngilizce).

## 📄 `.aitrack` dosyası

`>_ tek json dosyası. bütün planın. commit'le.`

<details>
<summary>Küçük bir örnek</summary>

```json
{
  "$schema": "https://raw.githubusercontent.com/mitradeniz/ai-tracking-system/main/schema/aitrack.schema.json",
  "format": "aitrack",
  "version": 1,
  "project": { "id": "landing-page", "name": "Landing page" },
  "agents": [
    { "id": "claude-a", "name": "Claude A", "tool": "claude", "bootstrapPrompts": ["context"] },
    { "id": "codex-a", "name": "Codex A", "tool": "codex", "bootstrapPrompts": ["context"] }
  ],
  "tasks": [
    { "id": "T-01", "title": "API sözleşmesi", "agent": "claude-a", "prompts": ["contract"] },
    { "id": "T-02", "title": "Sahte sunucuya karşı sayfa", "agent": "codex-a", "dependsOn": ["T-01"],
      "instructions": "Sayfayı sahte sunucuyu kullanarak yap.", "allowedPaths": ["src/"] }
  ],
  "prompts": {
    "context": { "title": "Ortak bağlam", "body": "Şu proje üzerinde çalışıyorsun …" },
    "contract": { "title": "Sözleşme", "body": "contracts/openapi.yaml dosyasını yaz …" }
  }
}
```

</details>

Tam başvuru: [docs/file-format.md](docs/file-format.md) · JSON Şeması: [`schema/aitrack.schema.json`](schema/aitrack.schema.json) · doğrulamak için `npm run validate -- yol/proje.aitrack`.

**Yeni proje mi?** Planını [bu talimatlarla](docs/authoring-with-ai.md) birlikte bir yapay zekâya ver, cevabı o repoda `<proje>.aitrack` olarak kaydet, doğrula ve **Proje ekle**. Yarıya gelmiş bir projede, o projede çalışan bir sohbete bu dosyanın yolunu ver: neyin bittiğini kendisi çıkarır, göremediğini sana sorar ve kalan iş için planı yazar.

## 🎨 Kendine göre ayarla

`>_ senin panon. senin kuralların.`

| | |
| --- | --- |
| **Paneller** | Şimdi gönderilebilir · Sohbet şeritleri · Akış · Liste · Senden bekleyenler · Son olaylar · İlerleme. Ekle, sürükle, boyutlandır (genişlikte ¼'ten tama, yükseklikte otomatikten tama) ve her birini bazı sohbetlerle sınırla. |
| **Düzenler** | İstediğin kadar — *Sabah*, *Yalnızca Claude*, *İnceleme zamanı*. Hazır olanlar: Sohbetler, Genel bakış, Akış, Liste. |
| **Projeler** | Projenin yanındaki ⋯: en üste sabitle, yukarı ya da aşağı taşı, proje ayarları, dosyayı göster, kaldır. Projeleri sürükleyerek sırala; sabitlenenlerin arasına bırakılan da sabitlenir. Kaldırırken dosyanın kalacağını ya da Çöp Kutusu'na taşınacağını sorar. |
| **Sohbetler** | Şeritlerin sonunda **+ Sohbet ekle**, düzenlemek ya da kaldırmak için şeritteki ✏️. Yeni bir sohbet, meşgul sohbetlerin görevlerini devralabilir. |
| **Görünüm** | Tema (koyu, açık, sistem), vurgu rengi, yoğunluk, yazı boyutu, cam yoğunluğu, dil (English, Türkçe). |
| **Siyah beyaz** | Koyu tema siyah zemin üstünde siyah beyaz bileşenlerle gelir; yeşil, sarı, kırmızı ve mavi yalnızca durumlar için. Açık tema bunun beyaz aynası. |
| **Cam** | macOS'ta kenar çubuğu yarı saydamdır ve arkasındakinin tonunu alır. |
| **Kenar çubuğu** | Dar bir proje rozetleri şeridine katlanır (<kbd>⌘</kbd><kbd>B</kbd>). |
| **Bilgi ipuçları** | Otomatik dağıtımın, çalıştırma sınırının, çalıştırma ayarlarının ve panellerin yanındaki ⓘ, ne işe yaradıklarını açıklar. |

## ⌨️ Klavye kısayolları

`>_ eller klavyede.`

| Tuşlar | İşlem |
| --- | --- |
| <kbd>⌘</kbd><kbd>B</kbd> | Kenar çubuğunu katla ya da aç |
| <kbd>⇧</kbd><kbd>⌘</kbd><kbd>F</kbd> | Kayan pencereyi aç |
| <kbd>⌘</kbd><kbd>O</kbd> | Bir `.aitrack` dosyası aç |
| <kbd>⌘</kbd><kbd>↵</kbd> | Görev panelindeki yanıtı ya da mesajı gönder |
| <kbd>Esc</kbd> | Görev panelini ya da bir pencereyi kapat |

Windows ve Linux'ta <kbd>⌘</kbd> yerine <kbd>Ctrl</kbd>.

## 🧰 Komutlar

`>_ terminal yerlileri için.`

| Komut | Ne yapar |
| --- | --- |
| `npm run desktop` | Her şeyi derler ve masaüstü uygulamasını başlatır. |
| `npm run serve -- [dosyalar…]` | `127.0.0.1:4317` üzerinde izleyici ve web arayüzü (`--port`, `--data-dir`). Sohbetleri tarayıcıdan çalıştırmak için denetim anahtarlı bir bağlantı yazar. |
| `npm run dev:web` | Geliştirme: yeniden yüklenen izleyici ve Vite geliştirme sunucusu. |
| `npm run dist` | electron-builder ile kurulum dosyaları üretir. |
| `npm run install:mac` / `npm run update:mac` | Kurulum / güncelleme dosyasına çift tıklamakla aynı. |
| `npm test` · `npm run typecheck` | Testler (Vitest) ve TypeScript kontrolleri. |
| `npm run validate -- <dosyalar…>` | `.aitrack` dosyalarını doğrular. |
| `npm run schema` | JSON Şemasını zod şemasından yeniden üretir. |

Ortam değişkenleri: `AITRACK_PORT` (varsayılan `4317`), `AITRACK_DATA_DIR` (varsayılan `~/.aitrack`), `AITRACK_SERVER` (bildirim CLI'ı).

<details>
<summary>Repo yapısı</summary>

```text
packages/core       dosya biçimi (zod), görev grafiği, pano mantığı, prompt oluşturma, dosya düzenleme — G/Ç yok
packages/server     yerel izleyici: kayıt, olay günlüğü, gelen kutusu izleyici, ajan çalıştırıcılar ve kancalar, HTTP API, SSE
packages/ui         React arayüzü: paneller, düzenler, kayan pencere, görünüm, güncellemeler; İngilizce ve Türkçe
packages/reporter   ajanlar için aitrack-report CLI'ı, bağımlılıksız
apps/desktop        Electron kabuğu: izleyici, yarı saydam pencereler, kayan pencere, uygulama içi güncelleme, .aitrack ilişkilendirme
install-macos.command / update-macos.command   çift tıklanan kurulum ve güncelleme (Güncelle düğmesi de bunları kullanır)
make-dmg-macos.command                         çift tıkla: uygulama release/ içinde .dmg olarak
schema/             üretilen JSON Şeması
examples/           örnek projeler
docs/               dosya biçimi, bildirim, ajan çalıştırıcılar, yapay zekâyla yazma, görseller
```

</details>

## 💾 Verilerin nerede

`>_ 127.0.0.1 ya da hiç.`

| Ne | Nerede |
| --- | --- |
| Plan | Reponda, senin `.aitrack` dosyan. |
| Görev durumu (olay günlüğü) | `~/.aitrack/events/` |
| Sohbet başına çalıştırma ayarları | `~/.aitrack/runners.json` — proje dosyasına asla yazılmaz |
| Çalıştırma çıktısı | `~/.aitrack/runs/` |
| Yöneticinin yaptıkları | `~/.aitrack/manager/` |
| Kullanım limitini bekleyen CLI'lar | `~/.aitrack/limits.json` |
| Denetim anahtarı | `~/.aitrack/control-token` |
| Uygulamanın kurulduğu yer | `~/.aitrack/install.json` |
| Güncelleme ilerlemesi ve çıktısı | `~/.aitrack/update-status.json`, `~/.aitrack/update.log` |
| Düzenler, görünüm, kayıtlı promptlar | Uygulamanın içinde, bu bilgisayarda |

İzleyicinin kendisi hiçbir yere bir şey göndermez. Yapay zekâ sohbetlerine verdiğin promptlar o sohbetlerle bilgisayarından çıkar; güncelleme kontrolleri yalnızca `git` üzerinden GitHub'la konuşur.

## 🔒 Güvenlik

`>_ raporlar veridir. veri asla çalışmaz.`

- İzleyici **yalnızca 127.0.0.1**'i dinler, yabancı `Host` başlıklarını (DNS rebinding) ve başka kökenlerden gelen yazmaları reddeder, yazmalar için `application/json` ister.
- Pencereler bağlam yalıtımı ve sandbox ile çalışır; yerel köprü dosya pencereleri, kayan pencere, güncellemeler ve denetim anahtarıyla sınırlıdır ve her çağrı ana süreçte kontrol edilir.
- Ajan başlatmak bir **denetim anahtarı** ister; çalıştırma ayarları yalnızca senin bilgisayarında durur, proje dosyalarında asla.
- **Burada yapay zekâyla oluştur**, CLI'ı projenin klasöründe salt okunur çalıştırır (okuyabilir, hiçbir şeyi değiştiremez) ve denetim anahtarı ister; cevabı bir şey yazılmadan önce kontrol edilir.
- Güncellemeler yalnızca klonun kendi `update-macos.command`'ını çalıştırır, klonun zaten izlediği daldan **yalnızca ileri sararak** çeker ve yerel değişikliklere asla dokunmaz.
- Raporlar veridir: görev durumunu değiştirir ve metin olarak gösterilir, asla çalıştırılmaz.
- `.aitrack` dosyalarına ya da raporlara gizli bilgi koyma — dosya commit'lenmek için var.

Daha fazlası [SECURITY.md](SECURITY.md) içinde.

## ❓ Sık sorulanlar

`>_ olağan şüpheliler.`

<details>
<summary><b>Benim yerime Claude'la ya da Codex'le konuşuyor mu?</b></summary>

İstersen evet. Kendi kendine çalışacak şekilde ayarlanan bir sohbet resmi CLI'ı üzerinden — Codex CLI, Claude Code, GitHub Copilot CLI, Antigravity CLI, Cursor CLI, DeepSeek CLI ya da kendi komutun — senin girişinle başlatılır; oturum görevler boyunca devam eder ve uygulamadan yanıt verebilirsin. Elle yürüttüğün sohbetler kopyala-yapıştırla çalışmaya devam eder ve kancalarla bildirebilir. Bkz. [docs/agent-runners.md](docs/agent-runners.md).

</details>

<details>
<summary><b>JSON yazmam gerekiyor mu?</b></summary>

Hayır. **Yeni proje** dosyayı senin için yazar — planından yapay zekâyla ya da boş — ve görevler, promptlar, sohbetler uygulamada düzenlenir. Dosya okunabilir JSON olarak kalır; pull request'te inceleyebilir ya da elle düzenleyebilirsin, uygulama değişince yeniden yükler.

</details>

<details>
<summary><b>Claude'u masaüstü uygulamasında (ya da Cowork'te) kullanıyorum. Gönder orada bir sohbet açar mı?</b></summary>

Hayır. **Gönder**, `claude` CLI'ını (Claude Code) aynı hesapla, projenin klasöründe arka planda çalıştırır. Masaüstü uygulamasında çalışmayı tercih ediyorsan o sohbeti *elle* bırak: promptu tek tıkla kopyala ve kancayı ekle (ya da sohbetin bildirmesine bırak), pano yine ilerler.

</details>

<details>
<summary><b>Güncellemeler neden uygulamanın nereden kurulduğunu bilmediğini söylüyor?</b></summary>

Uygulama, uygulama içi güncellemeler gelmeden önce kurulmuş. Klonundaki `install-macos.command`'a bir kez çift tıkla; kurulum klasörü `~/.aitrack/install.json`'a yazar ve uygulama bundan sonra kendini günceller.

</details>

<details>
<summary><b>Güncelleme çalışan sohbetlerimi durdurur mu?</b></summary>

Yalnızca onaylarsan. Çalışan sohbet varken **Güncelle ve yeniden başlat** önce sorar; otomatik kurulum da hiçbir sohbet çalışmıyorken yapılır. Yarıda kalan çalıştırmalar *engelli* işaretlenir; aynı oturumdan devam etmek için yanıtla ya da yeniden gönder.

</details>

<details>
<summary><b>Aynı anda birden fazla proje açık olabilir mi?</b></summary>

Evet. Her proje kendi reposundaki bir `.aitrack` dosyasıdır; kenar çubuğu hepsini listeler ve kayan pencere istediğini izleyebilir.

</details>

<details>
<summary><b>Sohbet "permission denied" ya da "working folder not found" diyerek duruyor.</b></summary>

*Permission denied:* sohbetin erişim düzeyi bir komuta izin vermedi. **Dosya düzenleme**'de Claude Code olağan adımları kendisi onaylar (otomatik mod, güncel sürümlerde — çalıştırma ayarları eksik diyorsa `claude update` çalıştır) ve olağan çalışma komutlarını çalıştırır. Başka bir şey için sorun, reddedilen her adımı ne yaptığıyla listeler: **İzin ver ve devam et**'e tıkla, ya da çalıştırma ayarlarında **tam erişim**'i seç (yalnızca silinebilir bir worktree'de). *Working folder not found:* plan bu bilgisayarda henüz olmayan bir kod klasörünü gösteriyor — panodaki uyarıdan ya da **Proje ayarları → Kod klasörü**'nden klasörü oluştur, başka bir klasör seç ya da planın deposunu kullan.

</details>

<details>
<summary><b>Sohbetim bulutta çalışıyor ve localhost'a ulaşamıyor.</b></summary>

Gelen kutusu dosyasını kullan (sohbet diskindeki bir worktree'de çalışıyorsa) ya da her promptun sohbetten sonunda istediği `aitrack-report` bloğunu yapıştır.

</details>

## 🗺️ Yol haritası

`>_ sürü büyümeye devam ediyor.`

- [x] Kendi kendine çalışan sohbetler, otomatik dağıtım, kancalar
- [x] Çözüm promptlu sorunlar, çalıştırma bilgileri, kendi promptların
- [x] macOS'ta tek tıkla ve otomatik güncelleme (klonundan)
- [x] Yapay zekâyla planlayan yeni proje sihirbazı, plan düzenleyici, sabitlenip sıralanabilen proje listesi, ilk açılış tanıtımı
- [x] Kayan pencereden işlem, sorunları kapatma, durdurma ve tümünü durdurma, Mac için disk görüntüsü (.dmg)
- [ ] GitHub Releases'ta imzalı ve noter onaylı sürümler; böylece uygulama klonlamadan ve Node.js olmadan indirilip (`electron-updater` ile) güncellenebilir
- [ ] Windows ve Linux'ta tek tıkla güncelleme
- [ ] Güncelleme kanalları: `stable` ve `beta`

---

```diff
+ ░▒▓█ EOF █▓▒░
+ while (hayatta) { planla(); dagit(); raporla(); uyu(bir_sey_degisene_kadar); }
```

<div align="center">

<sub>Ⓐ ░▒▓ insanlar ve ajanları tarafından, ajanlar ve insanları için yapıldı ▓▒░ Ⓐ</sub>

Sürüm 0.1 · dosya biçimi sürümlüdür ve bir ana sürüm içinde geriye dönük uyumlu kalır · [Katkı](CONTRIBUTING.md) · [Değişiklik günlüğü](CHANGELOG.md)

</div>
