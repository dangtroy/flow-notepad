import { createFileRoute, Link } from "@tanstack/react-router";
import { FlowLogo } from "@/components/flow/flow-logo";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy — Flow" },
      { name: "description", content: "How Flow stores and processes your notes." },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16 text-[15px] leading-relaxed">
      <Link to="/" aria-label="Flow home">
        <FlowLogo className="h-8" />
      </Link>
      <h1 className="mt-10 text-2xl font-semibold tracking-tight">Privacy</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated November 30, 2026</p>

      <Section title="What Flow stores">
        <p>
          When you sign in, Flow stores your email address and, if you use Google sign-in, the
          basic profile Google shares (your name and email). Flow also stores what you write:
          notes, notepads, tags, reminders and settings. Nothing else is collected. Flow has no
          ads and no analytics or tracking scripts.
        </p>
      </Section>

      <Section title="Where it is kept">
        <p>
          Your account and notes are stored in a Supabase database hosted in the United States.
          The app itself runs on Cloudflare, which processes each request to deliver the site.
          Each account can only read its own notes.
        </p>
      </Section>

      <Section title="AI organizing">
        <p>
          To suggest tags and spot tasks, the text of a new or edited note is sent to Google's
          Gemini API, along with the names and descriptions of your tags. The &ldquo;clean
          up&rdquo; feature sends the note you choose to clean. Google processes this text under
          its Gemini API terms, which may allow it to use requests made on its free tier to
          improve its products.
        </p>
      </Section>

      <Section title="Sharing">
        <p>
          Your notes are never sold or shared with anyone beyond the services named above, which
          Flow needs in order to work.
        </p>
      </Section>

      <Section title="Deleting your data">
        <p>
          You can delete individual notes at any time. To delete your whole account and
          everything in it, contact the person who invited you to Flow and it will be removed.
        </p>
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold">{title}</h2>
      <div className="mt-2 text-muted-foreground">{children}</div>
    </section>
  );
}
