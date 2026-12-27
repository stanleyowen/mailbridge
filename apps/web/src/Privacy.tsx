import { useWords, type Lang } from './i18n.ts';

const TEXT: Record<Lang, { title: string; draft: string; parts: [string, string[]][] }> = {
  en: {
    title: 'Privacy', draft: 'Draft. It will be finished before sign-ups open.',
    parts: [
      ['What we store', ['Your Google address and Google’s ID for your account.', 'For each mailbox: the name and label you chose, when it was last checked, how many messages were copied, and message numbers.', 'Your mailbox server, username and password, and the Gmail permission. All locked, and only the mail-fetching program can unlock them.', 'Keyed fingerprints of copied messages, for up to 30 days, so nothing is copied twice.']],
      ['What we never store', ['Subjects, senders, message text or attachments. Mail passes through memory on its way to Gmail and is not written to disk or logs.']],
      ['What we do with Google data', ['We use your Google address to sign you in, and the Gmail permission only to add your mail and its label. We don’t sell, share or use it for advertising, and nobody reads it.']],
      ['Who else is involved', ['Google signs you in and receives your mail. Cloudflare carries traffic to our server, and Netlify hosts this page. Neither can unlock a password you have saved.']],
      ['A risk to know about', ['Mailbridge has to log in to your mailbox for you. Someone who took full control of our running server could misuse that. Use an app password where your provider offers one.']],
      ['Leaving', ['Deleting your account removes everything above right away and gives up our Gmail access within minutes. You can download your data first.']],
    ],
  },
  'zh-TW': {
    title: '隱私權', draft: '這是草稿，開放註冊前會完成。',
    parts: [
      ['我們儲存的資料', ['您的 Google 郵件地址，以及 Google 給您帳戶的識別碼。', '每個信箱的名稱和標籤、上次檢查時間、已複製的信件數，以及信件編號。', '信箱的伺服器、使用者名稱、密碼，以及 Gmail 權限。這些都已加密，只有負責收信的程式能解開。', '已複製信件的加密指紋，最多保留 30 天，用來避免重複複製。']],
      ['我們不會儲存的資料', ['主旨、寄件者、信件內容和附件。信件只會經過記憶體送往 Gmail，不會寫入硬碟或記錄檔。']],
      ['如何使用 Google 資料', ['我們只用您的 Google 地址讓您登入，並只用 Gmail 權限新增信件和標籤。不會出售、分享或用於廣告，也沒有人會閱讀。']],
      ['其他參與的服務', ['Google 負責登入並接收信件，Cloudflare 負責將流量傳到我們的伺服器，Netlify 提供這個網頁。Cloudflare 和 Netlify 都無法解開您已儲存的密碼。']],
      ['您應該知道的風險', ['Mailbridge 必須代您登入信箱。如果有人完全控制了我們運作中的伺服器，就可能濫用這項能力。若信箱業者提供應用程式密碼，請優先使用。']],
      ['離開時', ['刪除帳號會立即移除以上所有資料，並在幾分鐘內放棄 Gmail 存取權。您可以先下載自己的資料。']],
    ],
  },
};

export function Privacy() {
  const { t, lang } = useWords(); const p = TEXT[lang];
  return (
    <main className="prose"><p><a href="/">← {t('back')}</a></p><h1>{p.title}</h1><p className="notice">{p.draft}</p>
      {p.parts.map(([h, lines]) => <section key={h}><h2>{h}</h2>{lines.length > 1 ? <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul> : <p>{lines[0]}</p>}</section>)}
    </main>
  );
}
