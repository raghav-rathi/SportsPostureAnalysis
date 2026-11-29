import { useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../lib/api";
import { setCurrentBowlerId } from "../lib/bowler";
import { useCreateBowler } from "../lib/queries";
import type { BowlingArm } from "../lib/types";
import { AGE_BANDS, AGE_BAND_LABEL } from "../lib/vocabulary";
import { Button, Dialog, Input, RadioGroup, Select, toast } from "../ui";

export interface AddBowlerDialogProps {
  open: boolean;
  onClose: () => void;
}

/** Create a bowler (name, arm, age band, optional height) and make them current. */
export function AddBowlerDialog({ open, onClose }: AddBowlerDialogProps) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [arm, setArm] = useState<BowlingArm>("right");
  const [ageBand, setAgeBand] = useState<string>("adult");
  const [height, setHeight] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = useCreateBowler();

  const heightM = height.trim() === "" ? null : Number(height) / 100;
  const heightInvalid = heightM !== null && (!Number.isFinite(heightM) || heightM < 1 || heightM > 2.3);

  const reset = () => {
    setName("");
    setArm("right");
    setAgeBand("adult");
    setHeight("");
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || heightInvalid) return;
    setError(null);
    try {
      const res = await create.mutateAsync({ name: name.trim(), bowling_arm: arm, age_band: ageBand, height_m: heightM });
      setCurrentBowlerId(res.bowler.id);
      toast({ title: `${res.bowler.name} added`, tone: "success" });
      reset();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add a bowler"
      description="Used to scope balls, progress and workload. Nothing leaves this computer."
      initialFocus={nameRef}
      dismissOnOutside={false}
      size="sm"
    >
      <form id="add-bowler" onSubmit={submit} className="flex flex-col gap-4">
        <Input ref={nameRef} label="Name" required value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={120} />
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
        <Select
          label="Age band"
          hint="Sets which workload guidance applies (ECB and Cricket Australia junior rules)."
          value={ageBand}
          onChange={(e) => setAgeBand(e.target.value)}
          options={AGE_BANDS.map((b) => ({ value: b, label: AGE_BAND_LABEL[b] }))}
        />
        <Input
          label="Height (optional)"
          hint="In cm. Lets stride and release height show as a share of height."
          inputMode="decimal"
          value={height}
          onChange={(e) => setHeight(e.target.value)}
          error={heightInvalid ? "Enter a height between 100 and 230 cm, or leave it empty." : undefined}
          trailing={<span className="pr-3 text-sm">cm</span>}
        />
        {error ? (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" loading={create.isPending} disabled={!name.trim() || heightInvalid}>
            Add bowler
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
