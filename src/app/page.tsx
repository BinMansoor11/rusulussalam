import Link from "next/link";
import { getSignedInProfile, isSignedIn, volunteerApplicationStatus } from "@/lib/auth";
import { conversationLanguages } from "@/lib/conversation-language";
import { Card, Icon } from "./ui/primitives";
import { getSiteLanguage } from "./ui/locale";

const content = {
  en: {
    title: "Purpose of Life",
    example: "Example conversation", languages: "Conversations in",
    chat: ["I have a question. Why do Muslims pray five times a day?", "Welcome! The five daily prayers are compulsory for every adult Muslim, and they keep us connected to Allah through the whole day.", "That helps me understand. Thank you."],
    intro: "Explore what Islam teaches about who we are, why we are here, and our relationship with Allah. Whether you’re new to Islam or reconnecting with your faith, you can ask your questions in a private Dawah conversation with a volunteer.",
    start: "Create an account", signIn: "Sign in", dashboard: "Go to your dashboard", how: "How it works",
    steps: [
      ["Create an account", "Sign up with your email and receive a public ID for conversations."],
      ["Request a conversation", "An administrator will match you with an available volunteer who speaks the language you chose at signup."],
      ["Ask at your own pace", "Talk privately about Islam, belief, or worship. You can end the conversation or submit a safeguarding report."],
    ],
    privacy: "Your privacy in conversations",
    privacyText: "The person you talk with sees your public ID. Your email is used to sign in. Share only the details you’re comfortable sharing.",
    limits: "When you need urgent help",
    limitsText: "Purpose of Life offers volunteer-led conversations about Islam. For emergency help, contact local emergency services. For professional therapy, contact a qualified provider. Immediate assistance is not guaranteed.",
  },
  ur: {
    title: "مقصدِ زندگی",
    example: "گفتگو کی مثال", languages: "گفتگو کی زبانیں",
    chat: ["میرا ایک سوال ہے۔ مسلمان دن میں پانچ بار نماز کیوں پڑھتے ہیں؟", "خوش آمدید! پانچ وقت کی نماز ہر بالغ مسلمان پر فرض ہے، اور یہ ہمیں سارا دن اللہ سے جوڑے رکھتی ہے۔", "اب بات سمجھ آئی۔ شکریہ۔"],
    intro: "جانیے کہ اسلام ہماری شناخت، زندگی کے مقصد اور اللہ سے ہمارے تعلق کے بارے میں کیا سکھاتا ہے۔ چاہے آپ پہلی بار اسلام کے بارے میں جان رہے ہوں یا اپنے ایمان سے دوبارہ جڑنا چاہتے ہوں، کسی رضاکار سے نجی دعوتی گفتگو میں اپنے سوالات پوچھ سکتے ہیں۔",
    start: "اکاؤنٹ بنائیں", signIn: "سائن اِن", dashboard: "اپنے ڈیش بورڈ پر جائیں", how: "طریقہ کار",
    steps: [
      ["اکاؤنٹ بنائیں", "اپنی ای میل سے رجسٹر ہوں اور گفتگو کے لیے عوامی شناخت حاصل کریں۔"],
      ["گفتگو کی درخواست کریں", "منتظم آپ کو اس زبان کے دستیاب رضاکار سے ملائے گا جو آپ نے رجسٹریشن کے وقت منتخب کی تھی۔"],
      ["اپنی سہولت سے سوال پوچھیں", "اسلام، ایمان یا عبادت کے بارے میں نجی گفتگو کریں۔ آپ گفتگو ختم کر سکتے ہیں یا حفاظتی رپورٹ بھیج سکتے ہیں۔"],
    ],
    privacy: "گفتگو میں آپ کی رازداری",
    privacyText: "گفتگو میں دوسرے شخص کو آپ کی عوامی شناخت دکھائی دیتی ہے۔ آپ کی ای میل سائن اِن کے لیے استعمال ہوتی ہے۔ صرف وہ معلومات شیئر کریں جو آپ دینا چاہیں۔",
    limits: "جب فوری مدد درکار ہو",
    limitsText: "مقصدِ زندگی پر رضاکار اسلام کے بارے میں گفتگو کرتے ہیں۔ ہنگامی مدد کے لیے مقامی ہنگامی خدمات سے رابطہ کریں۔ پیشہ ورانہ علاج کے لیے کسی اہل معالج سے رجوع کریں۔ فوری مدد کی ضمانت نہیں ہے۔",
  },
};

export default async function Home() {
  const [language, signedIn, profile] = await Promise.all([getSiteLanguage(), isSignedIn(), getSignedInProfile()]);
  const copy = content[language];
  const status = volunteerApplicationStatus(profile);
  const applicationMessage = status === "pending"
    ? (language === "ur" ? "آپ کی درخواست زیرِ غور ہے۔" : "Your volunteer application is pending review.")
    : (language === "ur" ? "آپ کی درخواست منظور نہیں ہوئی۔" : "Your volunteer application was not approved.");
  const actions = <div className="flex flex-wrap items-center gap-3">
    <Link href={signedIn ? "/dashboard" : "/register"} className="button min-h-12 gap-3">
      {signedIn ? copy.dashboard : copy.start}<span aria-hidden="true" className="rtl:rotate-180">→</span>
    </Link>
    {!signedIn && <Link href="/login" className="button-secondary min-h-12">{copy.signIn}</Link>}
  </div>;
  const stepIcons = ["user", "chat", "clock"] as const;
  return (
    <main>
      <div className="screen border-b border-line bg-tint">
      <section className="flex flex-1 items-center">
        <div className="site-shell grid items-center gap-8 py-10 lg:grid-cols-2 lg:gap-14">
          <div>
            <h1 className="display-heading hero-title text-[clamp(2.2rem,4.5vw,3.4rem)] leading-[1.05] text-foreground">{copy.title}</h1>
            <div className="mt-5 h-1 w-14 rounded-full bg-brand-light" aria-hidden="true" />
            <p className="mt-5 max-w-[36rem] text-base leading-relaxed text-muted sm:text-lg">{copy.intro}</p>
            <div className="mt-6">
              {status ? <p role="status" className="font-semibold text-foreground">{applicationMessage}</p> : actions}
            </div>
          </div>
          <div className="texture rounded-card bg-[url(/textures/tasbeeh.svg)] p-4 sm:p-8">
          <figure data-preview className="overflow-hidden rounded-card border border-line bg-surface shadow-lg">
            <figcaption className="flex items-center gap-3 border-b border-line px-4 py-3">
              <span aria-hidden="true" className="brand-mark !rounded-full" />
              <span className="font-display font-semibold">{copy.example}</span>
            </figcaption>
            <ul dir="ltr" className="space-y-3 bg-background p-4">
              {copy.chat.map((message, index) => (
                <li key={message} className={index === 1 ? "flex justify-start" : "flex justify-end"}>
                  <p className={`max-w-[85%] rounded-shell px-4 py-2.5 ${index === 1 ? "rounded-es-sm border border-line bg-surface" : "rounded-ee-sm bg-brand text-white"}`} dir="auto">{message}</p>
                </li>
              ))}
            </ul>
          </figure>
          </div>
        </div>
      </section>
      <div className="border-t border-line bg-surface">
        <div className="site-shell flex flex-wrap items-center justify-center gap-x-3 gap-y-2 py-4">
          <p className="me-2 text-sm font-semibold text-muted">{copy.languages}</p>
          <ul className="flex flex-wrap justify-center gap-2">
            {Object.entries(conversationLanguages).map(([code, label]) =>
              <li key={code} lang={code} className="flex items-center rounded-full border border-line bg-background px-4 py-1">{label}</li>)}
          </ul>
        </div>
      </div>
      </div>
        <section id="how-it-works" className="screen texture scroll-mt-14 justify-center bg-[url(/textures/quran.svg)]" aria-labelledby="how-heading">
          <div className="site-shell py-10">
          <h2 id="how-heading" className="display-heading text-center text-2xl text-white sm:text-3xl">{copy.how}</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {copy.steps.map(([title, text], index) => (
              <li key={title} className="panel relative text-center">
                <span className="mx-auto mb-4 grid size-14 place-items-center rounded-full bg-brand text-white"><Icon name={stepIcons[index]} className="size-7" /></span>
                {index < 2 && <span aria-hidden="true" className="absolute -end-4 top-12 z-10 hidden h-0.5 w-4 bg-white/70 md:block" />}
                <h3 className="text-lg font-semibold text-foreground">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted sm:text-base">{text}</p>
              </li>
            ))}
          </ol>
          </div>
        </section>
      {/* Screen 3: privacy, urgent help, closing banner and footer. */}
      <div id="privacy" className="screen scroll-mt-14 border-t border-line bg-surface">
        <div className="site-shell grid flex-1 content-center gap-4 py-10 md:grid-cols-2">
          <Card>
            <span className="mb-3 grid size-11 place-items-center rounded-card bg-tint text-brand"><Icon name="lock" /></span>
            <h2 className="display-heading text-lg text-foreground sm:text-2xl">{copy.privacy}</h2>
            <p className="mt-3 leading-relaxed text-muted">{copy.privacyText}</p>
          </Card>
          <Card>
            <span className="mb-3 grid size-11 place-items-center rounded-card bg-[#f8efd9] text-[#70531c]"><Icon name="alert" /></span>
            <h2 className="display-heading text-lg text-foreground sm:text-2xl">{copy.limits}</h2>
            <p className="mt-3 leading-relaxed text-muted">{copy.limitsText}</p>
          </Card>
        </div>
      {!status && <section className="texture bg-[url(/textures/kaaba.svg)] text-white">
        <div className="site-shell flex flex-col items-center gap-4 py-10 text-center">
          <h2 className="display-heading text-2xl sm:text-3xl">{copy.steps[2][0]}</h2>
          <Link href={signedIn ? "/dashboard" : "/register"} className="button-secondary min-h-12 gap-3 px-6">
            {signedIn ? copy.dashboard : copy.start}<span aria-hidden="true" className="rtl:rotate-180">→</span>
          </Link>
        </div>
      </section>}
      {!status && <footer className="border-t border-line bg-surface">
        <div className="site-shell flex flex-wrap items-center justify-between gap-3 py-5 text-sm text-muted">
          <p className="flex items-center gap-2 font-semibold text-foreground"><span aria-hidden="true" className="brand-mark !w-7" />{copy.title}</p>
          <p className="flex gap-5">
            <Link href="/#how-it-works" className="hover:text-brand">{copy.how}</Link>
            <Link href="/#privacy" className="hover:text-brand">{copy.privacy}</Link>
          </p>
        </div>
      </footer>}
      </div>
    </main>
  );
}
