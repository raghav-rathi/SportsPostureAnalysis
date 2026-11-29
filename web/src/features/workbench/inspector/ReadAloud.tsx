/** Read aloud (spec 8.4.1, kept in v7): speaks a block of review text with the browser's speech synthesis. */
import { useEffect, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { IconButton, Tooltip } from "../../../ui";

/** Units and signs as words, so the voice says "degrees" rather than reading the symbol. */
export function spoken(s: string): string {
  return s
    .replace(/°\/s/g, " degrees per second")
    .replace(/°/g, " degrees")
    .replace(/km\/h/g, "kilometres per hour")
    .replace(/m\/s/g, "metres per second")
    .replace(/(\d) ms\b/g, "$1 milliseconds")
    .replace(/(\d) m\b/g, "$1 metres")
    .replace(/(\d) cm\b/g, "$1 centimetres")
    .replace(/%/g, " percent")
    .replace(/-(\d)/g, "minus $1");
}

export function ReadAloud({ text }: { text: string }) {
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  const [speaking, setSpeaking] = useState(false);
  useEffect(
    () => () => {
      if (supported) window.speechSynthesis.cancel();
    },
    [supported]
  );
  // A new step stops the old one mid-sentence.
  useEffect(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, [text, supported]);
  if (!supported) return null;
  const toggle = () => {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(spoken(text));
    u.lang = "en-GB";
    u.rate = 0.95;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  };
  const label = speaking ? "Stop reading" : "Read aloud";
  return (
    <Tooltip content={label}>
      <IconButton
        size="sm"
        aria-label={label}
        aria-pressed={speaking}
        onClick={toggle}
        icon={speaking ? <VolumeX size={16} strokeWidth={1.5} /> : <Volume2 size={16} strokeWidth={1.5} />}
      />
    </Tooltip>
  );
}
