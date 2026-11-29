/** Copilot panel (spec 9.8, 11.5): grounded answers from POST coach/ask, rendered as safe markdown. */
import { useState, type FormEvent } from "react";
import { MessageCircleQuestion, Send, ShieldCheck } from "lucide-react";
import { errorMessage } from "../../../lib/api";
import { useAskCoach } from "../../../lib/queries";
import { Button, Input, Spinner } from "../../../ui";
import { useWorkbench } from "../WorkbenchContext";
import { Markdown } from "./Markdown";
import { Block, Note } from "./parts";

const SUGGESTIONS = ["What should I work on?", "How was my front knee?", "What can this view not see?", "How fast was the ball?"];

interface Turn {
  id: number;
  question: string;
  answer: string | null;
  error: string | null;
  verified: boolean;
  blocked: string[];
}

export function Copilot() {
  const { id } = useWorkbench();
  const ask = useAskCoach(id);
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);

  const send = (question: string) => {
    const q = question.trim();
    if (!q || ask.isPending) return;
    const turnId = Date.now();
    setTurns((t) => [...t, { id: turnId, question: q, answer: null, error: null, verified: false, blocked: [] }]);
    setText("");
    ask.mutate(q, {
      onSuccess: (res) =>
        setTurns((t) =>
          t.map((x) => (x.id === turnId ? { ...x, answer: res.answer_markdown, verified: res.verification_passed, blocked: res.blocked_violations } : x))
        ),
      onError: (err) => setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, error: errorMessage(err) } : x))),
    });
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    send(text);
  };

  return (
    <Block title="Ask about this ball">
      {turns.length === 0 ? (
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => send(s)}
              className="inline-flex min-h-target items-center rounded-full border border-line-2 px-3 text-sm text-ink-2 transition-colors duration-fast ease-std hover:border-line-3 hover:text-ink-1"
            >
              {s}
            </button>
          ))}
        </div>
      ) : (
        <ol className="flex flex-col gap-4" aria-live="polite">
          {turns.map((t) => (
            <li key={t.id} className="flex flex-col gap-2">
              <p className="flex items-start gap-2 text-base font-medium text-ink-1">
                <MessageCircleQuestion size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
                {t.question}
              </p>
              <div className="rounded-card border border-line-1 bg-surface-2 p-3">
                {t.answer !== null ? (
                  <>
                    <Markdown source={t.answer} />
                    {t.verified ? (
                      <p className="mt-3 flex items-center gap-1.5 text-caption text-ink-3">
                        <ShieldCheck size={14} strokeWidth={1.75} aria-hidden />
                        Every number checked against this ball's measurements
                      </p>
                    ) : null}
                    {t.blocked.length > 0 ? <p className="mt-2 text-caption text-ink-3">Some wording was removed because it went beyond what was measured.</p> : null}
                  </>
                ) : t.error ? (
                  <p className="text-sm text-negative">{t.error}</p>
                ) : (
                  <span className="inline-flex items-center gap-2 text-sm text-ink-3">
                    <Spinner size={14} /> Thinking
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={onSubmit} className="flex items-end gap-2">
        <Input
          label="Your question"
          hideLabel
          placeholder="Ask about this ball"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          containerClassName="flex-1"
        />
        <Button type="submit" variant="secondary" loading={ask.isPending} disabled={!text.trim()} icon={<Send size={16} strokeWidth={1.75} />}>
          Ask
        </Button>
      </form>
      <Note>Answers use only this ball's measurements and their ranges. Not medical advice: for pain, see a physiotherapist or doctor.</Note>
    </Block>
  );
}
