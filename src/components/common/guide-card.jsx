import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

function Topic({ icon: Icon, title, children }) {
  return (
    <section className="flex gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="text-sm font-medium">{title}</h3>
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">{children}</div>
      </div>
    </section>
  );
}

// Static help beside an add form. topics: [{ icon, title, text }].
export function GuideCard({ label, description, topics }) {
  return (
    <aside aria-label={label} className="lg:sticky lg:top-4">
      <Card>
        <CardHeader>
          <CardTitle>Before you start</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {topics.map((topic) => (
            <Topic key={topic.title} icon={topic.icon} title={topic.title}>
              <p>{topic.text}</p>
            </Topic>
          ))}
        </CardContent>
      </Card>
    </aside>
  );
}
