/** Per-bowler settings: profile, default pitch length and share privacy (PATCH /api/bowlers/{id}). */
import { useEffect, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { AddBowlerDialog } from "../../app/AddBowlerDialog";
import { errorMessage } from "../../lib/api";
import { useBowler, useUpdateBowler } from "../../lib/queries";
import { setJuniorBests, useJuniorBests } from "../../lib/prefs";
import type { BowlerPatchRequest, BowlerProfile, BowlingArm } from "../../lib/types";
import { AGE_BANDS, AGE_BAND_LABEL } from "../../lib/vocabulary";
import { Button, ErrorState, Input, RadioGroup, Select, Skeleton, Switch, cx, toast } from "../../ui";
import { SettingsCard } from "./SettingsCard";

function NeedBowler() {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-base text-ink-2">Add a bowler first. Their profile, pitch and privacy choices show here.</p>
      <Button onClick={() => setAdding(true)}>Add a bowler</Button>
      <AddBowlerDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

export function ProfileSection({ bowlerId }: { bowlerId: string | null }) {
  const q = useBowler(bowlerId);
  if (!bowlerId) return <SettingsCard title="Profile"><NeedBowler /></SettingsCard>;
  return (
    <SettingsCard title="Profile" description="Used for workload guidance, stride as a share of height and the arm convention on every chart.">
      {q.isLoading ? <Skeleton lines={5} /> : q.isError || !q.data ? <ErrorState error={q.error} onRetry={() => q.refetch()} compact /> : <ProfileForm profile={q.data} />}
    </SettingsCard>
  );
}

function ProfileForm({ profile }: { profile: BowlerProfile }) {
  const update = useUpdateBowler(profile.id);
  const [name, setName] = useState(profile.name);
  const [arm, setArm] = useState<BowlingArm>(profile.bowling_arm);
  const [ageBand, setAgeBand] = useState(profile.age_band);
  const [height, setHeight] = useState(profile.height_m ? String(Math.round(profile.height_m * 100)) : "");
  const [growth, setGrowth] = useState(profile.growth_spurt);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(profile.name);
    setArm(profile.bowling_arm);
    setAgeBand(profile.age_band);
    setHeight(profile.height_m ? String(Math.round(profile.height_m * 100)) : "");
    setGrowth(profile.growth_spurt);
  }, [profile]);

  const heightM = height.trim() === "" ? null : Number(height) / 100;
  const heightInvalid = heightM !== null && (!Number.isFinite(heightM) || heightM < 0.9 || heightM > 2.3);
  const patch: BowlerPatchRequest = {};
  if (name.trim() !== profile.name) patch.name = name.trim();
  if (arm !== profile.bowling_arm) patch.bowling_arm = arm;
  if (ageBand !== profile.age_band) patch.age_band = ageBand;
  // Compared in whole centimetres, as shown, so a stored 1.755 m does not start the form dirty.
  if (!heightInvalid && (heightM === null ? profile.height_m !== null : profile.height_m === null || Math.round(heightM * 100) !== Math.round(profile.height_m * 100)))
    patch.height_m = heightM;
  if (growth !== profile.growth_spurt) patch.growth_spurt = growth;
  const dirty = Object.keys(patch).length > 0;
  const bandOptions: Array<{ value: string; label: string }> = AGE_BANDS.map((b) => ({ value: b, label: AGE_BAND_LABEL[b] }));
  if (!AGE_BANDS.includes(profile.age_band as (typeof AGE_BANDS)[number])) bandOptions.push({ value: profile.age_band, label: profile.age_band });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || heightInvalid || !dirty) return;
    setError(null);
    try {
      await update.mutateAsync(patch);
      toast({ title: "Profile saved", tone: "success" });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
      <Input label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} error={!name.trim() ? "A name is needed." : undefined} />
      <Select label="Age band" value={ageBand} onChange={(e) => setAgeBand(e.target.value)} options={bandOptions} hint="Picks the junior bowling guidance for this age group." />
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
      <Input
        label="Height (optional)"
        inputMode="decimal"
        value={height}
        onChange={(e) => setHeight(e.target.value)}
        trailing={<span className="text-sm text-ink-3">cm</span>}
        hint="Used for stride as a share of height. Leave empty to have it estimated and labelled as such."
        error={heightInvalid ? "Enter a height between 90 and 230 cm, or leave it empty." : undefined}
      />
      <div className="sm:col-span-2">
        <Switch
          checked={growth}
          onChange={setGrowth}
          label="Growing fast right now"
          description="During a growth spurt, bowling load uses the guidance for the age group below, as the England and Wales Cricket Board advises."
        />
      </div>
      {error ? <p className="text-sm text-negative sm:col-span-2">{error}</p> : null}
      <div className="flex justify-end sm:col-span-2">
        <Button type="submit" variant="primary" disabled={!dirty || heightInvalid || !name.trim()} loading={update.isPending}>
          Save profile
        </Button>
      </div>
    </form>
  );
}

const YARD = 0.9144;
const PITCHES = [22, 21, 20, 19, 18, 17, 16];

export function PitchSection({ bowlerId }: { bowlerId: string | null }) {
  const q = useBowler(bowlerId);
  const update = useUpdateBowler(bowlerId ?? "");
  if (!bowlerId) return <SettingsCard title="Pitch length"><NeedBowler /></SettingsCard>;
  const current = q.data?.pitch_length_m ?? null;
  const yards = current ? Math.round(current / YARD) : null;
  const choose = (y: number) => {
    const m = y === 22 ? 20.12 : Math.round(y * YARD * 100) / 100;
    update.mutate(
      { pitch_length_m: m },
      {
        onSuccess: () => toast({ title: `Default pitch set to ${y} yards`, tone: "success" }),
        onError: (err) => toast({ title: "Could not save the pitch length", description: errorMessage(err), tone: "error" }),
      }
    );
  };
  return (
    <SettingsCard
      title="Pitch length"
      description="Stump to stump. Junior cricket often plays on shorter pitches; the right length keeps speed, length and line honest. Each upload can still override it."
    >
      {q.isLoading ? (
        <Skeleton lines={2} />
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7" role="radiogroup" aria-label="Default pitch length">
          {PITCHES.map((y) => {
            const on = yards === y;
            return (
              <button
                key={y}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={update.isPending}
                onClick={() => choose(y)}
                className={cx(
                  "flex min-h-target flex-col items-start rounded-control border px-3 py-2 text-left transition-colors duration-fast ease-std",
                  on ? "border-accent-line bg-accent-soft" : "border-line-2 hover:border-line-3"
                )}
              >
                <span className="flex w-full items-center justify-between text-base font-medium text-ink-1 tabular">
                  {y} yd
                  {on ? <Check size={14} strokeWidth={2.5} className="text-accent-line" aria-hidden /> : null}
                </span>
                <span className="text-caption text-ink-3 tabular">{(y === 22 ? 20.12 : y * YARD).toFixed(2)} m{y === 22 ? ", full size" : ""}</span>
              </button>
            );
          })}
        </div>
      )}
    </SettingsCard>
  );
}

const JUNIOR_BANDS: Record<string, true> = { u11: true, u13: true, u15: true };

export function PrivacySection({ bowlerId }: { bowlerId: string | null }) {
  const q = useBowler(bowlerId);
  const update = useUpdateBowler(bowlerId ?? "");
  const juniorBests = useJuniorBests();
  const junior = q.data ? !!JUNIOR_BANDS[q.data.age_band.toLowerCase()] : false;
  return (
    <SettingsCard title="Privacy" description="Everything stays on this computer. These choices change what a shared card or link shows.">
      <div className="flex flex-col gap-4">
        {bowlerId ? (
          q.isLoading ? (
            <Skeleton lines={2} />
          ) : (
            <Switch
              checked={q.data?.hide_name_on_share ?? true}
              disabled={update.isPending}
              onChange={(v) =>
                update.mutate(
                  { hide_name_on_share: v },
                  {
                    onSuccess: () => toast({ title: v ? "Names hidden on shares" : "Names shown on shares", tone: "success" }),
                    onError: (err) => toast({ title: "Could not save", description: errorMessage(err), tone: "error" }),
                  }
                )
              }
              label={`Hide ${q.data?.name ?? "this bowler"}'s name on shares`}
              description={junior ? "On by default for juniors. Share cards and links show the age band and arm only." : "Share cards and links show the age band and arm only."}
            />
          )
        ) : null}
        <Switch
          checked={juniorBests}
          onChange={setJuniorBests}
          label="Show personal bests for under-16 bowlers"
          description="Off by default. Speed history stays visible as plain data with ranges either way."
        />
      </div>
    </SettingsCard>
  );
}
