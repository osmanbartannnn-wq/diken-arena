# Diken Arena v2.1

Agar tarzı çok oyunculu oyun: 77 FFA odası, botlar, hesap sistemi, **Onur Tablosu**, oyun içi sohbet ve **Yönetim Paneli**.

## Yeni (v2.1)
- **Parça sınırı 220K:** bir parça 220.000 kütleye gelince otomatik ikiye bölünür (16 parça doluysa 220K'da kalır).
- **Tüm odalar 1 saatten geriye sayar.** Süre bitince kazanan Onur Tablosuna yazılır, oda sıfırlanır, yeni 60:00 başlar.
- **Onur Tablosu:** Menü → Diğer → Onur Tablosu. Her oda için: odadaki oyuncu sayısı ve lider, son kazanan, rekor sahibi, kalan süre (5 sn'de bir yenilenir).
- **Gold:** butona basılı tutulduğu sürece büyür; parmağı çekince (en geç 0,35 sn içinde) durur.
- **Yönetim paneli:** oyuncuya istediğin skoru ver (veya 100 / 1K / 10K / 100K / 220K), +skor, Gold ver-al, sustur, öldür, odadan at, banla, **odayı izle**. **⏱ Odalar** sekmesinde her odanın süresini 60:00'a sıfırla, ±10 dk, turu bitir, hepsini sıfırla.
- **İzleyici modunda** bir oyuncuya dokunursan yönetim paneli o oyuncuyla açılır.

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
- E-posta (şifre sıfırlama vb.) şimdilik yok.
