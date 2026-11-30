import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import {
  deleteGlossaryEntry,
  getMemory,
  learnNow,
  saveClientProfile,
  saveGlossaryEntry,
} from "@/lib/memory.functions";
import { tagAccent } from "@/lib/tag-colors";
import { useActiveNotepadId } from "@/lib/use-notepad";
import { setTagIsClient } from "@/lib/views.functions";
import { fieldClass, SettingsField, SettingsHint } from "./settings-primitives";

const MEMORY_KEY = ["memory"] as const;

function splitList(value: string) {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Settings → What Flow knows: clients, their profiles, and the user's shorthand. */
export function MemorySection() {
  const queryClient = useQueryClient();
  const notepadId = useActiveNotepadId();
  const fetchMemory = useServerFn(getMemory);
  const memory = useQuery({
    queryKey: [...MEMORY_KEY, notepadId ?? "none"],
    queryFn: () => fetchMemory({ data: { notepadId } }),
    enabled: Boolean(notepadId),
  });
  const learn = useServerFn(learnNow);
  const [learning, setLearning] = useState(false);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: MEMORY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["clients"] });
    void queryClient.invalidateQueries({ queryKey: ["hint-terms"] });
  }

  async function runLearning() {
    setLearning(true);
    try {
      const { processed } = await learn({});
      toast(processed ? `Learned from ${processed} corrections` : "Nothing new to learn from");
      refresh();
    } catch {
      toast.error("Couldn't learn right now");
    } finally {
      setLearning(false);
    }
  }

  const data = memory.data;
  const clients = (data?.tags ?? []).filter((tag) => tag.isClient);
  const others = (data?.tags ?? []).filter((tag) => !tag.isClient);

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <SettingsHint>
          What Flow uses to understand your notes: which tags are clients, what you call them, who
          comes up with them, and your shorthand. It learns from your corrections each night;
          anything you change here is kept as you set it.
        </SettingsHint>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void runLearning()}
            disabled={learning}
            className="inline-flex h-8 items-center rounded-md border border-border px-3 text-[12.5px] text-foreground hover:bg-elevated disabled:opacity-50"
          >
            {learning ? "Learning…" : "Learn now"}
          </button>
          <span className="font-mono text-micro text-ai-muted">
            {data ? `${data.pendingCorrections} corrections waiting` : ""}
          </span>
        </div>
      </div>

      <section className="space-y-2">
        <h3 className="text-[13px] font-medium text-foreground">Clients</h3>
        {memory.isPending && <p className="font-mono text-micro text-ai-muted">loading…</p>}
        <ul className="divide-y divide-border/60 rounded-lg border border-border">
          {clients.map((client) => (
            <ClientRow key={client.tagId} client={client} onChanged={refresh} />
          ))}
        </ul>
        {others.length > 0 && (
          <details className="pt-2">
            <summary className="cursor-pointer font-mono text-micro text-ai-muted">
              {others.length} other tags (not clients)
            </summary>
            <ul className="mt-2 divide-y divide-border/60 rounded-lg border border-border">
              {others.map((tag) => (
                <ClientRow key={tag.tagId} client={tag} onChanged={refresh} />
              ))}
            </ul>
          </details>
        )}
      </section>

      <GlossaryEditor entries={data?.glossary ?? []} onChanged={refresh} />
    </div>
  );
}

type MemoryTag = {
  tagId: string;
  name: string;
  color: string | null;
  noteCount: number;
  isClient: boolean;
  aliases: string[];
  people: string[];
  lingerDays: number | null;
  cadenceDays: number | null;
};

function ClientRow({ client, onChanged }: { client: MemoryTag; onChanged: () => void }) {
  const setClient = useServerFn(setTagIsClient);
  const saveProfile = useServerFn(saveClientProfile);
  const [open, setOpen] = useState(false);
  const [aliases, setAliases] = useState(client.aliases.join(", "));
  const [people, setPeople] = useState(client.people.join(", "));
  const [linger, setLinger] = useState(client.lingerDays ? String(client.lingerDays) : "");

  async function save(patch: Parameters<typeof saveProfile>[0]["data"]) {
    try {
      await saveProfile({ data: patch });
      onChanged();
    } catch {
      toast.error("Couldn't save that");
    }
  }

  return (
    <li className="px-3 py-2">
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: tagAccent(client.color) }}
        />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="min-w-0 flex-1 truncate text-left text-[13px] text-foreground"
          aria-expanded={open}
        >
          {client.name}
          <span className="ml-2 font-mono text-micro text-ai-muted">
            {client.noteCount} notes
            {client.aliases.length ? ` · aka ${client.aliases.slice(0, 2).join(", ")}` : ""}
          </span>
        </button>
        <label className="flex items-center gap-2 font-mono text-micro text-ai-muted">
          client
          <Switch
            checked={client.isClient}
            onCheckedChange={(checked) =>
              void setClient({ data: { tagId: client.tagId, isClient: checked } }).then(onChanged)
            }
            aria-label={`${client.name} is a client`}
          />
        </label>
      </div>
      {open && (
        <div className="mt-3 grid gap-3 pb-1 sm:grid-cols-2">
          <SettingsField label="Also called (comma separated)">
            <input
              className={fieldClass}
              value={aliases}
              onChange={(e) => setAliases(e.target.value)}
              onBlur={() => void save({ tagId: client.tagId, aliases: splitList(aliases) })}
              placeholder="fwfg, flow world"
            />
          </SettingsField>
          <SettingsField label="People">
            <input
              className={fieldClass}
              value={people}
              onChange={(e) => setPeople(e.target.value)}
              onBlur={() => void save({ tagId: client.tagId, people: splitList(people) })}
              placeholder="Eli, Adam"
            />
          </SettingsField>
          <SettingsField label="Flag open items untouched after (days)">
            <input
              className={fieldClass}
              inputMode="numeric"
              value={linger}
              onChange={(e) => setLinger(e.target.value.replace(/\D/g, ""))}
              onBlur={() =>
                void save({ tagId: client.tagId, lingerDays: linger ? Number(linger) : null })
              }
              placeholder="14"
            />
          </SettingsField>
          <p className="self-end font-mono text-micro text-ai-muted">
            {client.cadenceDays
              ? `usually every ${client.cadenceDays} days`
              : "cadence not learned yet"}
          </p>
        </div>
      )}
    </li>
  );
}

function GlossaryEditor({
  entries,
  onChanged,
}: {
  entries: Array<{ id: string; term: string; expansion: string; source: string; hits: number }>;
  onChanged: () => void;
}) {
  const saveEntry = useServerFn(saveGlossaryEntry);
  const removeEntry = useServerFn(deleteGlossaryEntry);
  const [term, setTerm] = useState("");
  const [expansion, setExpansion] = useState("");

  async function add(event: React.FormEvent) {
    event.preventDefault();
    try {
      await saveEntry({ data: { term, expansion } });
      setTerm("");
      setExpansion("");
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't add that");
    }
  }

  return (
    <section className="space-y-2">
      <h3 className="text-[13px] font-medium text-foreground">Your shorthand</h3>
      <ul className="divide-y divide-border/60 rounded-lg border border-border">
        {entries.length === 0 && (
          <li className="px-3 py-2 font-mono text-micro text-ai-muted">
            nothing yet — add one below or let Flow learn
          </li>
        )}
        {entries.map((entry) => (
          <li key={entry.id} className="flex items-center gap-3 px-3 py-1.5">
            <span className="font-mono text-[12.5px] text-foreground">{entry.term}</span>
            <span className="text-muted-foreground">→</span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
              {entry.expansion}
            </span>
            <span className="font-mono text-micro text-ai-muted">
              {entry.source === "user" ? "yours" : `learned ×${entry.hits}`}
            </span>
            <button
              type="button"
              aria-label={`Delete ${entry.term}`}
              onClick={() => void removeEntry({ data: { id: entry.id } }).then(onChanged)}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void add(e)} className="flex flex-wrap items-center gap-2">
        <input
          className={`${fieldClass} w-32`}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="eli"
          aria-label="Word"
        />
        <span className="text-muted-foreground">→</span>
        <input
          className={`${fieldClass} min-w-0 flex-1`}
          value={expansion}
          onChange={(e) => setExpansion(e.target.value)}
          placeholder="Eli Ramos (FWFG)"
          aria-label="Means"
        />
        <button
          type="submit"
          className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-foreground"
        >
          Add
        </button>
      </form>
    </section>
  );
}
