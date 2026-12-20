import type { OutgoingEmail } from './mailer';

const APP_NAMES: Readonly<Record<string, string>> = {
  work: 'Munaxa Work',
  docs: 'Munaxa Docs',
  school: 'Munaxa School',
};

const HOW_TO_EXPORT: Readonly<Record<string, { en: string; ar: string }>> = {
  work: {
    en: 'Sign in as an administrator and export each area you need (people, attendance, leave, payroll and so on) from its page.',
    ar: 'سجّل الدخول كمسؤول وصدّر كل قسم تحتاجه (الموظفون، الحضور، الإجازات، الرواتب وغيرها) من صفحته.',
  },
  docs: {
    en: 'Sign in as an administrator and use the bulk download for your documents and their audit reports.',
    ar: 'سجّل الدخول كمسؤول واستخدم التنزيل الجماعي للمستندات وتقارير التدقيق الخاصة بها.',
  },
  school: {
    en: 'Sign in as an administrator; the school stays readable, so you can export the records you need.',
    ar: 'سجّل الدخول كمسؤول؛ تبقى بيانات المدرسة متاحة للقراءة لتصدير السجلات التي تحتاجها.',
  },
};

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** `20 March 2027` and `20/03/2027`, in Amman time, where Munaxa's customers are. */
function dates(at: Date): { en: string; ar: string } {
  const en = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Amman',
  }).format(at);
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Amman',
  }).format(at);
  return { en, ar: parts };
}

/**
 * The reminder sent 30 and 7 days before a cancelled customer's data is deleted, in English and
 * Arabic. "Munaxa" and the app names are never translated (owner rule, 1 Dec 2026).
 */
export function reminderEmail(input: {
  readonly to: string;
  readonly customerName: string;
  readonly product: string;
  readonly dueAt: Date;
  readonly daysLeft: 30 | 7;
}): OutgoingEmail {
  const app = APP_NAMES[input.product] ?? 'Munaxa';
  const how = HOW_TO_EXPORT[input.product] ?? HOW_TO_EXPORT['work']!;
  const date = dates(input.dueAt);
  const subject = `${app}: your data will be deleted on ${date.en}`;
  const en = [
    `Hello ${input.customerName},`,
    `Your ${app} subscription was cancelled. As our terms of use say, you can still sign in to export your records until ${date.en}. After that date we delete your organization's data from ${app}, and it cannot be recovered.`,
    how.en,
    `Payroll, tax, social security, attendance and school records may have to be kept for several years by law. Please export what you need before ${date.en}.`,
    `If you subscribe again before that date, everything is kept as it is. If you have a question, reply to this email or write to info@munaxa.com.`,
    `Terms of use: https://www.munaxa.com/terms`,
  ];
  const ar = [
    `مرحبًا ${input.customerName}،`,
    `تم إلغاء اشتراككم في ${app}. وفق شروط الاستخدام، يمكنكم تسجيل الدخول لتصدير سجلاتكم حتى ${date.ar}. بعد هذا التاريخ نحذف بيانات مؤسستكم من ${app} ولا يمكن استرجاعها.`,
    how.ar,
    `قد يُلزمكم القانون بالاحتفاظ بسجلات الرواتب والضرائب والضمان الاجتماعي والحضور والمدرسة عدة سنوات. يرجى تصدير ما تحتاجونه قبل ${date.ar}.`,
    `إذا اشتركتم مجددًا قبل هذا التاريخ تبقى بياناتكم كما هي. للاستفسار ردّوا على هذا البريد أو راسلوا info@munaxa.com.`,
  ];
  const text = [...en, '', '---', '', ...ar].join('\n\n');
  const html = [
    '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2937">',
    ...en.map((p) => `<p>${escape(p)}</p>`),
    '<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">',
    '<div dir="rtl" lang="ar" style="text-align:right">',
    ...ar.map((p) => `<p>${escape(p)}</p>`),
    '</div></div>',
  ].join('');
  return { to: input.to, subject, text, html };
}

/**
 * Sent at once when the customer asked in writing for its data to be deleted early: the date, and
 * how to stop it if the request was not theirs (review M-4).
 */
export function earlyDeletionEmail(input: {
  readonly to: string;
  readonly customerName: string;
  readonly product: string;
  readonly dueAt: Date;
}): OutgoingEmail {
  const app = APP_NAMES[input.product] ?? 'Munaxa';
  const date = dates(input.dueAt);
  const subject = `${app}: your data will be deleted on ${date.en}, as you asked`;
  const en = [
    `Hello ${input.customerName},`,
    `As your organization asked, we will delete its data from ${app} on ${date.en}. After that it cannot be recovered.`,
    `If you did not ask for this, or want to export anything first, reply to this email or write to info@munaxa.com before ${date.en} and we will stop it.`,
    `Terms of use: https://www.munaxa.com/terms`,
  ];
  const ar = [
    `مرحبًا ${input.customerName}،`,
    `بناءً على طلب مؤسستكم، سنحذف بياناتها من ${app} بتاريخ ${date.ar}. بعد ذلك لا يمكن استرجاعها.`,
    `إذا لم تطلبوا ذلك، أو أردتم تصدير شيء أولًا، ردّوا على هذا البريد أو راسلوا info@munaxa.com قبل ${date.ar} وسنوقف الحذف.`,
  ];
  const text = [...en, '', '---', '', ...ar].join('\n\n');
  const html = [
    '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2937">',
    ...en.map((p) => `<p>${escape(p)}</p>`),
    '<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">',
    '<div dir="rtl" lang="ar" style="text-align:right">',
    ...ar.map((p) => `<p>${escape(p)}</p>`),
    '</div></div>',
  ].join('');
  return { to: input.to, subject, text, html };
}
