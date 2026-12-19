import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy · Jarvis" };

/** Plain privacy notice. Google requires one before an OAuth app can be published. */
export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-6 text-sm leading-relaxed text-slate-300">
      <h1 className="text-2xl font-semibold text-slate-100">Jarvis privacy notice</h1>
      <p>Jarvis is a personal assistant used only by its owner. It is not offered to the public.</p>
      <h2 className="pt-2 text-base font-semibold text-slate-100">What Jarvis stores</h2>
      <p>
        Your account email, chat messages, tasks, reminders, things you ask Jarvis to remember, and push-notification
        subscriptions. These are stored in the owner&apos;s private Supabase database and only your account can read them.
      </p>
      <h2 className="pt-2 text-base font-semibold text-slate-100">Google data</h2>
      <p>
        If you connect Google, Jarvis reads your Google Calendar events, can add or delete events when you ask, and reads
        your Gmail messages (read-only) to answer your questions and write your morning briefing. Google data is fetched
        when needed and is not stored, except the sign-in token that lets Jarvis access it. Text from your calendar or
        email may be sent to the AI model provider (Google Gemini or Groq) to produce a reply. Jarvis never sends,
        deletes or shares your email. Its use of information from Google APIs follows the Google API Services User Data
        Policy, including the Limited Use requirements.
      </p>
      <h2 className="pt-2 text-base font-semibold text-slate-100">Removing your data</h2>
      <p>
        Disconnect Google in Me → Google at any time; this revokes access. Clearing chat history or deleting the account
        removes the rest.
      </p>
    </main>
  );
}
