import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Send, Plus, X, Trash2, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSettings, type Source } from "@/lib/settings";
import { sendTelegramTest } from "@/lib/ai.functions";
import { sendTelegramChannelTest } from "@/lib/telegram-channel.functions";
import { getDigestConfig, saveDigestConfig, runDueDigestNow } from "@/lib/digest.functions";
import { readOwnerPublisherBinding } from "@/lib/publisher-evidence.functions";
import { matchesKeywords } from "@/lib/opportunities";
import { useLiveSources } from "@/lib/use-live-sources";
import { PwaInstall } from "@/components/PwaInstall";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "التنبيهات والإعدادات | رادار فرص المحاسبة" },
      { name: "description", content: "اربط بوت تليجرام واختر الكلمات المفتاحية ومصادر RSS للتنبيهات." },
      { property: "og:title", content: "إعدادات تنبيهات رادار المحاسبة" },
      { property: "og:description", content: "تنبيهات تليجرام وكلمات مفتاحية ومصادر RSS/Webhook." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

function Card({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4 sm:p-5">
      <h2 className="font-display text-lg font-bold">{title}</h2>
      {desc && <p className="mt-1 text-sm text-muted-foreground">{desc}</p>}
      <div className="mt-5 space-y-4">{children}</div>
    </section>
  );
}

function SettingsPage() {
  const [s, update] = useSettings();
  const send = useServerFn(sendTelegramTest);
  const sendChannel = useServerFn(sendTelegramChannelTest);
  const live = useLiveSources(s.sources);
  const loadDigest = useServerFn(getDigestConfig);
  const saveDigest = useServerFn(saveDigestConfig);
  const recoverDigest = useServerFn(runDueDigestNow);
  const inspectBinding = useServerFn(readOwnerPublisherBinding);
  const [bindingBusy, setBindingBusy] = useState(false);
  const [bindingEvidence, setBindingEvidence] = useState("");
  async function inspectPublisherBinding() {
    setBindingBusy(true);
    setBindingEvidence("");
    try {
      const result = await inspectBinding({ data: {} });
      setBindingEvidence(JSON.stringify(result, null, 2));
    } catch {
      toast.error("تعذر قراءة أدلة بيئة الناشر");
    } finally {
      setBindingBusy(false);
    }
  }
  const [digestEnabled, setDigestEnabled] = useState(true);
  const [digestFrequency, setDigestFrequency] = useState<1 | 2>(1);
  const [digestBusy, setDigestBusy] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [digestInfo, setDigestInfo] = useState<{
    pendingCount: number;
    sourcesCount: number;
    lastRun: { status: string; slot_key: string; opportunity_count: number; message_count: number; finished_at: string | null; error: string | null } | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    loadDigest({ data: {} }).then((value) => {
      if (!active) return;
      setDigestEnabled(value.enabled);
      setDigestFrequency(value.sendsPerDay);
      setDigestInfo({ pendingCount: value.pendingCount, sourcesCount: value.sourcesCount, lastRun: value.lastRun });
    }).catch(() => {
      if (active) toast.error("تعذر تحميل حالة التقارير التلقائية");
    });
    return () => { active = false; };
  }, [loadDigest]);

  async function saveDailyDigest() {
    setDigestBusy(true);
    try {
      await saveDigest({ data: {
        enabled: digestEnabled, sendsPerDay: digestFrequency,
        sources: s.sources.map(({ name, url, type }) => ({ name, url, type })),
      } });
      const info = await loadDigest({ data: {} });
      setDigestInfo({ pendingCount: info.pendingCount, sourcesCount: info.sourcesCount, lastRun: info.lastRun });
      toast.success("تم حفظ جدول التقارير ومصادر البحث في قاعدة البيانات");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ إعدادات التقارير");
    } finally {
      setDigestBusy(false);
    }
  }

  async function runPendingDigestNow() {
    setRecoveryBusy(true);
    try {
      const result = await recoverDigest({ data: {} });
      const sent = result.statuses.filter((item) => item.status === "sent");
      const skipped = result.statuses.filter((item) =>
        item.status === "already-handled" || item.status === "in-progress");
      const failedSourceNames = [...new Set(result.statuses.flatMap((item) =>
        (item.failed_sources ?? []).map((source) => source.name)))];
      if (sent.length) {
        toast.success("تم إرسال " + sent.length + " تقرير مستحق إلى قناة سند");
      } else if (skipped.length) {
        toast.success("لا توجد تقارير جديدة مستحقة؛ التقارير السابقة مرسلة بالفعل");
      } else {
        toast.info("تم فحص التقارير، ولا توجد فترات مستحقة للإرسال");
      }
      if (failedSourceNames.length > 0) {
        toast.warning("بعض المصادر لم تُفحص بنجاح: " + failedSourceNames.join("، "));
      }
      const partialNames = [...new Set(result.statuses.flatMap((item) =>
        (item.partial_sources ?? []).map((source) => source.name)))];
      if (partialNames.length > 0) {
        toast.warning("تم الحصول على نتائج جزئية من: " + partialNames.join("، "));
      }
      const info = await loadDigest({ data: {} });
      setDigestInfo({
        pendingCount: info.pendingCount,
        sourcesCount: info.sourcesCount,
        lastRun: info.lastRun,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر فحص التقارير المستحقة");
    } finally {
      setRecoveryBusy(false);
    }
  }

  const [kw, setKw] = useState("");
  const [sending, setSending] = useState(false);
  const [channelBusy, setChannelBusy] = useState(false);

  async function testChannel() {
    setChannelBusy(true);
    try {
      await sendChannel({ data: {} });
      toast.success("تم نشر رسالة الاختبار في قناة سند");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "فشل اختبار قناة تليجرام");
    } finally {
      setChannelBusy(false);
    }
  }
  const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const [src, setSrc] = useState<Omit<Source, "id">>({ type: "RSS", name: "", url: "" });

  async function test(digest: boolean) {
    setSending(true);
    try {
      const matched = (live.data?.items ?? []).filter((o) => matchesKeywords(o, s.keywords) && (s.minBudget <= 0 || o.budgetMax === 0 || (o.budgetCurrency === "USD" && o.budgetMax >= s.minBudget))).slice(0, 5);
      const text = digest
        ? `<b>📡 رادار فرص المحاسبة</b>\n${matched.length} فرص تطابق كلماتك:\n\n` +
          matched.map((o) => `• <b>${escapeHtml(o.title)}</b>\n  ${escapeHtml(o.platform)} | ${o.budgetMax > 0 && o.budgetCurrency ? `${o.budgetMin}-${o.budgetMax} ${o.budgetCurrency}` : "غير محددة"} | ${escapeHtml(o.urgency)}\n  ${escapeHtml(o.url)}`).join("\n\n")
        : "✅ تم ربط رادار فرص المحاسبة بنجاح!";
      await send({ data: { text } });
      toast.success("تم إرسال الرسالة إلى حسابك الخاص، وليس القناة");
    } catch (e: any) {
      toast.error(e?.message ?? "فشل الإرسال");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">الإعدادات</h1>
        <p className="text-sm text-muted-foreground">تحكم في تقارير القناة وتثبيت سند على هاتفك. الخيارات الإضافية تجدها بالأسفل.</p>
      </div>
      <PwaInstall />
            <Card title="التقرير التلقائي للقناة العامة" desc="التوقيت المستهدف 8 صباحاً و8 مساءً بتوقيت الرياض، مع إعادة المحاولة عند تأخر الجدولة. يمكنك أيضاً فحص التقارير المستحقة من هنا.">
        <div className="flex items-center justify-between">
          <Label>تفعيل التقرير التلقائي</Label>
          <Switch checked={digestEnabled} onCheckedChange={setDigestEnabled} />
        </div>
        <div className="space-y-2">
          <Label>عدد التقارير اليومية — توقيت الرياض</Label>
          <Select value={String(digestFrequency)} onValueChange={(value) => setDigestFrequency(value === "2" ? 2 : 1)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="1">مرة يومياً — حوالي 8:07 صباحاً</SelectItem>
              <SelectItem value="2">مرتان يومياً — 8:07 صباحاً و8:07 مساءً</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button disabled={digestBusy} onClick={() => void saveDailyDigest()}>
          {digestBusy && <Loader2 className="size-4 animate-spin" />}
          حفظ جدول الإرسال ومزامنة مصادر البحث
        </Button>
        <div className="rounded-xl border bg-muted/30 p-3">
          <div className="mb-2 text-sm font-medium">تعويض التقارير المتأخرة</div>
          <p className="mb-3 text-xs text-muted-foreground">
            افحص المصادر وأرسل أي تقرير مستحق لم يُرسل بعد. لا يعيد نشر الفرص أو التقارير التي تم إرسالها.
          </p>
          <Button variant="outline" disabled={recoveryBusy || digestBusy} onClick={() => void runPendingDigestNow()}>
            {recoveryBusy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            فحص وإرسال التقارير المستحقة الآن
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          تُنشر جميع الفرص الجديدة المكتشفة منذ آخر تقرير في القناة العامة، وليس أول خمس فرص فقط.
          وإذا تجاوزت القائمة الحد المسموح به لرسالة تليجرام تُرسل على عدة أجزاء ضمن التقرير نفسه.
          المجدول الحالي على GitHub يحاول التشغيل مرات متعددة لكنه لا يضمن موعداً ثابتاً. لا يعيد إرسال التقارير المكتملة، ويمكنك استخدام زر التعويض إذا تأخر التقرير.
        </p>
        {digestInfo && (
          <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
            <div>فرص مكتشفة تنتظر التقرير: <b>{digestInfo.pendingCount}</b></div>
            <div>مصادر إضافية تمت مزامنتها: <b>{digestInfo.sourcesCount}</b></div>
            <div>آخر تقرير: {digestInfo.lastRun
              ? `${digestInfo.lastRun.status === "sent" ? "تم الإرسال" : digestInfo.lastRun.status === "failed" ? "فشل الإرسال" : "جارٍ الإرسال"} | ${digestInfo.lastRun.opportunity_count} فرصة | ${digestInfo.lastRun.message_count} رسالة`
              : "لم يُرسل أي تقرير مجدول بعد"}
            </div>
          </div>
        )}
      </Card>

      <Card title="تشخيص بيئة الناشر — قراءة فقط" desc="هذا الفحص لا يجمع الفرص ولا يطالب بموعد ولا يرسل رسائل ولا يفعّل القطع.">
        <Button variant="outline" disabled={bindingBusy} onClick={() => void inspectPublisherBinding()}>
          {bindingBusy && <Loader2 className="size-4 animate-spin" />}
          قراءة أدلة بيئة الناشر والدفتر والقناة دون إرسال
        </Button>
        {bindingEvidence && <pre dir="ltr" className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg border p-3 text-xs">{bindingEvidence}</pre>}
      </Card>

      <Card title="قناة سند العامة — الوجهة الأساسية" desc="كل من ينضم إلى القناة سيشاهد تقارير الفرص، دون الحاجة إلى تسجيل حساب في الموقع أو استقبال رسالة خاصة من البوت.">
        <p className="text-sm text-muted-foreground">
          تأكد أن @Ahmedelmadni_bot مشرف في قناة Radar_4_Jobs بصلاحية نشر الرسائل.
          وتأكد من حفظ مُعرّف القناة في أسرار Lovable Cloud باسم <code>TELEGRAM_CHANNEL_ID</code>؛
          يمكنك استخدام <code>@channel_username</code> لقناة عامة أو رقم قناة يبدأ بـ <code>-100</code>.
        </p>
        <div className="rounded-lg border bg-muted/40 p-3 text-sm">الوجهة العامة: <a href="https://t.me/Radar_4_Jobs" target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline underline-offset-2" dir="ltr">@Radar_4_Jobs</a> — هذا هو مكان نشر التقارير المجمعة، وليس محادثتك الخاصة.</div>
        <Button disabled={channelBusy} onClick={() => void testChannel()}>
          {channelBusy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          نشر رسالة اختبار إلى قناة @Radar_4_Jobs
        </Button>
        <p className="text-xs text-muted-foreground">
          رسائل الاختبار الخاصة ما زالت تذهب إلى حساب المالك عبر TELEGRAM_CHAT_ID.
          أما التقارير المجدولة فتُنشر للقناة عبر TELEGRAM_CHANNEL_ID فقط، ولن تُرسل تلقائياً إلى المحادثات الخاصة.
        </p>
      </Card>

      <Card title="الكلمات المفتاحية" desc="سيتم التنبيه بالفرص التي تحتوي على أي من هذه الكلمات.">
        <div className="flex flex-wrap gap-2">
          {s.keywords.map((k) => (
            <Badge key={k} variant="secondary" className="gap-1 px-3 py-1 text-sm font-normal">
              {k}<button onClick={() => update({ keywords: s.keywords.filter((x) => x !== k) })} aria-label="حذف"><X className="size-3" /></button>
            </Badge>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = kw.trim(); if (v && !s.keywords.includes(v)) update({ keywords: [...s.keywords, v] }); setKw(""); }}>
          <Input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="أضف كلمة: ساب، رواتب..." />
          <Button type="submit" variant="outline"><Plus className="size-4" />إضافة</Button>
        </form>
      </Card>

      <details className="group rounded-2xl border bg-card p-4 sm:p-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold">
          <span>مصادر البحث الإضافية</span><span className="text-muted-foreground group-open:rotate-180">⌄</span>
        </summary>
        <div className="pt-4">      <Card title="مصادر RSS و Webhook" desc="أضف مصادر RSS أو JSON مخصصة. احفظ إعدادات التقرير لمزامنتها مع البحث الخلفي.">
        {s.sources.map((x) => (
          <div key={x.id} className="flex items-center gap-3 rounded-lg border p-3">
            <Badge variant="outline">{x.type}</Badge>
            <div className="min-w-0 flex-1"><div className="font-medium">{x.name}</div><div className="truncate text-xs text-muted-foreground" dir="ltr">{x.url}</div></div>
            <Button size="icon" variant="ghost" onClick={() => update({ sources: s.sources.filter((y) => y.id !== x.id) })}><Trash2 className="size-4" /></Button>
          </div>
        ))}
        <div className="grid gap-2 md:grid-cols-[110px_1fr_1.5fr_auto]">
          <Select value={src.type} onValueChange={(v) => setSrc({ ...src, type: v as Source["type"] })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="RSS">RSS</SelectItem><SelectItem value="Webhook">Webhook (JSON)</SelectItem></SelectContent>
          </Select>
          <Input value={src.name} onChange={(e) => setSrc({ ...src, name: e.target.value })} placeholder="الاسم" />
          <Input dir="ltr" value={src.url} onChange={(e) => setSrc({ ...src, url: e.target.value })} placeholder="https://..." />
          <Button variant="outline" onClick={() => {
            if (!src.name || !/^https?:\/\//.test(src.url)) { toast.error("أدخل اسماً ورابطاً صحيحاً"); return; }
            update({ sources: [...s.sources, { ...src, id: crypto.randomUUID() }] }); setSrc({ type: "RSS", name: "", url: "" });
          }}><Plus className="size-4" /></Button>
        </div>
      </Card>

        </div>
      </details>

      <details className="group rounded-2xl border bg-card p-4 sm:p-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold">
          <span>الملف المهني وبيانات التقديم</span><span className="text-muted-foreground group-open:rotate-180">⌄</span>
        </summary>
        <div className="pt-4">      <Card title="البيانات الشخصية والملف المهني" desc="تُضاف إلى عروض التقديم؛ احفظ بياناتك المهنية بعناية لأنها تُرسل لخدمة توليد النص عند الطلب.">
        <div className="grid gap-4 sm:grid-cols-2">
          {([
            ["freelancerName", "الاسم الكامل", "text", ""],
            ["jobTitle", "المسمى المهني", "text", "محاسب قانوني"],
            ["phone", "رقم الجوال", "tel", "05xxxxxxxx"],
            ["whatsapp", "واتساب", "tel", "9665xxxxxxxx"],
            ["email", "البريد الإلكتروني", "email", "name@example.com"],
            ["city", "المدينة", "text", "الرياض"],
            ["experienceYears", "سنوات الخبرة", "text", "8"],
            ["linkedin", "رابط لينكدإن", "url", "https://linkedin.com/in/..."],
            ["website", "الموقع / معرض الأعمال", "url", "https://"],
            ["certifications", "الشهادات المهنية", "text", "SOCPA، CMA"],
          ] as const).map(([k, label, type, ph]) => (
            <div key={k} className="space-y-2">
              <Label htmlFor={`profile-${k}`}>{label}</Label>
              <Input id={`profile-${k}`} type={type} dir={type === "text" ? undefined : "ltr"} placeholder={ph} value={s[k]} onChange={(e) => update({ [k]: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="space-y-2"><Label htmlFor="profile-bio">نبذة وخبرات</Label><Textarea id="profile-bio" value={s.bio} onChange={(e) => update({ bio: e.target.value })} className="min-h-28" /></div>
      </Card>        </div>
      </details>

      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer font-semibold">اختبارات البوت الخاصة (خيارات متقدمة)</summary>
        <div className="pt-4">
      <Card title="رسائل الاختبار الخاصة (ليست للقناة)" desc="هذا القسم لاختبار اتصال البوت مع حساب المالك فقط؛ لا يرسل هنا إلى متابعي القناة. تُحفظ البيانات في أسرار Cloud.">
        
        <div className="space-y-2"><Label>الحد الأدنى للميزانية ($)</Label><Input dir="ltr" type="number" value={s.minBudget} onChange={(e) => update({ minBudget: Number(e.target.value) || 0 })} /></div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={sending} onClick={() => test(false)}>{sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}رسالة تجريبية</Button>
          <Button variant="outline" disabled={sending} onClick={() => test(true)}>إرسال ملخص خاص إلى حسابي (5 فرص)</Button>
        </div>
        <p className="text-xs text-muted-foreground">هذا القسم لاختبار الاتصال وإرسال ملخص سريع يدوياً. التنبيهات الفورية لكل فرصة متوقفة؛ التقارير التلقائية المجمعة تُضبط في القسم التالي. توكن البوت محفوظ في أسرار الخادم.</p>
      </Card>

        </div>
      </details>


    </div>
  );
}
