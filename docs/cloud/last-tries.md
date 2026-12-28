# The last tries: a real phone and a real computer

*[Türkçesi aşağıda](#son-denemeler-gerçek-telefon-ve-gerçek-bilgisayar).* What an emulator can show was tried there and is in [the progress notes](PROGRESS.md) (25 December 2026); it need not be tried
again. This list holds only what a real device decides. In this order it takes about half an hour.

Before: the hub runs ([how](deploy.md#the-whole-way-from-the-start)), the app is on the computer, the example project is
open in it, and its chat runs in a Terminal window.

| | do | see |
|---|----|-----|
| 1 | **Clean install.** Put the release APK on a phone without the app (one that had it: take it out on the computer and remove the app first), open it and pair it: the hub's address, the computer's code on the phone, the phone's code on the computer (Settings → Cloud). | The phone waits, and goes on by itself when the computer approves it. The eye opens and the projects are there. |
| 2 | **Keys in hardware.** Settings → *This phone*. | *The key it signs with* and *The key it reads with* both say "In the phone's secure hardware". On Android 12 the second one says "In software": that is known. |
| 3 | **Real fingerprint reader.** *Set up the fingerprint key*, approve it on the computer with the fingerprint box ticked, then let a chat ask for a permission and give it from the phone. Once more with a finger the phone does not know. | The phone asks for the finger and says what it is for. With yours the chat goes on; with the other one nothing is sent. |
| 4 | **The real window.** Lay another window over Terminal and tap *Open its window* on the chat's task. | The chat's own Terminal window comes to the front, not another one. |
| 5 | **Real camera.** In the manager's chat: *Take a photo*, send it, tap it. | The picture stands upright and is sharp enough to read, on the phone and on the computer. |
| 6 | **From Wi-Fi to mobile data.** With the app open, turn Wi-Fi off, answer a question, and turn Wi-Fi on again. | A few seconds without a connection at most, then "live" again both times. The answer is taken once. |
| 7 | **Away from home.** On mobile data alone, with the app closed, let a chat ask something. | The notification comes within a few seconds. |
| 8 | **The maker's lock screen.** Lock the phone and let a chat ask something. | "Something waits for you" and nothing more: no task, no question. After unlocking, the details are there. |
| 9 | **The maker's battery limits.** Settings → Notifications: *Keep the connection*, and on a Xiaomi phone *Open Autostart* and turn it on. Swipe the app out of the recent apps, wait ten minutes, let a chat ask something. | The notification comes, and the silent line "Connected" is still there. |
| 10 | **Restart.** Restart the phone, unlock it, do not open the app, wait a minute. | "Connected" is there, and what waits comes back without a sound. |

When a line does not hold, note its number, what the phone showed, its maker and its Android version. Do not remove the
app: its state is what helps to find the reason.

## Son denemeler: gerçek telefon ve gerçek bilgisayar

Emülatörde kesinleşenler orada denendi ve [ilerleme notlarında](PROGRESS.md) yazılı (25 Aralık 2026); yeniden denemen gerekmez. Bu
listede yalnız gerçek cihazda anlaşılacaklar var. Bu sırayla yarım saat kadar sürer.

Önce: hub çalışıyor ([nasıl](deploy.md#the-whole-way-from-the-start)), uygulama bilgisayarda kurulu, örnek proje açık ve sohbeti bir Terminal
penceresinde çalışıyor olsun.

| | yap | gör |
|---|-----|-----|
| 1 | **Temiz kurulum.** Yayın APK'sını uygulamanın olmadığı bir telefona kur (varsa önce telefonu bilgisayarda kaldır, sonra uygulamayı sil), aç ve eşleştir: hub'ın adresi, telefona bilgisayarın kodu, bilgisayara (Ayarlar → Bulut) telefonun kodu. | Telefon bekler; bilgisayar onaylayınca kendiliğinden devam eder. Göz açılır, projeler gelir. |
| 2 | **Donanımdaki anahtarlar.** Ayarlar → *Bu telefon*. | *İmza attığı anahtar* ve *Okuduğu anahtar* için "Telefonun güvenli donanımında" yazar. Android 12'de ikincisi "yazılımda" der: bu biliniyor. |
| 3 | **Gerçek parmak izi okuyucu.** *Parmak izi anahtarını kur*, bilgisayarda parmak izi kutusunu işaretleyip onayla. Sonra bir sohbet izin istesin, izni telefondan ver. Bir de telefonun tanımadığı bir parmakla dene. | Telefon parmağını ister ve ne için olduğunu yazar. Seninkiyle sohbet devam eder; ötekiyle hiçbir şey gönderilmez. |
| 4 | **Gerçek pencere.** Terminal'in üstüne başka bir pencere getir, telefonda sohbetin görevinde *Pencereyi aç*'a dokun. | O sohbetin kendi Terminal penceresi öne gelir, başka bir pencere değil. |
| 5 | **Gerçek kamera.** Yönetici sohbetinde *Fotoğraf çek*, gönder, resme dokun. | Resim telefonda da bilgisayarda da düz durur ve okunacak kadar nettir. |
| 6 | **Wi-Fi'dan mobil veriye.** Uygulama açıkken Wi-Fi'ı kapat, bir soruyu cevapla, Wi-Fi'ı yeniden aç. | En çok birkaç saniye bağlantı gider, iki geçişte de yeniden "canlı" yazar. Cevap bir kez işlenir. |
| 7 | **Evden uzakta.** Yalnız mobil veriyle, uygulama kapalıyken bir sohbet soru sorsun. | Bildirim birkaç saniyede gelir. |
| 8 | **Üreticinin kilit ekranı.** Telefonu kilitle, bir sohbet soru sorsun. | Yalnız "Seni bekleyen bir şey var" yazar; görev ve soru görünmez. Kilidi açınca ayrıntılar gelir. |
| 9 | **Üreticinin pil sınırları.** Ayarlar → Bildirimler: *Bağlantı açık kalsın*; Xiaomi telefonda ayrıca *Otomatik başlatmayı aç*. Uygulamayı son uygulamalardan at, on dakika bekle, bir sohbet soru sorsun. | Bildirim gelir, sessiz "Bağlı" satırı da yerindedir. |
| 10 | **Yeniden başlatma.** Telefonu yeniden başlat, kilidini aç, uygulamayı açma, bir dakika bekle. | "Bağlı" satırı gelir, bekleyenler sessizce geri gelir. |

Bir satır tutmazsa numarasını, telefonda ne yazdığını, telefonun üreticisini ve Android sürümünü not et. Uygulamayı kaldırma:
nedeni bulmaya yarayan, içindeki durumdur.
