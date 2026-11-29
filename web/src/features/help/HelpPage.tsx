import { useEffect } from "react";
import { usePageMeta } from "../../app/pageMeta";
import { HELP_SECTIONS, useQueryParam, type HelpSection } from "../../app/router";
import { Tabs } from "../../ui";
import { FaqSection, FilmingSection, HonestySection, MetricsSection, ShortcutsSection, StartSection } from "./helpSections";

/** "start" is the default tab, so it never appears in the URL and needs no router entry. */
type Section = HelpSection | "start";

const ORDER: Section[] = ["start", "filming", "metrics", "honesty", "shortcuts", "faq"];
const LABEL: Record<Section, string> = {
  start: "Getting started",
  filming: "How to film",
  metrics: "What the numbers mean",
  honesty: "How honest the numbers are",
  shortcuts: "Shortcuts",
  faq: "Questions",
};

export default function HelpPage() {
  const [section, setSection] = useQueryParam<Section>("section", "start", ["start", ...HELP_SECTIONS]);
  // On phones the tab row scrolls sideways: keep the open tab in view when the page opens on it.
  useEffect(() => {
    document.getElementById(`help-tab-${section}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [section]);
  usePageMeta({
    title: "Help",
    description: "How to film, what each number means and how far you can trust it.",
    documentTitle: `${LABEL[section]} · Help`,
  });
  return (
    <Tabs label="Help sections" idBase="help" value={section} onChange={(v) => setSection(v)} items={ORDER.map((s) => ({ value: s, label: LABEL[s] }))} panelClassName="pt-8">
      {section === "start" ? <StartSection /> : null}
      {section === "filming" ? <FilmingSection /> : null}
      {section === "metrics" ? <MetricsSection /> : null}
      {section === "honesty" ? <HonestySection /> : null}
      {section === "shortcuts" ? <ShortcutsSection /> : null}
      {section === "faq" ? <FaqSection /> : null}
    </Tabs>
  );
}
