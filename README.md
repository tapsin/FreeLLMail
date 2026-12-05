# FreeLLMail

Windows için yerel IMAP/SMTP istemcisi ve hesap kapsamlı, süreli okuma API'si.
İlk sürüm; internet üzerinde servis yayınlamaz. MIT lisansı.

## Başlat

1. Node.js 22+ gerekir. Windows'ta **FreeLLMail-Baslat.cmd** dosyasına çift
   tıkla. İlk çalıştırmada eksik bağımlılıklar npm üzerinden kurulur.
2. Açılan yerel sayfada en az 12 karakterlik bir kasa parolası oluştur.
   Bu parola için sıfırlama mekanizması yok.
3. Hesap ayarlarında adresi, IMAP ve SMTP sunucularını, portları, TLS
   türünü ve giriş yöntemini kaydet. Ardından **Klasörleri getir**.
4. Mesajları oku veya ara, ekleri / EML'yi indir veya seçili klasördeki son
   1–100 iletiyi ZIP'e al. ZIP başına 25 MiB, ileti başına 8 MiB kaynak mesaj
   sınırı vardır. Boyut nedeniyle atlanan iletiler ZIP içindeki arsiv.json
   dosyasında belirtilir. Arşiv işlemi posta kutusunu değiştirmez.
   Okuma alanındaki **Çöp Kutusu’na taşı** düğmesi onay ister. Sunucu MOVE
   veya doğrulanabilir bir Çöp Kutusu sunmuyorsa iletiye dokunulmaz.
   Kalıcı silme ve toplu silme yoktur.
5. Yeni posta için alıcı ve taslağı gözden geçir. **Gönder** düğmesinin ardından
   ayrıca onay gerekir. Bu sürüm yalnızca düz metin gönderir.

Uygulama yalnızca 127.0.0.1:4817 üzerinde çalışır. Terminali kapatmak sunucuyu
durdurur. Yönetim bağlantısının sonundaki bölüm gizlidir; paylaşma.

## Hesap giriş yöntemleri

- Parola / uygulama parolası: sağlayıcının IMAP ve SMTP için izin verdiği
  kimlik bilgilerini kullan. TLS sertifika doğrulaması kapatılmaz.
- OAuth2: Google veya Microsoft uygulama istemci kimliğini gir, gerekiyorsa
  istemci sırrını ekle, sonra **Tarayıcıda OAuth izni ver** düğmesini kullan.
  Sağlayıcının izin ekranında işlemi tamamlayıp FreeLLMail’de **Hesabı
  kaydet** seçeneğine bas. Uygulama, PKCE ve tek kullanımlık state ile
  loopback dönüşü kullanır: http://127.0.0.1:4817/oauth/callback
- Google için Desktop App türünde OAuth istemcisi kullan; Google, tam IMAP
  posta yetkisi için test kullanıcısı, doğrulama veya yönetici onayı isteyebilir.
  Microsoft için Entra'da mobil/masaüstü public client ve bu dönüş adresini
  kaydet; kurum kuralları OAuth veya SMTP AUTH'u engelleyebilir.
- Mevcut OAuth erişim tokenı ya da istemci kimliği ve yenileme tokenı da
  elle girilebilir. IMAP ile gerekiyorsa SMTP izinleri token üzerinde olmalıdır.
- Belgeler: [Google masaüstü OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
  · [Microsoft IMAP/SMTP OAuth](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth)

## Yerel API

Ayrıntılı uç listesi ve çalıştırılabilir PowerShell örnekleri: [API ve token kılavuzu](API.md).

Arayüzde **Yerel API erişim tokenları** bölümünde hesabı, yetkiyi ve 1–1440
dakika arasındaki süreyi seç veya **Süresiz token** kutusunu işaretle.
Yetki ve hesap kapsamı her iki token türünde de aynıdır. Süreli tokenlar
uygulama kapanınca veya kasa kilitlenince iptal olur. Süresiz tokenın
yalnızca doğrulama özeti şifreli kasada saklanır; uygulamayı yeniden açıp
kasayı açtığında token tekrar çalışır. Süresiz token listeden iptal
edilebilir. Mevcut hesap ayarlarının değiştirilmesi veya yedek geri
yüklenmesi her iki token türünü iptal eder. Tokenlar ayar yedeğine eklenmez.

Tüm istekler için Authorization: Bearer <TOKEN> başlığı kullanılır.

| GET yolu | Parametreler | Yetki |
| --- | --- | --- |
| /api/v1/accounts | yok | başlık veya içerik |
| /api/v1/folders | account | başlık veya içerik |
| /api/v1/messages | account, folder, limit, q | başlık veya içerik; q yalnızca içerik |
| /api/v1/message | account, folder, uid | içerik |

API e-posta göndermez, silmez, ekleri indirmez. Bir bulut asistanı bu
makinenin localhost adresine doğrudan bağlanamaz. Servisi internete açma;
uzak erişim gerekiyorsa ayrıca kimlik doğrulamalı, özel bir bağlantı tasarla.

## Yedek

- **Klasörü ZIP olarak indir**: EML arşivi (şifresiz, özel e-postalar içerebilir).
- **Ayar yedeğini indir**: hesap adresi, IMAP/SMTP ayarları ve giriş bilgileri
  içeren, scrypt + AES-256-GCM ile korunan şifreli dosya.
- **Yedeği geri yükle**: yedek dosyasını ve o yedeğin parolasını gir, onayla.
  Uygulama önce mevcut şifreli kasanın bir kopyasını saklar. İçe aktarılan
  ayarlar açık kasanın parolasıyla yeniden şifrelenir.
- Kasa Windows'ta LocalAppData altındaki FreeLLMail klasöründedir; kaynak
  klasörüne parola, posta veya token yazılmaz.

## Geliştirme

    npm.cmd ci --ignore-scripts
    npm.cmd test
    npm.cmd start

Testler gerçek e-posta hesabına bağlanmaz veya gerçek mesaj göndermez.




## Yapay zekâ ile düzenleme

Arayüzde **Yapay zekâ: okuma ve düzenleme önerisi** yetkisiyle hesap kapsamlı
bir token üret. Süre 1–60 dakika, süresiz seçilemez. Tokenı yalnızca güvenilir
yerel istemcide kullan; paylaşım amaçlı internet adresine gönderme.

1. GET /api/v1/messages ile mesaj UID'lerini, GET /api/v1/message ile
   ilgili klasörün uidValidity değerini al.
2. POST /api/v1/changes çağrısında Bearer token ve JSON gövde gönder:

~~~json
{
  "account": "hesap-kimliği",
  "folder": "INBOX",
  "uidValidity": "42",
  "items": [
    { "uid": 7, "action": "trash", "reason": "Açık promosyon" },
    { "uid": 8, "action": "move", "destination": "Arsiv" },
    { "uid": 9, "action": "unread" }
  ]
}
~~~

3. FreeLLMail’de **Yapay zekâ düzenleme önerileri → Önerileri yenile** ile
   grubu inceleyip onayla veya reddet. Yapay zekâ tokenı bunu onaylayamaz.
4. GET /api/v1/changes/{id} ile sonucu oku. 'read', 'unread', 'move' ve
   'trash' desteklenir. Her öneride en fazla 15 ileti bulunur; öneri en
   çok 15 dakika ve token etkin olduğu sürece onaylanabilir.

Varsayılan koruma Özel, Ozel ve Private adlı klasörleri/etiketleri kapsar.
Gmail etiketleri doğrulanamazsa veya başka bir sunucuda korumalı bir klasör
varsa ve ileti kimliği doğrulanamazsa öneri uygulanmaz. Taşıma sunucuda
IMAP MOVE gerektirir. Öneriler uygulama kapanınca, kasa kilitlenince ya da
token iptal edilince temizlenir. API, onay olsa bile posta gönderemez ve
kalıcı silme yapamaz.


## Bağış ve destek

- [GitHub Sponsors](https://github.com/sponsors/tapsin)
- [Ko-fi](https://ko-fi.com/tapsin)
- [Patreon](https://patreon.com/tapsin)
- [NOWPayments](https://nowpayments.io/donation/tapsin)

| Varlık ve ağ | Herkese açık bağış adresi |
| --- | --- |
| USDT · Tron (TRC20) | `TYCK6ZyMS6UDt787foPH2QwFuvkdqMw1Jv` |
| USDT · BNB Smart Chain (BEP20 / BSC) | `0x15aac92a1945ddbe5c79304bfa388d6be99b26a3` |

Göndermeden önce ağı ve adresi doğrulayın. Kripto transferleri geri alınamaz.
---

## 💝 Destekle / Support

Eğer bu proje sana yararlı olduysa, lütfen destekle:

- **Bağış**: [nowpayments.io/donation/tapsin](https://nowpayments.io/donation/tapsin)
- **GitHub Sponsor**: [Sponsor olmak için tıkla](https://github.com/sponsors/tapsin)
- **Ko-fi**: [Ko-fi.com/tapsin](https://ko-fi.com/tapsin)
- ⭐ **GitHub'da yıldız ver** — Gratis ve yardımcı!

---

## 🙏 Teşekkürler

Tüm açık kaynaklı kütüphanelere ve topluluğa teşekkürler.

---

## 👨‍💻 Yazar

**Sercan Tapşin** ([@tapsin](https://github.com/tapsin))

---

## 📝 License

MIT License — [LICENSE](LICENSE) dosyasını oku

---

Made with ❤️ by Sercan Tapşin
