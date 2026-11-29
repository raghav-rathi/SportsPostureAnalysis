import { forwardRef, useEffect, useMemo, useState } from "react";
import { HeartPulse } from "lucide-react";
import { errorMessage } from "../../lib/api";
import { formatDate, isoLocalDate } from "../../lib/format";
import { useDeleteWorkload, useLibrary, useLogWorkload } from "../../lib/queries";
import type { WorkloadLogRequest } from "../../lib/types";
import { Button, Card, CardHeader, Input, NumberStepper, RadioGroup, Segmented, Textarea, toast } from "../../ui";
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
 * The workload logger (spec 7.8). One press logs the day; the Undo toast replaces a two-step armed button.
 * RPE and soreness are optional and sent as null. A "yes" to pain shows the referral text at once.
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
        description: body.pain_when_bowling ? "Pain noted. Workload tips are paused." : undefined,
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

  return (
    <div ref={ref} id="log" className="scroll-mt-24">
    <Card as="section" aria-labelledby="log-title">
      <CardHeader level={2} title={<span id="log-title">Log a day</span>} subtitle="Counts first. Everything marked optional can stay blank." />
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input label="Date" type="date" value={f.date} max={today} onChange={(e) => setF((p) => ({ ...p, date: e.target.value || today, ballsTouched: false }))} required />
        <NumberStepper
          label="Balls bowled"
          value={f.balls}
          allowEmpty
          min={0}
          max={500}
          onChange={(v) => setF((p) => ({ ...p, balls: v, ballsTouched: true }))}
          hint={
            !f.ballsTouched && filmed > 0
              ? `Filled in from ${filmed} ball${filmed > 1 ? "s" : ""} filmed on this day. Change it if you bowled more.`
              : "Include balls you did not film."
          }
        />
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <NumberStepper label="Spells" value={f.spells} allowEmpty min={0} max={20} onChange={(v) => set("spells", v)} hint="Optional" />
          <NumberStepper label="Longest spell (balls)" value={f.longestSpell} allowEmpty min={0} max={300} onChange={(v) => set("longestSpell", v)} hint="Optional" />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink-2">Intensity (optional)</span>
          <Segmented<Intensity>
            label="Intensity (optional)"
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
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <NumberStepper label="Effort" value={f.rpe} allowEmpty min={1} max={10} onChange={(v) => set("rpe", v)} hint="Optional. 1 easy, 10 flat out." />
          <NumberStepper label="Low-back soreness" value={f.soreness} allowEmpty min={0} max={10} onChange={(v) => set("soreness", v)} hint="Optional. 0 none, 10 worst." />
        </div>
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
          <div role="status" className="flex gap-3 rounded-control border border-warning/40 bg-warning/5 p-3 text-sm text-ink-1">
            <HeartPulse size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden />
            <p>{referralText ?? PAIN_REFERRAL_FALLBACK}</p>
          </div>
        ) : null}
        <Textarea label="Notes (optional)" value={f.notes} maxLength={2000} rows={2} onChange={(e) => set("notes", e.target.value)} />
        {error ? (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="lg" block loading={log.isPending}>
          Log this day
        </Button>
      </form>
    </Card>
    </div>
  );
});
