import { usePageMeta } from "../../app/pageMeta";
import { HELP_SECTIONS, useQueryParam, type HelpSection } from "../../app/router";
import { Tabs } from "../../ui";
import { FaqSection, FilmingSection, HonestySection, MetricsSection, ShortcutsSection } from "./helpSections";

const LABEL: Record<HelpSection, string> = {
  metrics: "Metrics",
  honesty: "Honesty",
  filming: "Filming",
  shortcuts: "Shortcuts",
  faq: "Questions",
};
const ORDER: HelpSection[] = ["metrics", "honesty", "filming", "shortcuts", "faq"];

export default function HelpPage() {
  const [section, setSection] = useQueryParam<HelpSection>("section", "metrics", HELP_SECTIONS);
  usePageMeta({ title: "Help", documentTitle: `${LABEL[section]} · Help` });
  return (
    <Tabs
      label="Help sections"
      idBase="help"
      value={section}
      onChange={(v) => setSection(v)}
      items={ORDER.map((s) => ({ value: s, label: LABEL[s] }))}
      panelClassName="pt-6"
    >
      {section === "metrics" ? <MetricsSection /> : null}
      {section === "honesty" ? <HonestySection /> : null}
      {section === "filming" ? <FilmingSection /> : null}
      {section === "shortcuts" ? <ShortcutsSection /> : null}
      {section === "faq" ? <FaqSection /> : null}
    </Tabs>
  );
}
