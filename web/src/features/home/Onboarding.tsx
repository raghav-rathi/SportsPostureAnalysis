import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, Upload } from "lucide-react";
import { href } from "../../app/router";
import { errorMessage } from "../../lib/api";
import { setCurrentBowlerId } from "../../lib/bowler";
import { useCreateBowler } from "../../lib/queries";
import type { BowlingArm } from "../../lib/types";
import { AGE_BANDS, AGE_BAND_LABEL } from "../../lib/vocabulary";
import { Button, Input, LinkButton, RadioGroup, Select, cx } from "../../ui";
import { SamplesRow } from "./homeCards";
import { SetupDiagram, type SetupKind } from "./SetupDiagram";

const STEPS = ["Add the bowler", "How to film", "First ball"];

const SETUPS: Array<{ kind: SetupKind; title: string; body: string; unlocks: string; section: "side_on" | "behind" | "dual" }> = [
  {
    kind: "side_on",
    title: "Side-on",
    body: "Phone on a tripod level with the popping crease, about 10 metres square of the pitch, at hip height. 120 fps or more if the phone has slow motion.",
    unlocks: "Front knee, trunk lean, stride, run-up speed and timing.",
    section: "side_on",
  },
  {
    kind: "behind",
    title: "Behind the bowler",
    body: "Phone in line with middle stump, behind the bowler's stumps, with both sets of stumps in view. 60 fps or more.",
    unlocks: "Arm angle at release, release side, line and length, and ball speed once you mark the bounce.",
    section: "behind",
  },
  {
    kind: "both",
    title: "Both, with two phones",
    body: "One phone side-on and one behind, filming the same ball. The studio syncs them and fuses the two views in 3D.",
    unlocks: "Everything from both views, with tighter ranges where the views agree.",
    section: "dual",
  },
];

/** Three steps: create the bowler, learn the two setups, then upload or explore samples. */
export function Onboarding({ step, onStep, onDone }: { step: number; onStep: (s: number) => void; onDone: (explored: boolean) => void }) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 py-2 md:py-6">
      <div className="flex flex-col gap-3">
        <div className="text-label text-accent-line">Welcome</div>
        <h2 className="text-headline text-ink-1 md:text-display">Set up in three short steps</h2>
        <p className="max-w-[60ch] text-base text-ink-2">
          Everything stays on this computer. No account, no limits on balls, and every number comes with its range.
        </p>
      </div>

      <ol className="grid grid-cols-3 gap-2" aria-label="Setup progress">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const done = n < step;
          const active = n === step;
          return (
            <li key={label} aria-current={active ? "step" : undefined} className="flex flex-col gap-2">
              <span className={cx("h-1 rounded-full transition-colors duration-base ease-std", done || active ? "bg-accent" : "bg-line-2")} />
              <span className={cx("flex items-center gap-1.5 text-sm", active ? "text-ink-1" : "text-ink-3")}>
                {done ? <Check size={14} strokeWidth={2.5} className="text-accent-line" aria-hidden /> : <span className="tabular">{n}.</span>}
                <span className="truncate">{label}</span>
              </span>
            </li>
          );
        })}
      </ol>

      {step === 1 ? <CreateBowlerStep onCreated={() => onStep(2)} /> : null}
      {step === 2 ? <FilmStep onNext={() => onStep(3)} onBack={() => onStep(1)} /> : null}
      {step === 3 ? <FirstBallStep onBack={() => onStep(2)} onDone={onDone} /> : null}
    </div>
  );
}

function CreateBowlerStep({ onCreated }: { onCreated: () => void }) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [arm, setArm] = useState<BowlingArm>("right");
  const [ageBand, setAgeBand] = useState("u15");
  const [height, setHeight] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = useCreateBowler();
  const heightM = height.trim() === "" ? null : Number(height) / 100;
  const heightInvalid = heightM !== null && (!Number.isFinite(heightM) || heightM < 0.9 || heightM > 2.3);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Add a name so balls and workload are kept under the right bowler.");
      nameRef.current?.focus();
      return;
    }
    if (heightInvalid) return;
    setError(null);
    try {
      const res = await create.mutateAsync({ name: name.trim(), bowling_arm: arm, age_band: ageBand, height_m: heightM });
      setCurrentBowlerId(res.bowler.id);
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="card-surface grid gap-6 p-5 md:grid-cols-[1fr_1fr] md:p-8" noValidate>
      <div className="flex flex-col gap-2">
        <h3 className="text-title text-ink-1">Who is bowling?</h3>
        <p className="text-base text-ink-2">
          The age band picks which workload guidance applies (ECB and Cricket Australia junior rules). Height is optional; it turns stride length into a share of height.
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <Input ref={nameRef} label="Name" autoFocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={120} error={error && !name.trim() ? error : undefined} />
        <RadioGroup
          label="Bowling arm"
          inline
          value={arm}
          onChange={setArm}
          options={[
            { value: "right", label: "Right-arm" },
            { value: "left", label: "Left-arm" },
          ]}
        />
        <Select label="Age band" value={ageBand} onChange={(e) => setAgeBand(e.target.value)} options={AGE_BANDS.map((b) => ({ value: b, label: AGE_BAND_LABEL[b] }))} />
        <Input
          label="Height (optional)"
          inputMode="decimal"
          trailing={<span className="text-sm text-ink-3">cm</span>}
          value={height}
          onChange={(e) => setHeight(e.target.value)}
          error={heightInvalid ? "Enter a height between 90 and 230 cm, or leave it empty." : undefined}
        />
        {error && name.trim() ? <p className="text-sm text-negative">{error}</p> : null}
        <div className="flex justify-end pt-2">
          <Button type="submit" variant="primary" size="lg" loading={create.isPending} iconAfter={<ArrowRight size={18} strokeWidth={2} />}>
            Add bowler
          </Button>
        </div>
      </div>
    </form>
  );
}

function FilmStep({ onNext, onBack }: { onNext: () => void; onBack: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h3 className="text-title text-ink-1">Two phone positions cover almost everything</h3>
        <p className="mt-1 text-base text-ink-2">Lock the phone on a tripod, keep the whole bowler and both creases in frame, and do not zoom or pan during the ball.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {SETUPS.map((s) => (
          <article key={s.kind} className="card-surface flex flex-col overflow-hidden">
            <SetupDiagram kind={s.kind} className="block h-auto w-full" />
            <div className="flex flex-1 flex-col gap-2 p-5">
              <h4 className="text-lg text-ink-1">{s.title}</h4>
              <p className="text-base text-ink-2">{s.body}</p>
              <p className="text-sm text-ink-3">
                <span className="font-medium text-ink-2">Unlocks: </span>
                {s.unlocks}
              </p>
              <a href={href.filmGuide(s.section)} className="mt-auto pt-2 text-sm font-medium text-accent-line hover:underline">
                Full guide for this setup
              </a>
            </div>
          </article>
        ))}
      </div>
      <div className="flex justify-between gap-3">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" size="lg" onClick={onNext} iconAfter={<ArrowRight size={18} strokeWidth={2} />}>
          Next
        </Button>
      </div>
    </div>
  );
}

function FirstBallStep({ onBack, onDone }: { onBack: () => void; onDone: (explored: boolean) => void }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="card-surface flex flex-col items-start gap-4 p-6 md:flex-row md:items-center md:justify-between md:p-8">
        <div>
          <h3 className="text-title text-ink-1">Upload a first clip</h3>
          <p className="mt-1 max-w-[56ch] text-base text-ink-2">
            One ball per clip works best. Each clip gets a capture check first, so you know what it can and cannot measure before any number appears.
          </p>
        </div>
        <LinkButton href={href.capture({ mode: "upload" })} variant="primary" size="lg" icon={<Upload size={18} strokeWidth={2} />} onClick={() => onDone(false)}>
          Upload clips
        </LinkButton>
      </div>
      <SamplesRow title="Or explore the sample balls" description="Real and synthetic clips, already analysed. They are labelled Sample everywhere." onPick={() => onDone(true)} />
      <div className="flex justify-between gap-3">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <Button variant="secondary" onClick={() => onDone(true)}>
          Go to Home
        </Button>
      </div>
    </div>
  );
}
