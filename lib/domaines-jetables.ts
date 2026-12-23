// Domaines de messagerie temporaire (adresses jetables) refusés pour les recherches gratuites : 376 domaines.
// Sous-ensemble des familles les plus connues de la liste publique « disposable-email-domains » (CC0),
// https://github.com/disposable-email-domains/disposable-email-domains. Un domaine listé couvre aussi ses sous-domaines.
//
// NE JAMAIS y ajouter un service de redirection légitime (DuckDuckGo, SimpleLogin, Apple « Masquer mon adresse », Proton,
// Firefox Relay, addy.io…) : ces adresses sont durables et impossibles à rapprocher. Un test le vérifie.
export const DOMAINES_JETABLES: ReadonlySet<string> = new Set([
  '10mail.org', '10minmail.de', '10minmail.org', '10minute.email', '10minutemail.be', '10minutemail.cf', '10minutemail.co.uk',
  '10minutemail.co.za', '10minutemail.com', '10minutemail.de', '10minutemail.ga', '10minutemail.gq', '10minutemail.ml',
  '10minutemail.net', '10minutemail.nl', '10minutemail.pro', '10minutemail.us', '10minutemailbox.com', '10minutemails.in',
  '10minutenemail.de', '10minutenmail.xyz', '10minutesmail.com', '10minutesmail.fr', '12minutemail.com', '12minutemail.net',
  '1secmail.com', '1secmail.net', '1secmail.org', '20minutemail.com', '20minutemail.it', '20minutesmail.com', '30minutemail.com',
  '5minutemail.net', '60minutemail.com', 'anonbox.net', 'any.pink', 'armyspy.com', 'bccto.me', 'best-temp-mail.com',
  'besttempmail.com', 'bspamfree.org', 'burnermail.bond', 'burnermail.cyou', 'chacuo.net', 'chitthi.in', 'cloudtempmail.net',
  'courriel.fr.nf', 'cuvox.de', 'dayrep.com', 'dcctb.com', 'deadaddress.com', 'despam.it', 'devnullmail.com', 'discard.email',
  'discardmail.com', 'discardmail.de', 'disposable-e.ml', 'disposable-email.ml', 'disposable.cf', 'disposable.ga',
  'disposable.ml', 'disposable.site', 'disposableaddress.com', 'disposableemailaddresses.com', 'disposableinbox.com',
  'disposablemails.com', 'dispostable.com', 'dodgeit.com', 'dodgit.com', 'dropmail.me', 'easy-trash-mail.com',
  'easytrashmail.com', 'einrot.com', 'email-jetable.fr', 'emaildrop.io', 'emailias.com', 'emailondeck.com', 'emailsensei.com',
  'emailtemporanea.net', 'emailthe.net', 'emailwarden.com', 'emlhub.com', 'emlpro.com', 'emltmp.com', 'enitempmail.xyz',
  'esiix.com', 'etempmail.net', 'fake-mail.cf', 'fake-mail.ga', 'fake-mail.ml', 'fakeinbox.cf', 'fakeinbox.com', 'fakeinbox.ga',
  'fakeinbox.info', 'fakeinbox.ml', 'fakeinbox.tk', 'fakemail.fr', 'fakemail.io', 'fakemail.net', 'fakemailgenerator.com',
  'fakemailz.com', 'fexbox.org', 'fexpost.com', 'fextemp.com', 'filzmail.com', 'fleckens.hu', 'free-temp-mail.eu.org',
  'freeml.net', 'getairmail.cf', 'getairmail.com', 'getairmail.ga', 'getairmail.gq', 'getairmail.ml', 'getairmail.tk',
  'getnada.cc', 'getnada.com', 'getonemail.com', 'github-com-disposable-email-domains.loseyourip.com', 'grr.la',
  'guerillamail.biz', 'guerillamail.com', 'guerillamail.de', 'guerillamail.info', 'guerillamail.net', 'guerillamail.org',
  'guerillamailblock.com', 'guerrillamail.biz', 'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.info',
  'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'gustr.com', 'haltospam.com', 'harakirimail.com',
  'hidemail.de', 'inboxbear.com', 'inboxkitten.com', 'incognitomail.com', 'incognitomail.org', 'inpwa.com', 'jetable.com',
  'jetable.fr.nf', 'jetable.net', 'jetable.org', 'jetable.pp.ua', 'jourrapide.com', 'kzccv.com', 'laafd.com', 'laste.ml',
  'mail-temporaire.com', 'mail-temporaire.fr', 'mail.tm', 'mailbox.in.ua', 'mailcatch.com', 'maildrop.cc', 'maildrop.cf',
  'maildrop.ga', 'maildrop.gq', 'maildrop.ml', 'mailexpire.com', 'mailforspam.com', 'mailinator.co.uk', 'mailinator.com',
  'mailinator.gq', 'mailinator.info', 'mailinator.net', 'mailinator.org', 'mailinator.us', 'mailinator0.com', 'mailinator1.com',
  'mailinator2.com', 'mailinator2.net', 'mailinator3.com', 'mailinator4.com', 'mailinator5.com', 'mailinator6.com',
  'mailinator7.com', 'mailinator8.com', 'mailinator9.com', 'mailmoat.com', 'mailnesia.com', 'mailnull.com', 'mailpoof.com',
  'mailsac.com', 'mailto.plus', 'meltmail.com', 'merepost.com', 'minimail.gq', 'mintemail.com', 'minuteinbox.com', 'moakt.cc',
  'moakt.co', 'moakt.com', 'moakt.ws', 'mohmal.com', 'mohmal.im', 'mohmal.in', 'mohmal.tech', 'moncourrier.fr.nf',
  'monemail.fr.nf', 'monmail.fr.nf', 'my10minutemail.com', 'mytempemail.com', 'mytempmail.com', 'mytrashmail.com', 'nada.email',
  'no-spam.ws', 'nospamfor.us', 'notmailinator.com', 'nowmymail.com', 'objectmail.com', 'onewaymail.com', 'pokemail.net',
  'pookmail.com', 'protempmail.com', 'qiott.com', 'quickinbox.com', 'rcpt.at', 'recode.me', 'rhyta.com', 'safetymail.info',
  'sendspamhere.com', 'sharklasers.com', 'sofort-mail.de', 'sogetthis.com', 'spam4.me', 'spamavert.com', 'spambog.com',
  'spambog.de', 'spambog.ru', 'spambox.info', 'spambox.me', 'spambox.org', 'spambox.us', 'spamday.com', 'spamex.com',
  'spamfree.eu', 'spamfree24.com', 'spamfree24.de', 'spamfree24.eu', 'spamfree24.info', 'spamfree24.net', 'spamfree24.org',
  'spamspot.com', 'spymail.one', 'superrito.com', 'superstachel.de', 'swift10minutemail.com', 'teleworm.us',
  'temp-mail-free.dedyn.io', 'temp-mail-free.dynv6.net', 'temp-mail.best', 'temp-mail.cfd', 'temp-mail.com', 'temp-mail.de',
  'temp-mail.edu.rs', 'temp-mail.freeddns.org', 'temp-mail.gg', 'temp-mail.lol', 'temp-mail.now', 'temp-mail.org',
  'temp-mail.pp.ua', 'temp-mail.ru', 'temp-mailer.dynv6.net', 'temp-mails.com', 'tempemail.biz', 'tempemail.co',
  'tempemail.co.za', 'tempemail.com', 'tempemail.de', 'tempemail.net', 'tempemail.nyc.mn', 'tempemailgen.com', 'tempemaill.com',
  'tempemailo.org', 'tempinbox.co.uk', 'tempinbox.com', 'tempmail.at', 'tempmail.au', 'tempmail.best', 'tempmail.cc',
  'tempmail.cloud', 'tempmail.cn', 'tempmail.co', 'tempmail.de', 'tempmail.email', 'tempmail.eu', 'tempmail.id.vn',
  'tempmail.ing', 'tempmail.io.vn', 'tempmail.it', 'tempmail.ninja', 'tempmail.plus', 'tempmail.pp.ua', 'tempmail.us',
  'tempmail.vip', 'tempmail.world', 'tempmail.ws', 'tempmail101.com', 'tempmail2.com', 'tempmail5.com', 'tempmaildemo.com',
  'tempmailer.com', 'tempmailer.de', 'tempmailer.net', 'tempmailfree.net', 'tempmailnow.io', 'tempmailo.com', 'tempmailr.com',
  'tempmails.net', 'tempmailto.com', 'tempmailyo.org', 'tempr.email', 'thisisnotmyrealemail.com', 'throwam.com',
  'throwaway.dynv6.net', 'throwaway.io', 'throwawayemailaddress.com', 'throwawaymail.com', 'throwawaymail.pp.ua', 'tmail.ws',
  'tmailinator.com', 'tmpmail.net', 'tmpmail.org', 'tmpmailtor.com', 'tradermail.info', 'trash-mail.at', 'trash-mail.cf',
  'trash-mail.com', 'trash-mail.de', 'trash-mail.ga', 'trash-mail.gq', 'trash-mail.ml', 'trash-mail.tk',
  'trash-mail.webredirect.org', 'trashmail.at', 'trashmail.com', 'trashmail.de', 'trashmail.fr', 'trashmail.gq', 'trashmail.hu',
  'trashmail.io', 'trashmail.me', 'trashmail.net', 'trashmail.org', 'trashmail.se', 'trashmail.ws', 'trashmailer.com',
  'trashmailgenerator.de', 'trashmails.com', 'trashymail.com', 'trashymail.net', 'txcct.com', 'veryrealemail.com', 'vjuum.com',
  'wegwerfadresse.de', 'wegwerfmail.de', 'wegwerfmail.net', 'wegwerfmail.org', 'wwjmp.com', 'xojxe.com', 'yoggm.com',
  'yomail.info', 'yopmail.com', 'yopmail.fr', 'yopmail.gq', 'yopmail.kro.kr', 'yopmail.loseyourip.com', 'yopmail.net',
  'yopmail.ooguy.com', 'yopmail.pp.ua', 'yopmail.theworkpc.com', 'yopmail.webredirect.org', 'zippymail.info',
]);

/** Vrai si l'adresse est sur un domaine jetable (ou un de ses sous-domaines). Adresse illisible : faux. */
export function estDomaineJetable(email: string | null | undefined): boolean {
  const at = typeof email === 'string' ? email.lastIndexOf('@') : -1;
  if (at < 0) return false;
  const labels = (email as string).slice(at + 1).trim().toLowerCase().replace(/\.+$/, '').split('.');
  for (let i = 0; i < labels.length - 1; i++) if (DOMAINES_JETABLES.has(labels.slice(i).join('.'))) return true;
  return false;
}
