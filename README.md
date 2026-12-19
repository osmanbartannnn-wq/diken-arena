# Diken Arena v2.1

Agar tarzı çok oyunculu oyun: 77 FFA odası, botlar, hesap sistemi, **Onur Tablosu**, oyun içi sohbet ve **Yönetim Paneli**.

## Yeni (v2.1)
- **Parça sınırı 220K:** bir parça 220.000 kütleye gelince otomatik ikiye bölünür (16 parça doluysa 220K'da kalır).
- **Tüm odalar 1 saatten geriye sayar.** Süre bitince kazanan Onur Tablosuna yazılır, oda sıfırlanır, yeni 60:00 başlar.
- **Onur Tablosu:** Menü → Diğer → Onur Tablosu. Her oda için: odadaki oyuncu sayısı ve lider, son kazanan, rekor sahibi, kalan süre (5 sn'de bir yenilenir).
- **Gold:** butona basılı tutulduğu sürece büyür; parmağı çekince (en geç 0,35 sn içinde) durur.
- **Yönetim paneli:** oyuncuya istediğin skoru ver (veya 100 / 1K / 10K / 100K / 220K), +skor, Gold ver-al, sustur, öldür, odadan at, banla, **odayı izle**. **⏱ Odalar** sekmesinde her odanın süresini 60:00'a sıfırla, ±10 dk, turu bitir, hepsini sıfırla.
- **İzleyici modunda** bir oyuncuya dokunursan yönetim paneli o oyuncuyla açılır.

## Diken Pazarı (v2.2)
- Menü → **💎 Diken Pazarı**. Giriş yapmış oyuncular elmasla alışveriş yapar: Chat Rengi, Sağ Üst Rengi, Sağ Üst Fontu, Hücre Çerçevesi, Şapkalar. Her ürün 7 gün / 30 gün / Sınırsız.
- Satın alınan ürünü **Tak** ile aktif edersin. Oyunda herkes görür.
- Elmas yükleme: Admin paneli → 📢 Duyuru sekmesi → **Elmas ver** (e-posta + miktar), ya da oyuncu seçip 💎 +100 / +500 / +1000.
- **Önemli:** Satın alımlar `data.json` içinde saklanır. Ücretsiz Render'da bu dosya silinebilir. Gerçek para karşılığı elmas satmadan önce Render Disk ekleyip `DATA_DIR` ayarla.
- Botlar varsayılan kapalı. Açmak için Render → Environment → `BOTS` = `8` (en fazla 8).

## Profil, galibiyet ve resimli skin (v2.3)
- **Profilim:** Giriş yapınca menüde 👤 Profilim düğmesi çıkar. Adres `/p/<kod>` (e-posta görünmez). Galibiyet sayısı, en yüksek skor, her galibiyet (`FFA-75 · skor`) ve onaylı skinler listelenir.
- **Galibiyet kaydı:** 60:00 biten odanın en yüksek skorlu giriş yapmış oyuncusu profiline yazılır. Sağ üst sıralamada da önceki turun kazananı yazar. Misafir, bot ve yönetici yazılmaz.
- **Skin Yükle:** Menü → Skin Galerisi → fotoğraf seç + ad yaz → Yükle. Resim 128x128 kırpılır, **onay bekler**. E-postası doğrulanmamış hesap yükleyemez; en fazla 3 bekleyen / 12 toplam skin.
- **Onay:** Admin paneli → 🖼 Skinler → Onayla / Reddet / Kaldır. Onaylanınca sahibi galeriden seçip oyunda kullanır. Başkasının skinini kullanmak sunucuda engellenir.
- **Onay kuralı:** Çıplak/müstehcen içerik, reşit olmayan görünümlü kişiler, başkasının izinsiz fotoğrafı, şiddet ve nefret içeriği onaylanmamalı.
- **Önemli:** Skin dosyaları `DATA_DIR/skins` içinde saklanır. Ücretsiz Render'da disk kalıcı değildir; deploy/uyku sonrası skinler ve hesaplar silinebilir. Kalıcılık için ücretli plan + Render Disk ekleyip `DATA_DIR=/data` ayarla.
- GitHub'a yüklenecek dosyalar: `server.js`, `index.html`, `profile.html` (yeni), `README.md`, `.gitignore` (yeni).

## Gold, Sayfam ve yönetici (v2.4)
- **Gold:** Her hesaba **50.000.000 Gold** verilir (eski hesaplara ilk girişte). Giriş yapan oyuncuda Gold düğmesi çıkar; basılı tutunca büyür, her saniye Gold harcar ve kütle **10.000'de** durur. Misafirde Gold yoktur. Yönetici ve "Gold Ver" verilen hesaplar sınırsız/bedava büyür. Sabitler `server.js` başında: `GOLD_START`, `GOLD_CAP`, `GOLD_COST`.
- **Sayfam:** Menüde Sayfam. Sıralama, Gold, Skin Yükle / Kayıtlı Skinler, Kayıtlı İsimler (Sil), Galibiyet gizleme / yönet (gizleme `HIDE_COST` = 250.000 Gold, göstermek ücretsiz) ve renkli galibiyet şeritleri. Başkaları sadece gizlenmemiş galibiyetleri ve skinleri görür.
- **Pazar:** Yönetici (`?admin=ADMIN_KEY` ile girince) 10.000 elmasla ve bedava alışveriş yapar; oyuncular elmasla öder.
- **Yönetim paneli:** Sade koyu tema, emojisiz sekmeler (Oyuncular, Skinler, Odalar, Onur Tablosu, Duyuru, Ban / Gold).

## GitHub
1. github.com → New repository → `diken-arena` (boş açın).
2. Tüm dosyaları yükleyin: `server.js`, `index.html`, `package.json`, `render.yaml`, `.gitignore`, `README.md`.
3. Commit changes. (Render otomatik yeniden dağıtır.)

## Render
1. render.com → New → **Blueprint** → GitHub reposunu seçin (`render.yaml` otomatik okunur).
2. Deploy bitince Render → servis → **Environment** → `ADMIN_KEY` değerini kopyalayın.
3. Admin girişi: `https://SERVISADI.onrender.com/?admin=ADMIN_KEY` → oyuna girince sol üstte 🛡 düğmesi çıkar.

## Notlar
- Ücretsiz Render planında disk kalıcı değildir: yeniden deploy/uyku sonrası `data.json` (hesaplar, rekorlar, onur tablosu) sıfırlanabilir. Kalıcılık için Render Disk ekleyip `DATA_DIR` değişkenini disk yoluna (örn. `/data`) ayarlayın.
- Oda süreleri bellekte tutulur; sunucu yeniden başlarsa tüm odalar 60:00'dan başlar.
- **E-posta doğrulama (Brevo):** Render → Environment'a `BREVO_KEY` (Brevo API anahtarı) ve `MAIL_FROM` (Brevo'da doğrulanmış gönderici adresi) ekle. Kayıtta 6 haneli kod mail gelir; "Şifremi Unuttum" da aynı kodla çalışır. İki değişken yoksa eski sistem (doğrulamasız kayıt) çalışır.

## v2.5
- **Skor sabitleme:** Yem ve fırlatılan yem kütlesi hücre büyüdükçe azalır (`FOOD_FULL` = 25.000'de sıfır). Büyük hücre artık yemle büyüyemez, erime onu yavaşça küçültür.
- **Arayüz:** Sol üstte Skor / Maks. / Parçalar, altında harita; sağ altta Oyuncu ve **İzleyici sayısı**; sıralama 18 kişi.
- **Tur sonu:** Süre 0 olunca odadaki ilk 5 kişi (isim + skor) herkese pencerede gösterilir.
- **Market:** Galibiyet Efekti (7), Odaya Giriş (8), yeni Hücre Çerçeveleri (8; 3'ü yalnız kasadan), Sağ Üst Fontu (Google Fonts).

## v2.6
- **Diken Pazarı ayrı sayfa:** `/market` adresinde (`market.html`) açılır. GitHub'a `market.html` dosyasını da yükle.
- **Giriş paneli:** Beyaz kart, yan link kutuları ve ayar kutucukları (skin / isim / skor / bilgi / chat / taç göster). Ayarlar tarayıcıda saklanır.
- **Hücre görünümü:** Sade dolgu, ince çerçeve, ince grid, yumuşak yemler.
- **Gold:** Admin/VIP Gold basılı tutunca ~3 kat hızlı büyür; sol üstte büyük Gold sayacı; Admin paneli → Duyuru → **Gold ver (miktar)**.

## v2.7
- **Onur Tablosu** (`/halloffame`) ve **En İyi Oyuncular** (`/bestplayers`) artık ayrı sayfa. GitHub'a `halloffame.html` ve `bestplayers.html` dosyalarını da yükle.
- Onur Tablosu'nda en yüksek rekor üstte sahibinin skiniyle görünür; her oda için son kazanan, rekor, **İzle** bağlantısı (`/?watch=ODA`) ve kalan süre listelenir.
- Rekor ve kazanan kayıtlarına skin eklendi; eski kayıtlar skinsiz görünür, yeni rekorlarla dolar.

## Takip, mesaj, gizli sayfa (v2.5)
- Her oyuncu sayfasında (`/tr/home/<kod>`) **Mesaj gönder**, **Takip et**, **Takipçiler / Takip ediliyor** listeleri çıkar. Kendi sayfanda **Mesajlar** (yeni/eski, yanıtla, sil) ve **Sayfamı gizle / göster** düğmeleri olur.
- Gizli sayfada başkaları "Kullanıcı Gizli" görür; mesaj gönderebilir.
- Ana ekran telefonda da Ugarz gibi geniş yerleşimde açılır; küçük gelirse **Büyük menü** kutusunu işaretle.
- Sayfam'daki İsim Satın Al kutusu renkli yapıldı, Kayıtlı İsimler ortalandı.
- GitHub'a yüklenecek dosyalar: `server.js`, `index.html`, `profile.html`, `README.md`.

## v2.8 (videodaki ugarz.com'a göre eklenenler)
- **Sıralama sayfası** (`/siralama`, menüde *Sıralama*): Haftalık, Günlük, Geçmiş Günler, Haftalar ve Kurallar sekmeleri; hafta/gün bitiş sayaçları, "şu an önde", birinciyle fark. Her galibiyet (en az 1.000 skor) sayılır; eşitlikte toplam skor yüksek olan öne geçer. 30 sn'de bir yenilenir.
- **Elmas ödülleri:** Gün birincisine 1.500, hafta ilk 5'e 7.500 / 5.000 / 2.500 / 2.000 / 1.500 elmas; dönem bittikten ~3 dk sonra hesaba otomatik eklenir. Gün ve hafta sınırı Türkiye saatiyle 22:30 (hafta Pazartesi 22:30). Sabitler `server.js` başında: `RK_MIN`, `RK_DAY_DIA`, `RK_WEEK_DIA`.
- **En İyi Klanlar** artık ayrı sayfa (`/bestclans`).
- **Canlı ödül havuzu:** Sol üstte `Ödül 45.316.330` ve `Basılan gold ödüle ekleniyor 00:41`. Turun son 60 saniyesinde basılan Gold ödül havuzuna eklenir, tur kazananı havuzun tamamını alır, yeni turda havuz `ROOM_PRIZE`'a döner. Süre: `PRIZE_WINDOW` (varsayılan 60 sn).
- GitHub'a yüklenecek yeni/değişen dosyalar: `server.js`, `index.html`, `siralama.html` (yeni), `bestclans.html` (yeni), `README.md`.

## v2.9 — Rekor satışı ve devri (Sayfam)
- Sayfam'daki her **rekor kartında** (FFA-xx rekortmen) rekor hâlâ sendeyse **Sat** ve **Devret** düğmeleri çıkar.
- **Sat:** Gold fiyatı yaz; istersen yalnızca bir oyuncuya özel yap (profil kodu). İlanı istediğin zaman **İlanı kaldır** ile geri çekersin.
- **Devret:** Rekor ücretsiz olarak yazdığın profil koduna geçer (onay sorulur, geri alınamaz).
- **Satın al:** Alıcı, satıcının profilindeki rekor kartından ya da **🏆 Rekor Pazarı** düğmesinden alır. Gold alıcıdan satıcıya geçer, rekor Onur Tablosunda ve profilde yeni sahibine yazılır.
- Rekor başkası tarafından kırılırsa ilan kendiliğinden düşer. Kendi rekorunu satın alamazsın.
- GitHub'a yüklenecek dosyalar: `server.js`, `profile.html`, `README.md`.

## v3.0 — 🌋 Kaos Arenası (son oda)
- Oda listesinin en altında (FFA-77'nin altında) **🌋 Kaos Arenası** odası var. İçeride mini oyun modları sırayla döner (arada 10 sn mola, ekranda süre ve mod adı görünür):
  - **👑 Kral Tepesi (100 sn):** yeşil halkanın içindeki hücreler hızla büyür; halka 30 sn'de bir yer değiştirir.
  - **💣 Bomba Avı (90 sn):** rastgele biri bomba alır (kırmızı yanıp sönen halka). Birine dokunursa bomba ona geçer; 15 sn sonunda kimdeyse patlar ve %40 küçülür.
  - **☠ Daralan Halka (100 sn):** kırmızı halka daralır; dışarıda 6 sn kalan elenir.
- Her mod sonunda en büyük oyuncu duyurulur. Oda boş kalmasın diye 6 bot gelir.
- Bu odada skorlar **rekora, Onur Tablosuna, galibiyete ve ödüle yazılmaz.**
- Modlar ve süreler: `server.js` içinde `FM` ve `funMode`.
- GitHub'a yüklenecek dosyalar: `server.js`, `index.html`, `README.md`.

## v3.1 — ⚔ GSZ-1 (son oda)
- Oda listesinin en altında **GSZ-1** odası var: normal FFA gibi **yem, diken ve yem fırlatma var**; farkı **Gold basma yok** ve **bot yok** (saf oyuncu savaşı).
- Tur (60 dk) sonunda en büyük olan, başladığından daha büyükse **normal galibiyet** alır (profil, Onur Tablosu, sıralama ve ödül aynen işler; profilde `GSZ-1` yazar).
- Ayarlar: `server.js` içinde `GSZ_ROOM` ve `r.gsz` kontrolleri.
- GitHub'a yüklenecek dosyalar: `server.js`, `index.html`, `halloffame.html`, `profile.html`, `README.md`.

## v3.2 — 🌵 Diken kasma
- Dikene yem (E) atıp onu çoğalttığında, doğan **her yeni diken sana +800 skor** verir (en büyük parçana eklenir). Kısa aralıklarla ekranda "🌵 Diken kasma +X" yazar.
- Oda başına diken sınırı 40'tan **90'a** çıktı. **GSZ-1 ve Kaos Arenası'nda** ödül yok, sınır 40 kalır.
- Ayar: `server.js` başında `THORN_BONUS` ve `THORN_MAX` (ya da Render'da aynı adlı ortam değişkenleri).
- GitHub'a yüklenecek dosya: `server.js`, `README.md`.
- **Botlar da diken kasar** (GSZ-1 ve Kaos Arenası hariç): kütlesi 250'yi geçen bot en yakın dikene uzaktan yem atar, doğan her yeni diken için `BOT_BONUS` (varsayılan 300) skor alır. Kapatmak için Render'da `BOT_FARM=0`. Botları açmak için Admin paneli → Ban / Gold → bot sayısı (ya da `BOTS` ortam değişkeni).
