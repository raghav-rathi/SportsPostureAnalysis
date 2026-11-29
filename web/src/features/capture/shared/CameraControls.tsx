import type { ReactNode } from "react";
import { Camera, CameraOff } from "lucide-react";
import { Button, Select } from "../../../ui";
import type { CameraFailure, CameraStatus } from "./useCamera";

/** The idle and error face of a camera stage: what happens, then one Start button. */
export function CameraStart({ status, failure, onStart, title, body, extra }: { status: CameraStatus; failure: CameraFailure | null; onStart: () => void; title: string; body: ReactNode; extra?: ReactNode }) {
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-sheet border border-line-1 bg-surface-1 px-6 py-10 text-center max-md:aspect-auto max-md:min-h-[360px]">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-surface-3 text-ink-2">
        {failure ? <CameraOff size={28} strokeWidth={1.75} aria-hidden /> : <Camera size={28} strokeWidth={1.75} aria-hidden />}
      </div>
      <div className="max-w-[52ch]">
        <h2 className="text-title text-ink-1">{failure ? failure.reason : title}</h2>
        <div className="mt-1 text-base text-ink-2">{failure ? failure.fix : body}</div>
      </div>
      <Button variant="primary" size="lg" icon={<Camera size={18} strokeWidth={1.75} />} loading={status === "starting"} onClick={onStart}>
        {failure ? "Try again" : "Start camera"}
      </Button>
      {extra}
    </div>
  );
}

export function CameraPicker({ devices, deviceId, onChange, disabled }: { devices: MediaDeviceInfo[]; deviceId: string | null; onChange: (id: string) => void; disabled?: boolean }) {
  if (devices.length < 2) return null;
  return (
    <Select
      label="Camera"
      value={deviceId ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      options={devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Camera ${i + 1}` }))}
    />
  );
}
