export type Priority = "low" | "medium" | "high";

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  due_at: string | null;
  priority: Priority;
  status: "todo" | "done";
  completed_at: string | null;
  created_at: string;
}

export interface Reminder {
  id: string;
  task_id: string | null;
  title: string;
  body: string | null;
  remind_at: string;
  sent_at: string | null;
  created_at: string;
}

export interface Memory {
  id: string;
  content: string;
  created_at: string;
}

export interface ChatMessage {
  id: number | string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  kind?: string | null; // "briefing" | "nudge" when Jarvis spoke up on its own
}

export interface Profile {
  id: string;
  display_name: string | null;
  about: string | null;
  timezone: string;
  briefing_enabled?: boolean;
  briefing_time?: string; // "08:00:00"
  nudges_enabled?: boolean;
}
