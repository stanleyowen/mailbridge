import { useWords, type Lang } from './i18n.ts';

const CONTACT = 'me@stanleyowen.com';
const DATE = '2027-01-04';
type Doc = { title: string; since: string; contact: string; coming?: [string, ...string[]]; parts: [string, string[]][] };

const PRIVACY: Record<Lang, Doc> = {
  en: {
    title: 'Privacy', since: `In effect from ${DATE}.`, contact: 'Questions, or to use any of these rights:',
    parts: [
      ['Who runs Mailbridge', ['Stanley Owen, an individual, on a home server in Taiwan. Mailbridge is free and makes no money from your data.']],
      ['What we store, and why', [
        'Your Google address and Google’s ID for your account, to sign you in.',
        'A small copy of your Google profile picture, to show next to your address. It is renewed each time you sign in. Google sends your name along with it, which we don’t store.',
        'For each mailbox: the name and label you chose, whether it uses IMAP or POP, when it was last checked, how many messages were copied, and message numbers, to know where to continue.',
        'Your mailbox server, username and password, and your Gmail permission, to fetch and deliver your mail. They are locked, and only the mail-fetching program can unlock them.',
        'If you connect Gmail with an app password: that password and your Gmail address, to deliver your mail. It is locked with a key of its own, and only the program that delivers to Gmail can unlock it.',
        'Keyed fingerprints of copied messages for up to 31 days, so nothing is copied twice. POP servers don’t number their messages, so for POP mailboxes we keep a fingerprint of each message for as long as it stays there and 31 days after.',
        'Sign-in sessions for up to 30 days, and scrambled network addresses for up to a day, to limit abuse.']],
      ['What we never store', ['Subjects, senders, message text and attachments. Mail passes through memory on its way to Gmail. It is not written to disk or logs, and nobody reads it.']],
      ['Google data', [
        'We ask Google for your address, your basic profile (for the picture), permission to add mail, and permission to manage labels. We use the labels permission only to find or create the label you chose. This permission doesn’t let us read, search or delete the mail in your Gmail.',
        'An app password, if you choose that way instead, opens your whole Gmail. The program that uses it can only add mail and create the label you chose. It has no way to read, search or delete.',
        'Mailbridge’s use of information received from Google APIs follows the Google API Services User Data Policy, including the Limited Use requirements. We use it only to provide this service. We don’t sell it, use it for advertising or to train AI, or pass it to anyone except as needed to run the service, for security, or where the law requires it.']],
      ['Other companies involved', [
        'Google signs you in and receives your mail. Netlify and Cloudflare deliver this website, and Cloudflare also carries traffic to our server. They work worldwide, so your data may pass through other countries.',
        'Your mailbox password, and your app password for Gmail if you use one, are locked before they leave your browser, so none of them can read them on the way. As with any website, you do rely on them to deliver our page unchanged.']],
      ['How we protect it', [
        'Every connection over the internet is encrypted with HTTPS or TLS: from your browser to us, and from us to Google and to your mailbox server.',
        'Your mailbox server, username and password, and your Gmail permission, are encrypted where we store them, with AES-256 and RSA. Only the mail-fetching program has the key.',
        'App passwords for Gmail are encrypted the same way, with a different key that only the delivering program has.',
        'Each program has its own database login with only the access it needs. The one that serves this website can’t read those encrypted details back.']],
      ['Cookies', ['Only the ones needed to sign you in, and your language choice. No advertising and no tracking.']],
      ['How long we keep it', ['Until you remove the mailbox or delete your account. That deletes it right away and gives up our Gmail access within minutes. If you used an app password, please also remove it in your Google account, because we can’t do that for you. Backups are deleted after 7 days, and app passwords for Gmail are never in them.']],
      ['Your rights', ['You can see and download your data, correct it, pause its use or delete it on this site at any time. You don’t have to give us any data, but the service can’t work without it. Under Taiwan’s Personal Data Protection Act you can also ask us to do these things for you.']],
      ['A risk to know about', ['Mailbridge has to log in to your mailbox for you. Someone who took full control of our running server could misuse that. If you connected Gmail with an app password, they could also read or delete your Gmail; with Google’s own permission they could only add mail. For your other mailboxes, use an app password if your provider offers one, and don’t add a mailbox whose password also protects something you can’t risk. If your data were ever exposed, we would email you and say what happened.']],
      ['Changes', ['We will announce important changes on this site before they take effect. Every past version is public in the source code.']],
    ],
  },
  'zh-TW': {
    title: '隱私權政策', since: `自 ${DATE} 起生效。`, contact: '如有疑問或要行使以上權利，請聯絡：',
    parts: [
      ['誰經營 Mailbridge', ['由個人 Stanley Owen 經營，伺服器位於台灣的住家。Mailbridge 免費，也不會利用您的資料獲利。']],
      ['儲存哪些資料、用途為何', [
        '您的 Google 郵件地址與 Google 帳戶識別碼：用於登入。',
        '您的 Google 大頭貼的小尺寸圖片：顯示在郵件地址旁，每次登入時更新。Google 會同時提供您的姓名，但我們不會儲存。',
        '每個信箱的名稱、標籤、使用 IMAP 還是 POP、上次檢查時間、已複製的信件數和信件編號：用於判斷從哪裡繼續。',
        '信箱的伺服器、使用者名稱、密碼，以及 Gmail 權限：用於收取和送達信件。這些資料都已加密，只有負責收信的程式能解開。',
        '如果您以應用程式密碼連結 Gmail：該密碼與您的 Gmail 地址，用於送達信件。它以專用的金鑰加密，只有負責送信到 Gmail 的程式能解開。',
        '已複製信件的加密指紋，最多保留 31 天：避免重複複製。POP 伺服器不會為信件編號，因此對 POP 信箱，只要信件還在原信箱中，以及離開後的 31 天內，我們都會保留每封信件的指紋。',
        '登入狀態最多保留 30 天，經雜湊處理的網路位址最多保留一天：用於防止濫用。']],
      ['我們不會儲存的資料', ['主旨、寄件者、信件內容和附件。信件只會經過記憶體送往 Gmail，不會寫入硬碟或記錄檔，也沒有人會閱讀。']],
      ['Google 資料', [
        '我們向 Google 取得您的郵件地址、基本個人資料（用於顯示大頭貼）、新增信件的權限，以及管理標籤的權限。標籤權限只用於尋找或建立您選擇的標籤。這項權限無法讓我們讀取、搜尋或刪除您 Gmail 裡的信件。',
        '如果您改用應用程式密碼，它會開放您的整個 Gmail。使用它的程式只能新增信件和建立您選擇的標籤，無法讀取、搜尋或刪除信件。',
        'Mailbridge 使用從 Google API 取得的資訊時，會遵守《Google API 服務使用者資料政策》，包括「有限使用」規定。資料只用於提供本服務，不會出售、用於廣告或訓練 AI，也不會交給他人，除非是為了運作本服務、維護安全或依法必須提供。']],
      ['其他參與的公司', [
        'Google 負責登入並接收信件。Netlify 和 Cloudflare 負責傳送本網站，Cloudflare 也負責將流量傳到我們的伺服器。這些公司在全球營運，您的資料可能會經過其他國家。',
        '信箱密碼，以及您可能使用的 Gmail 應用程式密碼，在離開您的瀏覽器之前就已加密，因此傳送途中這些公司都無法讀取。不過，和任何網站一樣，您仍須信任它們會原樣傳送我們的網頁。']],
      ['如何保護您的資料', [
        '所有經過網際網路的連線都以 HTTPS 或 TLS 加密，包括您的瀏覽器到我們的伺服器，以及我們到 Google 和您信箱伺服器的連線。',
        '信箱的伺服器、使用者名稱、密碼，以及 Gmail 權限，都以 AES-256 和 RSA 加密儲存。只有負責收信的程式持有金鑰。',
        'Gmail 的應用程式密碼也以相同方式加密，但使用另一組金鑰，只有負責送信的程式持有。',
        '每個程式都有自己的資料庫帳號，只能存取所需的資料。為本網站提供服務的程式無法讀回這些加密資料。']],
      ['Cookie', ['只使用登入所需的 Cookie，並記住您選擇的語言。沒有廣告，也沒有追蹤。']],
      ['保留多久', ['保留到您移除信箱或刪除帳號為止。屆時資料會立即刪除，並在幾分鐘內放棄 Gmail 存取權。如果您使用應用程式密碼，也請到您的 Google 帳戶移除它，這一步我們無法代勞。備份會在 7 天後刪除，其中不含 Gmail 的應用程式密碼。']],
      ['您的權利', ['您隨時可以在本網站查看、下載、更正、暫停使用或刪除您的資料。您可以自由決定是否提供資料，但不提供就無法使用本服務。依《個人資料保護法》，您也可以要求我們代為處理。']],
      ['您應該知道的風險', ['Mailbridge 必須代您登入信箱。如果有人完全控制了我們運作中的伺服器，就可能濫用這項能力。如果您以應用程式密碼連結 Gmail，對方還可能讀取或刪除您的 Gmail；使用 Google 本身的權限時，則只能新增信件。對於其他信箱，若信箱業者提供應用程式密碼，請優先使用；如果同一組密碼也保護著您無法承擔風險的資料，請不要新增該信箱。萬一您的資料外洩，我們會寄信通知您並說明情況。']],
      ['變更', ['重要變更會在生效前於本網站公告。所有舊版本都可以在公開的原始碼中查閱。']],
    ],
  },
};

const TERMS: Record<Lang, Doc> = {
  en: {
    title: 'Terms', since: `In effect from ${DATE}.`, contact: 'Questions:',
    parts: [
      ['The service', ['Mailbridge copies new mail from mailboxes you choose into your Gmail. It is free, and run by one person on a home server.']],
      ['Your side', ['Only add mailboxes that are yours or that you are allowed to use.', 'Check that your school or employer allows it. Some don’t permit sharing passwords or forwarding mail.', 'Don’t try to break in, get around the limits, or use Mailbridge to test passwords or send spam.']],
      ['What we can’t promise', ['The service is provided as it is. It can be late, stop for a while, or miss or duplicate a message. Your original mailbox is never changed, so keep it, and check it for anything important.', 'As far as the law allows, we are not liable for losses from using Mailbridge. Nothing here limits rights the law doesn’t let you give up.']],
      ['Ending it', ['You can leave at any time by deleting your account. We may pause or close accounts that break these terms or endanger the service. If we ever shut down, we will say so here in advance where we can.']],
      ['Source code', ['The code is open source under the AGPL-3.0 licence, so you can also run your own copy.']],
      ['Law', ['Taiwan’s law applies.']],
    ],
  },
  'zh-TW': {
    title: '服務條款', since: `自 ${DATE} 起生效。`, contact: '如有疑問：',
    parts: [
      ['服務內容', ['Mailbridge 會把您指定信箱的新信件複製到您的 Gmail。本服務免費，由一個人在住家的伺服器上經營。']],
      ['您的責任', ['只新增屬於您或您有權使用的信箱。', '請先確認學校或公司是否允許。有些單位不允許提供密碼給他人或轉寄信件。', '請勿嘗試入侵、規避限制，或利用 Mailbridge 測試密碼或寄送垃圾信。']],
      ['我們無法保證的事', ['本服務依現況提供，可能會延遲、暫停，或漏掉、重複複製信件。我們不會更動您原本的信箱，請繼續保留，重要信件請直接到原信箱確認。', '在法律允許的範圍內，我們對使用 Mailbridge 造成的損失不負賠償責任。本條款不影響法律保障、不得放棄的權利。']],
      ['終止', ['您隨時可以刪除帳號離開。對於違反條款或危害服務的帳號，我們可能暫停或關閉。若要停止服務，我們會盡可能提前在此公告。']],
      ['原始碼', ['程式碼以 AGPL-3.0 授權開放，您也可以自行架設。']],
      ['適用法律', ['適用中華民國（台灣）法律。']],
    ],
  },
};

export function Policy({ which }: { which: 'privacy' | 'terms' }) {
  const { lang } = useWords(); const p = (which === 'privacy' ? PRIVACY : TERMS)[lang];
  return (
    <main id="main" tabIndex={-1} className="prose"><h1>{p.title}</h1><p className="muted">{p.since}</p>
      {p.coming && <div className="notice"><div><h2>{p.coming[0]}</h2>{p.coming.slice(1).map((text) => <p key={text}>{text}</p>)}</div></div>}
      {p.parts.map(([h, lines]) => <section key={h}><h2>{h}</h2>{lines.length > 1 ? <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul> : <p>{lines[0]}</p>}</section>)}
      <p className="contact">{p.contact} <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>
    </main>
  );
}
