import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

import { createInboundKeyFn, getInboundStatus, revokeInboundKeyFn } from "@/lib/inbound.functions";

/** Where Gmail sends labelled emails: the live site, never a temporary preview address. */
function inboundUrl() {
  const base = (import.meta.env["VITE_PUBLIC_URL"] as string | undefined) || window.location.origin;
  return `${base.replace(/\/+$/, "")}/api/inbound/email`;
}

function appsScript(key: string) {
  return `// Flow: emails you label "Flow" in Gmail become notes in Flow.
// Runs in your own Google account every 5 minutes.
const FLOW_URL = "${inboundUrl()}";
const FLOW_KEY = "${key}";
const LABEL = "Flow";

function sendLabeledToFlow() {
  const label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  const done = GmailApp.getUserLabelByName(LABEL + "/Sent") || GmailApp.createLabel(LABEL + "/Sent");
  for (const thread of label.getThreads(0, 20)) {
    const message = thread.getMessages().pop();
    const response = UrlFetchApp.fetch(FLOW_URL, {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + FLOW_KEY },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        id: message.getId(),
        from: message.getFrom(),
        subject: message.getSubject(),
        text: message.getPlainBody().slice(0, 50000),
        date: message.getDate().toISOString(),
        link: "https://mail.google.com/mail/u/0/#all/" + thread.getId(),
      }),
    });
    if (response.getResponseCode() < 300) {
      thread.removeLabel(label);
      thread.addLabel(done);
    }
  }
}

// Run this once: it checks every 5 minutes from then on.
function setup() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("sendLabeledToFlow").timeBased().everyMinutes(5).create();
  sendLabeledToFlow();
}
`;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-[12.5px] text-foreground hover:bg-elevated"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : label}
    </button>
  );
}

/** Settings → Email to Flow: label an email "Flow" in Gmail and it becomes a note. */
export function EmailSection() {
  const queryClient = useQueryClient();
  const fetchStatus = useServerFn(getInboundStatus);
  const create = useServerFn(createInboundKeyFn);
  const revoke = useServerFn(revokeInboundKeyFn);
  const [key, setKey] = useState<string | null>(null);

  const status = useQuery({ queryKey: ["inbound-status"], queryFn: () => fetchStatus() });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["inbound-status"] });

  const makeKey = useMutation({
    mutationFn: () => create(),
    onSuccess: ({ key: next }) => {
      setKey(next);
      void refresh();
    },
    onError: () => toast.error("Couldn't make a key. Try again."),
  });
  const stop = useMutation({
    mutationFn: () => revoke(),
    onSuccess: () => {
      setKey(null);
      void refresh();
      toast("Email to Flow is off. The Gmail script can't add notes any more.");
    },
  });

  const current = status.data?.status ?? null;

  return (
    <div className="flex flex-col gap-4 text-[13.5px]">
      <p className="text-muted-foreground">
        Add the label <strong className="text-foreground">Flow</strong> to any email in Gmail (on
        your computer or phone) and within 5 minutes it becomes a note: tagged to the right client,
        with order numbers kept and a link back to the email. Only emails you label are sent.
      </p>

      {current && !key && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/60 p-3">
          <span className="h-2 w-2 rounded-full bg-primary" />
          <span className="flex-1 text-foreground">
            On · key ending {current.hint}
            <span className="ml-2 font-mono text-micro text-ai-muted">
              {current.lastUsedAt
                ? `last email ${new Date(current.lastUsedAt).toLocaleString()}`
                : "no emails yet"}
            </span>
          </span>
          <button
            type="button"
            onClick={() => makeKey.mutate()}
            className="h-8 rounded-md px-2.5 text-[12.5px] text-muted-foreground hover:bg-elevated hover:text-foreground"
          >
            New key
          </button>
          <button
            type="button"
            onClick={() => stop.mutate()}
            className="h-8 rounded-md px-2.5 text-[12.5px] text-destructive hover:bg-destructive/10"
          >
            Turn off
          </button>
        </div>
      )}

      {!current && !key && (
        <button
          type="button"
          onClick={() => makeKey.mutate()}
          disabled={makeKey.isPending}
          className="self-start rounded-lg bg-primary px-4 py-2 text-[13px] font-medium text-primary-foreground disabled:opacity-60"
        >
          {makeKey.isPending ? "Setting up…" : "Set up Email to Flow"}
        </button>
      )}

      {key && (
        <div className="flex flex-col gap-3">
          <p className="rounded-md border border-warning/40 bg-warning/10 p-2.5 text-[12.5px] text-foreground">
            Your private key is inside the script below. It's shown only now: if you lose it, make a
            new one. Anyone with it can add notes to your Flow, so don't share it.
          </p>
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-muted-foreground">
            <li>
              Open{" "}
              <a
                href="https://script.google.com/home/projects/create"
                target="_blank"
                rel="noreferrer"
                className="text-foreground underline underline-offset-2"
              >
                script.google.com
              </a>{" "}
              (signed in to the Gmail you want to use) and create a new project.
            </li>
            <li>Delete what's there, paste the script, and save (⌘S).</li>
            <li>
              Choose <span className="text-foreground">setup</span> in the function menu at the top
              and press <span className="text-foreground">Run</span>. Allow the permissions Google
              asks for: it's your own script reading only emails labelled Flow.
            </li>
            <li>Label an email “Flow”. It shows up in Flow within 5 minutes.</li>
          </ol>
          <div className="flex gap-2">
            <CopyButton text={appsScript(key)} label="Copy script" />
          </div>
          <pre className="max-h-56 overflow-auto rounded-lg border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
            {appsScript(key).replace(key, `${key.slice(0, 8)}…${key.slice(-4)}`)}
          </pre>
          <button
            type="button"
            onClick={() => setKey(null)}
            className="self-start font-mono text-micro text-ai-muted hover:text-foreground"
          >
            done
          </button>
        </div>
      )}
    </div>
  );
}
