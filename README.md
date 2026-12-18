# Diken Arena v2

Agar tarzı çok oyunculu oyun: 77 FFA odası, botlar, hesap sistemi, **Onur Tablosu**, **oyun içi sohbet (sol altta 💬)** ve **Yönetim Paneli**.

## GitHub
1. github.com → New repository → `diken-arena` (boş açın).
2. Bu klasördeki tüm dosyaları yükleyin (Add file → Upload files): `server.js`, `index.html`, `package.json`, `render.yaml`, `.gitignore`, `README.md`.
3. Commit changes.

## Render
1. render.com → New → **Blueprint** → GitHub reposunu seçin (`render.yaml` otomatik okunur).
   (Blueprint yerine *Web Service* seçerseniz: Build `npm install`, Start `npm start`, Env `ADMIN_KEY` = kendi gizli şifreniz.)
2. Deploy bitince Render → servis → **Environment** → `ADMIN_KEY` değerini kopyalayın.
3. Admin girişi: `https://SERVISADI.onrender.com/?admin=ADMIN_KEY` → oyuna girince sol üstte 🛡 düğmesi çıkar.

## Notlar
- Ücretsiz Render planında disk kalıcı değildir: yeniden deploy/uyku sonrası `data.json` (rekorlar, hesaplar, onur tablosu) sıfırlanabilir. Kalıcılık için Render Disk ekleyip `DATA_DIR` ortam değişkenini disk yoluna (örn. `/data`) ayarlayın.
- E-posta (şifre sıfırlama vb.) bilerek şimdilik yok; sonra eklenecek.
- Onur Tablosu: oyun içi Menü → Onur Tablosu. Düzenleme: Admin paneli → 🏆 Onur.
