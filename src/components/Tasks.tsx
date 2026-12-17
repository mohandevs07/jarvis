"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import type { Priority, Task } from "@/lib/types";
import { formatWhen, toInputValue } from "@/lib/time";
import { Button, Card, cx, Input, PageHeader, SectionTitle, Select, Textarea } from "./ui";

const REMIND_OPTIONS = [
  { value: "", label: "No reminder" },
  { value: "0", label: "At due time" },
  { value: "15", label: "15 min before" },
  { value: "60", label: "1 hour before" },
  { value: "1440", label: "1 day before" },
];

const PRIORITY_DOT: Record<Priority, string> = {
  high: "bg-rose-400",
  medium: "bg-amber-300",
  low: "bg-slate-500",
};

async function fetchTasks(): Promise<Task[]> {
  const { data } = await supabase()
    .from("tasks")
    .select("*")
    .order("due_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(300);
  return (data ?? []) as Task[];
}

export default function Tasks() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(() => fetchTasks().then(setTasks), []);

  useEffect(() => {
    let active = true;
    fetchTasks().then((t) => active && setTasks(t));
    return () => {
      active = false;
    };
  }, []);

  async function toggle(t: Task) {
    const done = t.status !== "done";
    setTasks((ts) => ts?.map((x) => (x.id === t.id ? { ...x, status: done ? "done" : "todo" } : x)) ?? null);
    await supabase()
      .from("tasks")
      .update({ status: done ? "done" : "todo", completed_at: done ? new Date().toISOString() : null })
      .eq("id", t.id);
    if (done) await supabase().from("reminders").delete().eq("task_id", t.id).is("sent_at", null);
    load();
  }

  async function remove(t: Task) {
    if (!confirm(`Delete "${t.title}"?`)) return;
    await supabase().from("tasks").delete().eq("id", t.id);
    load();
  }

  const now = new Date();
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  const open = (tasks ?? []).filter((t) => t.status === "todo");
  const groups = [
    { title: "Overdue", items: open.filter((t) => t.due_at && new Date(t.due_at) < now), tone: "text-rose-300" },
    { title: "Today", items: open.filter((t) => t.due_at && new Date(t.due_at) >= now && new Date(t.due_at) <= endOfToday) },
    { title: "Upcoming", items: open.filter((t) => t.due_at && new Date(t.due_at) > endOfToday) },
    { title: "Anytime", items: open.filter((t) => !t.due_at) },
  ];
  const done = (tasks ?? [])
    .filter((t) => t.status === "done")
    .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""))
    .slice(0, 30);

  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <PageHeader title="Tasks" subtitle={tasks ? `${open.length} open` : "loading…"} />
      <div className="mx-auto max-w-3xl px-4 pb-10 pt-4">
        <NewTask onCreated={load} />

        {tasks && open.length === 0 && (
          <p className="mt-10 text-center text-sm text-muted">Nothing on your list. Add a task above or just tell Jarvis in chat.</p>
        )}

        {groups.map(
          (g) =>
            g.items.length > 0 && (
              <div key={g.title}>
                <SectionTitle>
                  <span className={g.tone}>{g.title}</span> · {g.items.length}
                </SectionTitle>
                <div className="space-y-2">
                  {g.items.map((t) => (
                    <TaskRow
                      key={t.id}
                      task={t}
                      editing={editing === t.id}
                      onEdit={() => setEditing(editing === t.id ? null : t.id)}
                      onToggle={() => toggle(t)}
                      onDelete={() => remove(t)}
                      onSaved={() => {
                        setEditing(null);
                        load();
                      }}
                    />
                  ))}
                </div>
              </div>
            ),
        )}

        {done.length > 0 && (
          <>
            <SectionTitle
              right={
                <button onClick={() => setShowDone(!showDone)} className="text-xs text-accent">
                  {showDone ? "Hide" : "Show"}
                </button>
              }
            >
              Done · {done.length}
            </SectionTitle>
            {showDone && (
              <div className="space-y-2">
                {done.map((t) => (
                  <TaskRow key={t.id} task={t} editing={false} onEdit={() => {}} onToggle={() => toggle(t)} onDelete={() => remove(t)} onSaved={load} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function TaskRow({
  task: t,
  editing,
  onEdit,
  onToggle,
  onDelete,
  onSaved,
}: {
  task: Task;
  editing: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
  onSaved: () => void;
}) {
  const done = t.status === "done";
  const overdue = !done && t.due_at && new Date(t.due_at) < new Date();
  return (
    <Card className="p-0">
      <div className="flex items-start gap-3 p-3.5">
        <button
          onClick={onToggle}
          aria-label={done ? "Mark as not done" : "Mark as done"}
          className={cx(
            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition",
            done ? "border-accent bg-accent text-ink" : "border-slate-500 hover:border-accent",
          )}
        >
          {done && (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5">
              <path d="M5 12l5 5 9-10" />
            </svg>
          )}
        </button>
        <button onClick={onEdit} className="min-w-0 flex-1 text-left">
          <div className={cx("text-[15px]", done && "text-muted line-through")}>{t.title}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
            <span className={cx("inline-block h-1.5 w-1.5 rounded-full", PRIORITY_DOT[t.priority])} />
            {t.due_at && <span className={cx(overdue && "text-rose-300")}>{formatWhen(t.due_at)}</span>}
            {t.notes && <span className="truncate">{t.notes}</span>}
          </div>
        </button>
      </div>
      {editing && <EditTask task={t} onSaved={onSaved} onDelete={onDelete} />}
    </Card>
  );
}

function EditTask({ task, onSaved, onDelete }: { task: Task; onSaved: () => void; onDelete: () => void }) {
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes ?? "");
  const [due, setDue] = useState(toInputValue(task.due_at));
  const [priority, setPriority] = useState<Priority>(task.priority);

  async function save(e: FormEvent) {
    e.preventDefault();
    await supabase()
      .from("tasks")
      .update({ title: title.trim() || task.title, notes: notes.trim() || null, due_at: due ? new Date(due).toISOString() : null, priority })
      .eq("id", task.id);
    onSaved();
  }

  return (
    <form onSubmit={save} className="space-y-2 border-t border-line p-3.5">
      <Input value={title} onChange={(e) => setTitle(e.target.value)} />
      <Textarea rows={2} placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
          <option value="high">High priority</option>
          <option value="medium">Medium priority</option>
          <option value="low">Low priority</option>
        </Select>
      </div>
      <div className="flex justify-between">
        <Button type="button" variant="danger" onClick={onDelete}>
          Delete
        </Button>
        <Button type="submit">Save</Button>
      </div>
    </form>
  );
}

function NewTask({ onCreated }: { onCreated: () => void }) {
  const [title, setTitle] = useState("");
  const [more, setMore] = useState(false);
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [remind, setRemind] = useState("60");
  const [busy, setBusy] = useState(false);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    const sb = supabase();
    const due_at = due ? new Date(due).toISOString() : null;
    const { data, error } = await sb.from("tasks").insert({ title: title.trim(), due_at, priority }).select("id, title").single();
    if (!error && data && due_at && remind !== "") {
      const at = new Date(new Date(due_at).getTime() - Number(remind) * 60_000);
      if (at > new Date()) {
        await sb.from("reminders").insert({
          task_id: data.id,
          title: data.title,
          body: remind === "0" ? "Due now" : `Due ${REMIND_OPTIONS.find((o) => o.value === remind)?.label.replace(" before", "")} from now`,
          remind_at: at.toISOString(),
        });
      }
    }
    setBusy(false);
    if (error) return alert(error.message);
    setTitle("");
    setDue("");
    setPriority("medium");
    setMore(false);
    onCreated();
  }

  return (
    <form onSubmit={add} className="space-y-2">
      <div className="flex gap-2">
        <Input placeholder="Add a task…" value={title} onChange={(e) => setTitle(e.target.value)} onFocus={() => setMore(true)} />
        <Button type="submit" disabled={busy || !title.trim()}>
          Add
        </Button>
      </div>
      {more && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="col-span-2 sm:col-span-1" aria-label="Due" />
          <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} aria-label="Priority">
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
          <Select value={remind} onChange={(e) => setRemind(e.target.value)} disabled={!due} aria-label="Reminder">
            {REMIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
      )}
    </form>
  );
}
