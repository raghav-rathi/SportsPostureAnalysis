import { FlaskConical, Moon, Sun, SunMoon, Contrast } from "lucide-react";
import { setResearchView, setTheme, useResearchView, useTheme, THEME_LABELS, type ThemeName } from "../lib/prefs";
import { IconButton, Menu, Segmented, Switch } from "../ui";

const THEME_ICON: Record<ThemeName, typeof Sun> = { floodlight: Moon, daylight: Sun, outdoor: Contrast };

/** Theme switcher plus the research view toggle, as a top-bar menu. */
export function DisplayMenu() {
  const theme = useTheme();
  const research = useResearchView();
  return (
    <Menu
      label="Display"
      trigger={(props) => <IconButton {...props} aria-label="Display: theme and research view" icon={<SunMoon size={18} strokeWidth={1.75} />} />}
      items={[
        { type: "label", id: "l-theme", label: "Theme" },
        ...(Object.keys(THEME_LABELS) as ThemeName[]).map((t) => {
          const Icon = THEME_ICON[t];
          return { id: t, label: THEME_LABELS[t], icon: <Icon size={16} strokeWidth={1.75} />, checked: theme === t, onSelect: () => setTheme(t) };
        }),
        { type: "separator", id: "sep" },
        {
          id: "research",
          label: "Research view",
          hint: research ? "On" : "Off",
          icon: <FlaskConical size={16} strokeWidth={1.75} />,
          checked: research,
          onSelect: () => setResearchView(!research),
        },
      ]}
    />
  );
}

/** The same controls inline, for the phone More sheet and Settings. */
export function DisplayControls() {
  const theme = useTheme();
  const research = useResearchView();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-ink-2">Theme</span>
        <Segmented
          label="Theme"
          block
          value={theme}
          onChange={setTheme}
          options={[
            { value: "floodlight", label: "Floodlight" },
            { value: "daylight", label: "Daylight" },
            { value: "outdoor", label: "Outdoor" },
          ]}
        />
      </div>
      <Switch
        label="Research view"
        description="Show acronyms, raw metric keys, sign conventions and citations."
        checked={research}
        onChange={setResearchView}
      />
    </div>
  );
}
