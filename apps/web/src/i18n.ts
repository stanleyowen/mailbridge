import { createContext, useContext } from 'react';

const en = {
  title: 'Mailbridge: any mailbox, inside Gmail',
  heroTitle: 'Any mailbox, inside Gmail.',
  heroText: 'Mailbridge copies new mail from your school, work or personal mailbox into Gmail, day and night. Most mail arrives within seconds, or about a minute on older servers.',
  heroWhy: 'Gmail’s own “Check mail from other accounts” ends in January 2027.',
  signIn: 'Sign in with Google', free: 'Free and open source.',
  closed: 'Sign-ups aren’t open yet. If you already have an account, you can still sign in.',
  full: 'All Gmail places are taken for now. You can still sign up and join the waitlist.',
  exampleFrom1: 'Registrar’s Office', exampleSubject1: 'Course selection opens Monday', exampleFrom2: 'Team calendar', exampleSubject2: 'Meeting moved to 15:00', exampleFrom3: 'Library', exampleSubject3: 'Your book is ready to collect', exampleNow: 'now', school: 'School', work: 'Work',
  factPasswordTitle: 'Your password is locked in your browser', factPassword: 'Only the program that fetches your mail can unlock it. It is never shown again, not even to you.',
  factGmailTitle: 'We can add to Gmail, not read it', factGmail: 'The permission you give covers adding mail and labels. It can’t open or delete anything already there.',
  factSourceTitle: 'Your old mailbox stays as it is', factSource: 'It is opened read-only. Nothing is deleted, moved or marked as read.',
  terms: 'Terms', renew: 'Renew Gmail connection', privacy: 'Privacy', source: 'Source code', language: '繁體中文', back: 'Back',
  signOut: 'Sign out', signOutAll: 'Sign out everywhere', account: 'Account', exportData: 'Download my data', deleteAccount: 'Delete account',
  deleteAccountTitle: 'Delete your account?', deleteAccountText: 'Your mailboxes, saved passwords and settings are removed now, and Mailbridge gives up its Gmail access. Mail already copied stays in Gmail.',
  cancel: 'Cancel', save: 'Save', close: 'Close',
  gmailTitle: 'Connect Gmail', gmailText: 'Mail will go to {email}. Google will ask about two permissions: adding mail, and labels. Tick both.', gmailUnverified: 'Google may warn that it hasn’t verified this app. That is expected until its review is done.', gmailButton: 'Continue to Google',
  waitTitle: 'You’re on the waitlist', waitText: 'Google limits new apps to 100 people, and those places are taken. You can connect Gmail here once Google approves Mailbridge. You can also run your own copy.', waitRetry: 'Check for a place',
  revokedTitle: 'Gmail needs connecting again', revokedText: 'Google no longer accepts our permission for {email}, so your mail is waiting. It will catch up once you reconnect.', reconnect: 'Reconnect Gmail',
  connectedTo: 'Delivering to {email}', disconnect: 'Disconnect Gmail', disconnectTitle: 'Disconnect Gmail?', disconnectText: 'Mail stops arriving until you connect again. Your mailboxes stay saved.',
  mailboxes: 'Mailboxes', add: 'Add mailbox', none: 'No mailboxes yet', noneText: 'Add the one whose mail you want in Gmail.', max: 'You can add up to 3 mailboxes.',
  stChecking: 'Logging in…', stWorking: 'Working', stChecked: 'checked {time}', stPaused: 'Paused', stPassword: 'Needs your password', stTrouble: 'Trying again', stWaiting: 'Waiting for Gmail',
  copied: '{n} copied', failedMail: '{n} could not be copied', pause: 'Pause', resume: 'Resume', edit: 'Edit', changePassword: 'Change password', remove: 'Remove',
  removeTitle: 'Remove {name}?', removeText: 'Its password is deleted and new mail stops being copied. Mail already in Gmail stays.',
  address: 'Email address', password: 'Password', server: 'Mail server (IMAP)', username: 'Username', usernameHint: 'Usually the full address. Some schools use only the student number.', serverHint: 'Always uses an encrypted connection on port 993.',
  label: 'Gmail label', labelHint: 'Leave empty for none.', name: 'Name',
  which: 'Which mail?', whichNew: 'New mail only', whichWeek: 'Also the last 7 days', whichWeekHint: 'Mail that is already in Gmail may appear twice.',
  passwordNote: 'We store your server, username and password, locked. If your provider offers app passwords, use one. A school password may also open other school systems.',
  outlook: 'Microsoft accounts (Outlook, Hotmail, Microsoft 365) don’t accept passwords from other apps, so they can’t be added yet.', gmailSource: 'This is already a Gmail address. Google needs an app password for this to work.',
  submitAdd: 'Add mailbox', submitPassword: 'Save password', working: 'Locking and saving…',
  problem_link_expired: 'That sign-in took too long. Please try again.', problem_not_allowed: 'Google sign-in was cancelled.', problem_google_failed: 'Google didn’t complete the sign-in. Please try again.', problem_signed_out: 'You were signed out. Please sign in again.',
  problem_wrong_account: 'Please choose the same Google account you signed in with. Mail only goes to that account.', problem_permission_missing: 'Both Gmail permissions are needed. Please try again and tick both boxes.', problem_waitlist: 'Someone else took the last place. You’re on the waitlist.', problem_too_many_tries: 'Too many tries. Please wait a while.', problem_signups_closed: 'Sign-ups aren’t open yet.',
  err_offline: 'Can’t reach Mailbridge. Check your connection and try again.', err_too_many: 'You can add up to 3 mailboxes.', err_gmail_not_connected: 'Connect Gmail first.', err_invalid_label: 'Gmail doesn’t allow that label name.', err_invalid_name: 'Please enter a shorter name.', err_key_mismatch: 'Your password was not sent: the security key doesn’t match this site. Please tell us.', err_unknown: 'Something went wrong. Please try again.', err_invalid_server: 'That isn’t a valid server name.',
  mb_login: 'The server refused this username or password.', mb_server_not_found: 'This mail server can’t be found. Check its name.', mb_server_not_allowed: 'This server address can’t be used.', mb_bad_certificate: 'This server’s security certificate isn’t valid, so we didn’t send the password.', mb_gmail_label_refused: 'Gmail refused the label. Choose another name.', mb_gmail_account_mismatch: 'Gmail is connected to a different account than when you added this mailbox. Mail is on hold to protect it. Please tell us.', mb_other: 'The connection failed. We keep trying, and nothing is lost.',
};
export type Key = keyof typeof en;

const zh: Record<Key, string> = {
  title: 'Mailbridge：在 Gmail 收任何信箱的信',
  heroTitle: '任何信箱的信，都在 Gmail 裡看。',
  heroText: 'Mailbridge 會全天候把學校、公司或個人信箱的新信件複製到 Gmail。多數信件幾秒內就會送達，較舊的伺服器約需一分鐘。',
  heroWhy: 'Gmail 內建的「查看其他帳戶的郵件」將於 2027 年 1 月停止服務。',
  signIn: '使用 Google 帳戶登入', free: '免費、開放原始碼。',
  closed: '目前尚未開放註冊。已有帳號的使用者仍可登入。', full: '目前 Gmail 名額已滿，您仍可註冊並加入候補名單。',
  exampleFrom1: '教務處', exampleSubject1: '下週一開始選課', exampleFrom2: '團隊行事曆', exampleSubject2: '會議改到 15:00', exampleFrom3: '圖書館', exampleSubject3: '您預約的書已可取書', exampleNow: '剛剛', school: '學校', work: '工作',
  factPasswordTitle: '密碼在您的瀏覽器中就已加密', factPassword: '只有負責收信的程式能解開。儲存後不會再顯示，連您自己也看不到。',
  factGmailTitle: '只能新增信件，不能讀取', factGmail: '您授予的權限只有新增信件和標籤，無法開啟或刪除 Gmail 裡原有的內容。',
  factSourceTitle: '原本的信箱不會變動', factSource: '我們以唯讀方式開啟，不會刪除、移動信件，也不會標示為已讀。',
  terms: '服務條款', renew: '更新 Gmail 連結', privacy: '隱私權', source: '原始碼', language: 'English', back: '返回',
  signOut: '登出', signOutAll: '登出所有裝置', account: '帳號', exportData: '下載我的資料', deleteAccount: '刪除帳號',
  deleteAccountTitle: '要刪除帳號嗎？', deleteAccountText: '您的信箱設定和已儲存的密碼會立即刪除，Mailbridge 也會放棄 Gmail 存取權。已複製的信件會留在 Gmail。',
  cancel: '取消', save: '儲存', close: '關閉',
  gmailTitle: '連結 Gmail', gmailText: '信件會送到 {email}。Google 會詢問兩項權限：新增信件和標籤，請兩項都勾選。', gmailUnverified: 'Google 可能會提醒這個應用程式尚未經過驗證，在審查完成前這是正常的。', gmailButton: '前往 Google',
  waitTitle: '您已在候補名單中', waitText: 'Google 限制新應用程式最多 100 人使用，目前名額已滿。等 Google 核准後，您就能在這裡連結 Gmail。您也可以自行架設。', waitRetry: '查看是否有名額',
  revokedTitle: '需要重新連結 Gmail', revokedText: 'Google 已不接受我們對 {email} 的權限，信件暫時停止送達。重新連結後會補上。', reconnect: '重新連結 Gmail',
  connectedTo: '送達 {email}', disconnect: '中斷 Gmail 連結', disconnectTitle: '要中斷 Gmail 連結嗎？', disconnectText: '重新連結前不會再收到信件，信箱設定會保留。',
  mailboxes: '信箱', add: '新增信箱', none: '還沒有信箱', noneText: '新增您想在 Gmail 收信的信箱。', max: '最多可新增 3 個信箱。',
  stChecking: '登入中…', stWorking: '運作中', stChecked: '{time}檢查過', stPaused: '已暫停', stPassword: '需要您的密碼', stTrouble: '重試中', stWaiting: '等待 Gmail 連結',
  copied: '已複製 {n} 封', failedMail: '{n} 封無法複製', pause: '暫停', resume: '繼續', edit: '編輯', changePassword: '更改密碼', remove: '移除',
  removeTitle: '要移除 {name} 嗎？', removeText: '密碼會被刪除，也不再複製新信件。已在 Gmail 的信件會保留。',
  address: '電子郵件地址', password: '密碼', server: '郵件伺服器（IMAP）', username: '使用者名稱', usernameHint: '通常是完整的郵件地址，有些學校只用學號。', serverHint: '一律使用 993 連接埠的加密連線。',
  label: 'Gmail 標籤', labelHint: '不需要標籤請留空。', name: '名稱',
  which: '要複製哪些信件？', whichNew: '只有新信件', whichWeek: '也包含最近 7 天', whichWeekHint: '已經在 Gmail 的信件可能會重複。',
  passwordNote: '我們會加密儲存您的伺服器、使用者名稱和密碼。如果信箱業者提供應用程式密碼，請優先使用。學校密碼可能也能登入其他校務系統，請留意。',
  outlook: 'Microsoft 帳戶（Outlook、Hotmail、Microsoft 365）不接受其他應用程式以密碼登入，目前無法新增。', gmailSource: '這已經是 Gmail 地址，需使用 Google 的應用程式密碼才能運作。',
  submitAdd: '新增信箱', submitPassword: '儲存密碼', working: '加密並儲存中…',
  problem_link_expired: '登入逾時，請再試一次。', problem_not_allowed: '已取消 Google 登入。', problem_google_failed: 'Google 未完成登入，請再試一次。', problem_signed_out: '您已登出，請重新登入。',
  problem_wrong_account: '請選擇登入時使用的同一個 Google 帳戶，信件只會送到該帳戶。', problem_permission_missing: '需要兩項 Gmail 權限，請再試一次並全部勾選。', problem_waitlist: '最後一個名額剛被使用，您已加入候補名單。', problem_too_many_tries: '嘗試次數過多，請稍後再試。', problem_signups_closed: '目前尚未開放註冊。',
  err_offline: '無法連線到 Mailbridge，請檢查網路後再試。', err_too_many: '最多可新增 3 個信箱。', err_gmail_not_connected: '請先連結 Gmail。', err_invalid_label: 'Gmail 不允許這個標籤名稱。', err_invalid_name: '請輸入較短的名稱。', err_key_mismatch: '密碼未送出：安全金鑰與本網站不符，請通知我們。', err_unknown: '發生錯誤，請再試一次。', err_invalid_server: '伺服器名稱無效。',
  mb_login: '伺服器拒絕了這組使用者名稱或密碼。', mb_server_not_found: '找不到這個郵件伺服器，請檢查名稱。', mb_server_not_allowed: '無法使用這個伺服器地址。', mb_bad_certificate: '這個伺服器的安全憑證無效，因此沒有送出密碼。', mb_gmail_label_refused: 'Gmail 拒絕了這個標籤，請換個名稱。', mb_gmail_account_mismatch: '目前連結的 Gmail 帳戶與新增信箱時不同。為了保護您的信件，已暫停傳送，請通知我們。', mb_other: '連線失敗。我們會持續重試，信件不會遺失。',
};

export type Lang = 'en' | 'zh-TW';
export function firstLang(): Lang {
  const saved = localStorage.getItem('lang');
  if (saved === 'en' || saved === 'zh-TW') return saved;
  return navigator.languages.some((l) => l.toLowerCase().startsWith('zh')) ? 'zh-TW' : 'en';
}
export function translator(lang: Lang) {
  const words = lang === 'en' ? en : zh;
  return (key: Key, vars: Record<string, string | number> = {}) => words[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
export type T = ReturnType<typeof translator>;
export const isKey = (k: string): k is Key => Object.hasOwn(en, k);
export const Words = createContext<{ t: T; lang: Lang; setLang: (l: Lang) => void }>(null!);
export const useWords = () => useContext(Words);

export function ago(iso: string, lang: Lang, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  const f = new Intl.RelativeTimeFormat(lang, { numeric: 'always', style: 'long' });
  return s < 60 ? f.format(-s, 'second') : s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : s < 86400 ? f.format(-Math.floor(s / 3600), 'hour') : f.format(-Math.floor(s / 86400), 'day');
}
