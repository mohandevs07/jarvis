"use client";

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Button({
  variant = "primary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  return (
    <button
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none",
        variant === "primary" && "bg-accent text-ink hover:bg-cyan-300",
        variant === "ghost" && "border border-line bg-panel-2 text-slate-200 hover:bg-line",
        variant === "danger" && "border border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20",
        className,
      )}
    />
  );
}

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-[15px] text-slate-100 placeholder:text-muted outline-none focus:border-accent/70 focus:ring-2 focus:ring-accent/20";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(field, props.className)} />;
}
export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(field, "resize-none", props.className)} />;
}
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(field, "appearance-none", props.className)} />;
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  // Default padding unless the caller sets its own p-*.
  const padded = !/(^|\s)p-/.test(className ?? "");
  return <div className={cx("rounded-2xl border border-line bg-panel", padded && "p-4", className)}>{children}</div>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 mt-5 flex items-center justify-between px-1">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">{children}</h3>
      {right}
    </div>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <header className="pt-safe sticky top-0 z-10 border-b border-line/60 bg-ink/85 backdrop-blur">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
        <div>
          <h1 className="text-lg font-semibold">{title}</h1>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        {right}
      </div>
    </header>
  );
}

export function Orb({ size = 28, pulse }: { size?: number; pulse?: boolean }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <span className={cx("absolute inset-0 rounded-full bg-accent/30 blur-md", pulse && "animate-pulse")} />
      <span className="absolute inset-0 rounded-full border-2 border-accent" />
      <span className="absolute inset-[22%] rounded-full border border-accent-2" />
      <span className="absolute inset-[36%] rounded-full bg-cyan-50" />
    </span>
  );
}

/** Tiny, safe markdown: **bold**, `code`, bullet and numbered lists, paragraphs. */
export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let code: string[] | null = null;
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={blocks.length} className={cx("my-1 space-y-0.5 pl-5", list.ordered ? "list-decimal" : "list-disc")}>
        {list.items.map((it, i) => (
          <li key={i}>{inline(it)}</li>
        ))}
      </Tag>,
    );
    list = null;
  };
  for (const line of lines) {
    // ``` fenced code blocks
    if (/^\s*```/.test(line)) {
      if (code) {
        blocks.push(
          <pre key={blocks.length} className="my-2 overflow-x-auto rounded-lg bg-black/40 p-3 text-[13px] leading-snug">
            <code>{code.join("\n")}</code>
          </pre>,
        );
        code = null;
      } else {
        flush();
        code = [];
      }
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const bullet = line.match(/^\s*[-*•]\s+(.*)/);
    const num = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (bullet || num) {
      const ordered = !!num;
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((bullet ?? num)![1]);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const heading = line.match(/^#{1,4}\s+(.*)/);
    blocks.push(
      <p key={blocks.length} className={cx("my-1", heading && "font-semibold")}>
        {inline(heading ? heading[1] : line)}
      </p>,
    );
  }
  flush();
  if (code) blocks.push(<pre key={blocks.length} className="my-2 overflow-x-auto rounded-lg bg-black/40 p-3 text-[13px]"><code>{code.join("\n")}</code></pre>);
  return <>{blocks}</>;
}

/** Turns simple LaTeX like $r_1 \\times c_1$ into readable text. */
function plainMath(s: string): string {
  return s.replace(/\$([^$\n]+)\$/g, (whole, m: string) =>
    // Only touch things that look like LaTeX, so "$5 and $10" stays as-is.
    !/[\\_^]/.test(m)
      ? whole
      : m
      .replace(/\\times/g, "×")
      .replace(/\\cdot/g, "·")
      .replace(/\\le(q)?/g, "≤")
      .replace(/\\ge(q)?/g, "≥")
      .replace(/\\neq/g, "≠")
      .replace(/\\(text|mathrm)\{([^}]*)\}/g, "$2")
      .replace(/_\{?([A-Za-z0-9]+)\}?/g, "$1")
      .replace(/\^\{?2\}?/g, "²")
      .replace(/\^\{?3\}?/g, "³")
      .replace(/\\/g, ""),
  );
}

function inline(raw: string): ReactNode[] {
  const s = plainMath(raw);
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`"))
      return (
        <code key={i} className="rounded bg-black/30 px-1 py-0.5 text-[0.9em]">
          {part.slice(1, -1)}
        </code>
      );
    return part;
  });
}
