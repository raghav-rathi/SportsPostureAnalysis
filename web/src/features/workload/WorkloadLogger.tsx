import { forwardRef, useEffect, useMemo, useState } from "react";
import { HeartPulse } from "lucide-react";
import { errorMessage } from "../../lib/api";
import { formatDate, isoLocalDate } from "../../lib/format";
import { useDeleteWorkload, useLibrary, useLogWorkload, useWorkload } from "../../lib/queries";
import type { WorkloadLogRequest } from "../../lib/types";
import { Button, Card, Disclosure, Input, NumberStepper, RadioGroup, Segmented, Textarea, toast } from "../../ui";
import { PAIN_REFERRAL_FALLBACK } from "./workloadText";

type SessionType = "net" | "match" | "training";
type Intensity = "none" | "light" | "medium" | "hard";

interface FormState {
  date: string;
  balls: number | null;
  ballsTouched: boolean;
  type: SessionType;
  spells: number | null;
  longestSpell: number | null;
  intensity: Intensity;
  rpe: number | null;
  soreness: number | null;
  pain: "no" | "yes" | null;
  notes: string;
}

const fresh = (): FormState => ({
  date: isoLocalDate(),
  balls: null,
  ballsTouched: false,
  type: "net",
  spells: null,
  longestSpell: null,
  intensity: "none",
  rpe: null,
  soreness: null,
  pain: null,
  notes: "",
});

/**
 * Log a day: date, balls, kind of session and the pain question up front; the optional details open on
 * request. One press logs the day with Undo. A "yes" to pain shows the referral text at once.
 */
export const WorkloadLogger = forwardRef<HTMLDivElement, { bowlerId: string; referralText: string | null }>(function WorkloadLogger(
  { bowlerId, referralText },
  ref
) {
  const [f, setF] = useState<FormState>(fresh);
  const [error, setError] = useState<string | null>(null);
  const log = useLogWorkload(bowlerId);
  const undo = useDeleteWorkload(bowlerId);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));

  // Balls filmed on the chosen day, from the library, pre-fill the count (the user confirms by logging).
  const lib = useLibrary({ bowler_id: bowlerId, limit: 200, include_samples: false });
  // Two sessions in a day are real, so a second log is allowed; the form says what is already there.
  const workload = useWorkload(bowlerId);
  const loggedThatDay = (workload.data?.logs ?? []).filter((l) => l.log_date === f.date).reduce((s, l) => s + l.deliveries_count, 0);
  const hasLogThatDay = (workload.data?.logs ?? []).some((l) => l.log_date === f.date);
  const filmed = useMemo(() => (lib.data?.items ?? []).filter((b) => isoLocalDate(b.created_at) === f.date).length, [lib.data, f.date]);
  useEffect(() => {
    if (!f.ballsTouched) setF((p) => ({ ...p, balls: filmed > 0 ? filmed : null }));
  }, [filmed, f.ballsTouched]);

  const today = isoLocalDate();
  const submit = async () => {
    setError(null);
    if (f.balls === null) {
      setError("Enter the balls bowled. Use 0 for a day without bowling.");
      return;
    }
    const body: WorkloadLogRequest = {
      log_date: f.date,
      deliveries_count: f.balls,
      session_type: f.type,
      notes: f.notes.trim(),
      rpe: f.rpe,
      spells: f.spells,
      max_spell_balls: f.longestSpell,
      intensity: f.intensity === "none" ? null : f.intensity,
      soreness_lumbar: f.soreness,
      pain_when_bowling: f.pain === "yes",
    };
    try {
      const res = await log.mutateAsync(body);
      const id = res.entry.id;
      setF(fresh());
      toast({
        title: `Logged ${body.deliveries_count} balls for ${formatDate(body.log_date)}`,
        description: [
          hasLogThatDay ? `${loggedThatDay + body.deliveries_count} balls on that day in total.` : null,
          body.pain_when_bowling ? "Pain noted. Workload tips are paused." : null,
        ]
          .filter(Boolean)
          .join(" ") || undefined,
        tone: "success",
        action: {
          label: "Undo",
          onClick: () =>
            undo.mutate(id, {
              onSuccess: () => toast({ title: "Log removed" }),
              onError: (e) => toast({ title: "Could not undo", description: errorMessage(e), tone: "error" }),
            }),
        },
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const optionalCount = [f.spells, f.longestSpell, f.rpe, f.soreness].filter((v) => v !== null).length + (f.intensity !== "none" ? 1 : 0) + (f.notes.trim() ? 1 : 0);

  return (
    <div ref={ref} id="log" className="scroll-mt-24">
      <Card as="section" aria-labelledby="log-title">
        <h2 id="log-title" className="text-title text-ink-1">
          Log a day
        </h2>
        <p className="mt-1 text-sm text-ink-3">The balls you bowled, filmed or not. A day without bowling counts as rest.</p>
        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Input label="Date" type="date" value={f.date} max={today} onChange={(e) => setF((p) => ({ ...p, date: e.target.value || today, ballsTouched: false }))} required />
            <NumberStepper label="Balls bowled" value={f.balls} allowEmpty min={0} max={500} onChange={(v) => setF((p) => ({ ...p, balls: v, ballsTouched: true }))} />
          </div>
          {!f.ballsTouched && filmed > 0 ? (
            <p className="-mt-2 text-caption text-ink-3">
              Filled in from {filmed} ball{filmed > 1 ? "s" : ""} filmed on this day. Change it if you bowled more.
            </p>
          ) : null}
          <Segmented<SessionType>
            label="Kind of session"
            value={f.type}
            onChange={(v) => set("type", v)}
            block
            options={[
              { value: "net", label: "Nets" },
              { value: "match", label: "Match" },
              { value: "training", label: "Training" },
            ]}
          />
          <RadioGroup<"no" | "yes">
            label="Any pain when bowling?"
            inline
            value={f.pain}
            onChange={(v) => set("pain", v)}
            options={[
              { value: "no", label: "No" },
              { value: "yes", label: "Yes" },
            ]}
          />
          {f.pain === "yes" ? (
            <div role="status" className="flex gap-3 rounded-control border border-ink-1 p-3 text-sm text-ink-1">
              <HeartPulse size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden />
              <p>{referralText ?? PAIN_REFERRAL_FALLBACK}</p>
            </div>
          ) : null}
          <Disclosure label={optionalCount ? `More details (${optionalCount} filled in)` : "More details (optional)"}>
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <NumberStepper label="Spells" value={f.spells} allowEmpty min={0} max={20} onChange={(v) => set("spells", v)} />
                <NumberStepper label="Longest spell (balls)" value={f.longestSpell} allowEmpty min={0} max={300} onChange={(v) => set("longestSpell", v)} />
              </div>
              <Segmented<Intensity>
                label="Intensity"
                value={f.intensity}
                onChange={(v) => set("intensity", v)}
                block
                size="sm"
                options={[
                  { value: "none", label: "Not given" },
                  { value: "light", label: "Light" },
                  { value: "medium", label: "Medium" },
                  { value: "hard", label: "Hard" },
                ]}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <NumberStepper label="Effort" value={f.rpe} allowEmpty min={1} max={10} onChange={(v) => set("rpe", v)} hint="1 easy, 10 flat out." />
                <NumberStepper label="Low-back soreness" value={f.soreness} allowEmpty min={0} max={10} onChange={(v) => set("soreness", v)} hint="0 none, 10 worst." />
              </div>
              <Textarea label="Notes" value={f.notes} maxLength={2000} rows={2} onChange={(e) => set("notes", e.target.value)} />
            </div>
          </Disclosure>
          {hasLogThatDay ? (
            <p className="text-sm text-ink-2">
              This day already has {loggedThatDay} {loggedThatDay === 1 ? "ball" : "balls"} logged. Saving adds another entry.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-ink-1">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="primary" block loading={log.isPending}>
            Log this day
          </Button>
        </form>
      </Card>
    </div>
  );
});
