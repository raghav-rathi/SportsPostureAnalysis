import { usePageMeta } from "../../app/pageMeta";
import { SETTINGS_SECTIONS, href, useQueryParam, type SettingsSection } from "../../app/router";
import { useCurrentBowler } from "../../lib/bowler";
import { Select, cx } from "../../ui";
import { AboutSection, AppearanceSection, EngineSection, UnitsSection } from "./AppSections";
import { DataSection, DeletedSection } from "./DataSections";
import { PitchSection, PrivacySection, ProfileSection } from "./ProfileSections";

const LABEL: Record<SettingsSection, string> = {
  profile: "Profile",
  pitch: "Pitch length",
  units: "Units",
  appearance: "Research view",
  privacy: "Privacy",
  data: "Data",
  deleted: "Recently deleted",
  engine: "Engine",
  about: "About",
};

const GROUPS: Array<{ title: string; items: SettingsSection[] }> = [
  { title: "Bowler", items: ["profile", "pitch", "privacy"] },
  { title: "This device", items: ["units", "appearance"] },
  { title: "Data", items: ["data", "deleted"] },
  { title: "Studio", items: ["engine", "about"] },
];

export default function SettingsPage() {
  const [section, setSection] = useQueryParam<SettingsSection>("section", "profile", SETTINGS_SECTIONS);
  const { bowler, bowlerId } = useCurrentBowler();
  usePageMeta({ title: "Settings", description: "Your bowler's profile, this device and your data.", documentTitle: `${LABEL[section]} settings` });

  return (
    <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Settings sections" className="hidden lg:block">
        <div className="sticky top-20 flex flex-col gap-5">
          {GROUPS.map((g) => (
            <div key={g.title}>
              <div className="mb-1 px-3 text-label text-ink-3">{g.title}</div>
              <ul className="flex flex-col">
                {g.items.map((s) => (
                  <li key={s}>
                    <a
                      href={href.settings(s)}
                      aria-current={section === s ? "page" : undefined}
                      className={cx(
                        "flex min-h-9 items-center rounded-control px-3 text-base transition-colors duration-fast ease-std",
                        section === s ? "bg-surface-4 text-ink-1" : "text-ink-3 hover:bg-accent-soft hover:text-ink-1"
                      )}
                    >
                      {LABEL[s]}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      <div className="lg:hidden">
        <Select label="Settings section" hideLabel value={section} onChange={(e) => setSection(e.target.value as SettingsSection, { replace: false })} options={SETTINGS_SECTIONS.map((s) => ({ value: s, label: LABEL[s] }))} />
      </div>

      <div className="flex min-w-0 max-w-3xl flex-col gap-4">
        {bowler && (section === "profile" || section === "pitch" || section === "privacy" || section === "data") ? (
          <p className="text-sm text-ink-3">
            For <span className="font-medium text-ink-1">{bowler.name}</span>. Switch bowler in the top bar.
          </p>
        ) : null}
        {section === "profile" ? <ProfileSection bowlerId={bowlerId} /> : null}
        {section === "pitch" ? <PitchSection bowlerId={bowlerId} /> : null}
        {section === "units" ? <UnitsSection /> : null}
        {section === "appearance" ? <AppearanceSection /> : null}
        {section === "privacy" ? <PrivacySection bowlerId={bowlerId} /> : null}
        {section === "data" ? <DataSection bowler={bowler} /> : null}
        {section === "deleted" ? <DeletedSection /> : null}
        {section === "engine" ? <EngineSection /> : null}
        {section === "about" ? <AboutSection /> : null}
      </div>
    </div>
  );
}
