/** The search also covers the spam folder */
const gmailSearchUrl = 'https://mail.google.com/mail/u/0/#search/from%3A(news%40r34.app)+in%3Aanywhere+newer_than%3A1d'

/** `.com`, `.de`, `.co.uk`, `.com.br` */
const anyCountry = String.raw`\.(com|[a-z]{2}|com?\.[a-z]{2})$`

const mailboxes: { name: string; domain: RegExp; url: string }[] = [
  { name: 'Gmail', domain: /^(gmail|googlemail)\.com$/, url: gmailSearchUrl },
  {
    name: 'Outlook',
    domain: new RegExp('^(outlook|hotmail|live)' + anyCountry),
    url: 'https://outlook.live.com/mail/'
  },
  // Yahoo Japan is a separate mail service
  { name: 'Yahoo', domain: /^yahoo\.(co\.)?jp$/, url: 'https://mail.yahoo.co.jp/' },
  { name: 'Yahoo', domain: new RegExp('^(yahoo|ymail|rocketmail)' + anyCountry), url: 'https://mail.yahoo.com/' },
  { name: 'iCloud', domain: /^(icloud|me|mac)\.com$/, url: 'https://www.icloud.com/mail' },
  { name: 'Proton', domain: /^(proton\.me|protonmail\.(com|ch)|pm\.me)$/, url: 'https://mail.proton.me/' },
  { name: 'QQ', domain: /^(qq|foxmail)\.com$/, url: 'https://mail.qq.com/' },
  { name: 'Mail.ru', domain: /^(mail|inbox|list|bk|internet)\.ru$/, url: 'https://e.mail.ru/' },
  {
    name: 'Yandex',
    domain: new RegExp('^(yandex' + anyCountry + String.raw`|ya\.ru$)`),
    url: 'https://mail.yandex.com/'
  }
]

export function getMailbox(email: string) {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase()

  return mailboxes.find((mailbox) => mailbox.domain.test(domain))
}
