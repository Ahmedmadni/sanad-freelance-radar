import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { Search, Briefcase, Flame, Wallet, Target, LoaderCircle, CircleAlert, SearchX, RefreshCw } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { OpportunityCard } from "@/components/OpportunityCard";
import { SourcesStatus } from "@/components/LiveSourcesPanel";
import { useLiveSources } from "@/lib/use-live-sources";
import { SKILLS, URGENCIES, EMPLOYMENTS, matchesKeywords, type Opportunity } from "@/lib/opportunities";
import { useSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "لوحة التحكم | رادار فرص المحاسبة" },
      { name: "description", content: "تابع أحدث مشاريع المحاسبة والمالية من حراج ومصادر سعودية في لوحة واحدة." },
      { property: "og:title", content: "رادار فرص المحاسبة" },
      { property: "og:description", content: "لوحة متابعة فرص المحاسبة للمحاسب المستقل مع مولد عروض ذكي." },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "ar_SA" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

const BUDGETS = [
  { v: "all", l: "كل الميزانيات" },
  { v: "lt250", l: "أقل من 250$" },
  { v: "250-1000", l: "250$ – 1000$" },
  { v: "gt1000", l: "أكثر من 1000$" },
];

function Dashboard() {
  const [settings] = useSettings();
  const q = useLiveSources(settings.sources);
  const SEED: Opportunity[] = q.data?.items ?? [];
  const PLATFORMS = [...new Set(SEED.map((o) => o.platform))];
  const [query, setQ] = useState("");
  const [skills, setSkills] = useState<string[]>([]);
  const [budget, setBudget] = useState("all");
  const [urgency, setUrgency] = useState("all");
  const [platform, setPlatform] = useState("all");
  const [employment, setEmployment] = useState("all");
  const searchRef = useRef<HTMLInputElement>(null);
  const hasActiveFilters = Boolean(query.trim() || skills.length || budget !== "all" || urgency !== "all" || platform !== "all" || employment !== "all");
  const resetFilters = () => {
    setQ("");
    setSkills([]);
    setBudget("all");
    setUrgency("all");
    setPlatform("all");
    setEmployment("all");
    searchRef.current?.focus();
  };

  const list = useMemo(() => SEED.filter((o) => {
    if (query && !`${o.title} ${o.description} ${o.client} ${o.tools?.join(" ")}`.includes(query)) return false;
    if (skills.length && !skills.some((s) => o.skills.includes(s as any))) return false;
    if (urgency !== "all" && o.urgency !== urgency) return false;
    if (platform !== "all" && o.platform !== platform) return false;
    if (employment !== "all" && o.employment !== employment) return false;
    if (budget !== "all" && (o.budgetCurrency !== "USD" || o.budgetMax <= 0)) return false;
    if (budget === "lt250" && o.budgetMax >= 250) return false;
    if (budget === "250-1000" && (o.budgetMax < 250 || o.budgetMin > 1000)) return false;
    if (budget === "gt1000" && o.budgetMax <= 1000) return false;
    return true;
  }), [SEED, query, skills, budget, urgency, platform, employment]);

  const matched = SEED.filter((o) => matchesKeywords(o, settings.keywords)).length;
  const stats = [
    { icon: Briefcase, label: "فرص نشطة", value: SEED.length },
    { icon: Flame, label: "عاجلة", value: SEED.filter((o) => o.urgency === "عاجل").length },
    { icon: Target, label: "تطابق كلماتك", value: matched },
    { icon: Wallet, label: "فرص بميزانية معلنة", value: SEED.filter((o) => o.budgetMax > 0 && o.budgetCurrency).length },
  ];

  return (
    <div className="dashboard-focus space-y-8">
      <section>
        <p className="text-sm text-muted-foreground">مرحباً {settings.freelancerName} 👋</p>
        <h1 className="mt-1 font-display text-3xl font-bold md:text-4xl">فرص اليوم في المحاسبة والمالية</h1>
      </section>

      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border bg-card p-4">
            <s.icon className="size-5 text-primary" />
            <div className="mt-3 font-mono text-2xl font-bold">{s.value}</div>
            <div className="text-sm text-muted-foreground">{s.label}</div>
          </div>
        ))}
      </section>

      <section className="space-y-4 rounded-xl border bg-card p-4">
        <div className="grid gap-3 md:grid-cols-5">
          <div className="relative md:col-span-1">
            <Search className="absolute start-3 top-2.5 size-4 text-muted-foreground" />
            <Input ref={searchRef} value={query} onChange={(e) => setQ(e.target.value)} placeholder="ابحث: ساب، زكاة، فودكس..." className="ps-9" />
          </div>
          <Filter label="الميزانية" value={budget} onChange={setBudget} items={BUDGETS} />
          <Filter label="مستوى الإلحاح" value={urgency} onChange={setUrgency} items={[{ v: "all", l: "كل مستويات الإلحاح" }, ...URGENCIES.map((u) => ({ v: u, l: u }))]} />
          <Filter label="نوع الدوام" value={employment} onChange={setEmployment} items={[{ v: "all", l: "كل أنواع الدوام" }, ...EMPLOYMENTS.map((u) => ({ v: u, l: u }))]} />
          <Filter label="المنصة" value={platform} onChange={setPlatform} items={[{ v: "all", l: "كل المنصات" }, ...PLATFORMS.map((u) => ({ v: u, l: u }))]} />
        </div>
        <div className="flex flex-wrap gap-2">
          {SKILLS.map((s) => {
            const on = skills.includes(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                className="rounded-md"
                onClick={() => setSkills(on ? skills.filter((x) => x !== s) : [...skills, s])}
              >
                <Badge variant={on ? "default" : "outline"} className="cursor-pointer px-3 py-1 text-sm font-normal">
                  {s}
                </Badge>
              </button>
            );
          })}
        </div>
      </section>

      <SourcesStatus q={q} />

      <section aria-busy={q.isLoading}>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold">فرص حقيقية</h2>
          {!q.isLoading && (!q.isError || Boolean(q.data)) && (
            <p aria-live="polite" aria-atomic="true" className="text-sm text-muted-foreground">
              {list.length} فرصة مطابقة
            </p>
          )}
        </div>

        {q.isLoading ? (
          <div role="status" className="flex items-start gap-3 rounded-xl border bg-card p-6">
            <LoaderCircle className="mt-0.5 size-5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            <div>
              <h3 className="font-semibold">جارٍ تحميل أحدث الفرص...</h3>
              <p className="mt-1 text-sm text-muted-foreground">نتحقق الآن من المصادر المتاحة، وقد يستغرق ذلك لحظات.</p>
            </div>
          </div>
        ) : q.isError && !q.data ? (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-6">
            <div className="flex items-start gap-3">
              <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
              <div>
                <h3 className="font-semibold">تعذّر تحميل الفرص الآن</h3>
                <p className="mt-1 text-sm text-muted-foreground">حدث خطأ أثناء الاتصال بالمصادر. تحقق من اتصالك ثم حاول مرة أخرى.</p>
                <Button variant="outline" size="sm" className="mt-4" onClick={() => q.refetch()} disabled={q.isFetching}>
                  <RefreshCw className={cn("size-4", q.isFetching && "animate-spin")} />إعادة المحاولة
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {q.isError && (
              <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
                <CircleAlert className="size-5 shrink-0 text-destructive" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold">تعذّر تحديث القائمة</h3>
                  <p className="mt-0.5 text-sm text-muted-foreground">الفرص المعروضة قد لا تكون الأحدث. يمكنك إعادة المحاولة الآن.</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}>
                  <RefreshCw className={cn("size-4", q.isFetching && "animate-spin")} />إعادة المحاولة
                </Button>
              </div>
            )}
            <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
              {list.map((o) => <OpportunityCard key={o.id} o={o} settings={settings} />)}
            </div>
            {!list.length && (
              <div role="status" className="rounded-xl border border-dashed bg-card px-6 py-12 text-center">
                <SearchX className="mx-auto size-7 text-muted-foreground" aria-hidden="true" />
                <h3 className="mt-4 font-semibold">{hasActiveFilters ? "لا توجد فرص مطابقة لبحثك" : "لا توجد فرص متاحة حالياً"}</h3>
                <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                  {hasActiveFilters
                    ? "جرّب تغيير كلمات البحث أو إزالة بعض عوامل التصفية لعرض نتائج أكثر."
                    : "لم نعثر على فرص من المصادر الآن. يمكنك التحديث بعد قليل للتحقق من جديد."}
                </p>
                <Button variant="outline" size="sm" className="mt-5" onClick={hasActiveFilters ? resetFilters : () => q.refetch()} disabled={!hasActiveFilters && q.isFetching}>
                  {hasActiveFilters ? "مسح البحث والفلاتر" : "تحديث القائمة"}
                  {!hasActiveFilters && <RefreshCw className={cn("size-4", q.isFetching && "animate-spin")} />}
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Filter({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: { v: string; l: string }[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger dir="rtl" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent dir="rtl">{items.map((i) => <SelectItem key={i.v} value={i.v}>{i.l}</SelectItem>)}</SelectContent>
    </Select>
  );
}
