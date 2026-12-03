# FreeLLMail API ve token kılavuzu

FreeLLMail açıkken API adresi **http://127.0.0.1:4817/api/v1**. Yalnızca
FreeLLMail’in çalıştığı bilgisayardan erişilir. Portu internete açmayın.

## Token oluştur

**Yerel API erişim tokenları** bölümünde hesap ve yetkileri seçin.
Gerçek tokenı sohbete, komut geçmişine veya GitHub’a koymayın.

| Yetki | İzin | Süre |
| --- | --- | --- |
| Klasörler ve başlıklar | Hesapları, klasörleri ve başlıkları listeler | 1–1440 dakika veya süresiz |
| Klasörler, başlıklar ve içerik | Ayrıca arama yapar ve düz metni okur | 1–1440 dakika veya süresiz |
| Yapay zekâ: okuma ve düzenleme önerisi | Ayrıca yerel onaya öneri sunar ve kendi önerisinin sonucunu okur | 1–60 dakika |

Kasa kilitliyken API kullanılamaz. Süreli tokenlar kasa kilidinde veya
uygulama kapanınca iptal olur. Süresiz tokenlar kasa açılınca tekrar çalışır
ve listeden iptal edilebilir. Kayıtlı hesabı değiştirmek veya ayar yedeği
geri yüklemek mevcut tokenları iptal eder.

## Uçlar

Tüm çağrılar **Authorization: Bearer TOKEN** gerektirir. POST için
**Content-Type: application/json** kullanılır.

| Yöntem ve yol | Parametreler | Gerekli yetki |
| --- | --- | --- |
| GET /accounts | Yok | Herhangi bir token |
| GET /folders | account | Herhangi bir token |
| GET /messages | account, folder (varsayılan INBOX), limit (varsayılan 40, en çok 100), q (arama, isteğe bağlı) | Başlık; q için içerik |
| GET /message | account, uid, folder (varsayılan INBOX) | İçerik veya düzenleme |
| POST /changes | JSON: account, folder, uidValidity, items | Düzenleme |
| GET /changes/{id} | Öneri kimliği | Öneriyi hazırlayan düzenleme tokenı |

API doğrudan posta göndermez, ek indirmez veya kalıcı silmez. Bir düzenleme
önerisini yalnızca yerel FreeLLMail arayüzünde onaylayabilirsiniz.

## Windows PowerShell: posta oku

Aşağıdaki komutları FreeLLMail’in çalıştığı bilgisayarda çalıştırın. Tokenı
komuta yapıştırmak yerine, komutun açtığı gizli giriş istemine yazın.

~~~powershell
$base = 'http://127.0.0.1:4817/api/v1'
$secret = Read-Host 'FreeLLMail tokenı' -AsSecureString
$token = [System.Net.NetworkCredential]::new('', $secret).Password
$headers = @{ Authorization = "Bearer $token" }
Remove-Variable token, secret

$accounts = @(Invoke-RestMethod "$base/accounts" -Headers $headers)
$accounts | Select-Object id, label, email

$account = Read-Host 'Listeden hesap kimliği'
$aid = [Uri]::EscapeDataString($account)
Invoke-RestMethod "$base/folders?account=$aid" -Headers $headers

# Klasörün görünen adını değil, path değerini kullan.
$folder = 'INBOX'
$fid = [Uri]::EscapeDataString($folder)
$messages = @(Invoke-RestMethod "$base/messages?account=$aid&folder=$fid&limit=25" -Headers $headers)
$messages | Select-Object uid, subject, from, date, seen

# İsteğe bağlı arama: içerik yetkisi gerekir.
$q = [Uri]::EscapeDataString('örnek arama')
Invoke-RestMethod "$base/messages?account=$aid&folder=$fid&q=$q" -Headers $headers

$uid = [int](Read-Host 'Listeden mesaj UID numarası')
$message = Invoke-RestMethod "$base/message?account=$aid&folder=$fid&uid=$uid" -Headers $headers
$message | Select-Object subject, from, date, text, uidValidity
~~~

## Windows PowerShell: Çöp Kutusu önerisi

Önceki örnekteki token **düzenleme önerisi** yetkisine sahip olmalı.
UID ve UIDVALIDITY, mesajı doğru klasörle eşleştirir.

~~~powershell
$payload = @{
  account     = $account
  folder      = $folder
  uidValidity = [string]$message.uidValidity
  items       = @(@{
    uid    = $uid
    action = 'trash'
    reason = 'Açık reklam; yerel onaya gönder'
  })
} | ConvertTo-Json -Depth 5

$proposal = Invoke-RestMethod "$base/changes" -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $payload
$proposal | Select-Object id, status, count
~~~

Öneri başına aynı klasörden en çok 15 farklı ileti seçilebilir.
İşlemler: **trash**, **move** (destination alanına hedef klasörün tam
yolu), **read**, **unread**. Özel klasör/etiket koruması uygulanır.
Taşıma için posta sunucusunda IMAP MOVE desteği gerekir.

FreeLLMail’de **Yapay zekâ düzenleme önerileri → Önerileri yenile → Bu
grubu onayla** ya da **Reddet**. Grup en fazla 15 dakika bekler ve
tokenın süresi daha erken dolarsa kapanır. Sonucu oku:

~~~powershell
Invoke-RestMethod "$base/changes/$($proposal.id)" -Headers $headers
Remove-Variable headers -ErrorAction SilentlyContinue
~~~

Durumlar: **awaiting**, **running**, **applied**, **partial**, **failed**,
**rejected**, **expired**. Sonuç varsa result listesinde her UID için
işlemin başarılı olup olmadığını belirten ok alanı yer alır.

## Hata kodları

- **400:** Parametre veya posta sunucusu gerekli koşulu karşılamadı. error alanına bakın.
- **401:** Token geçersiz, süresi dolmuş veya iptal edilmiş.
- **403 / 405:** Yetki veya HTTP yöntemi bu işlem için uygun değil.
- **404:** Hesap ya da öneri bulunamadı veya bu tokene ait değil.
- **423:** Kasa kilitli; arayüzden açın.
- **429:** Çok fazla eş zamanlı işlem var; kısa süre sonra tekrar deneyin.
