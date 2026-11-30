// Studio v7 "Paper" design system (docs/studio_v7_design.md section 3). Import from "ui" in features; see README.md.

export { cx } from "./cx";
export { setRef } from "./refs";
export * from "./tokens";

// Actions
export { Button, LinkButton, buttonClass, type ButtonProps, type LinkButtonProps, type ButtonVariant, type ButtonSize } from "./Button";
export { IconButton, IconLink, iconButtonClass, type IconButtonProps, type IconLinkProps } from "./IconButton";
export { Segmented, type SegmentedOption } from "./Segmented";
export { Toggle } from "./Toggle";
export { Switch } from "./Switch";

// Inputs
export { FieldShell, FieldMessage, controlClass, fieldLabelClass, type LabelStyle } from "./Field";
export { Input } from "./Input";
export { Textarea } from "./Textarea";
export { Select, type SelectOption } from "./Select";
export { Combobox, type ComboboxOption } from "./Combobox";
export { Slider } from "./Slider";
export { NumberStepper } from "./NumberStepper";
export { Checkbox } from "./Checkbox";
export { RadioGroup, type RadioOption } from "./Radio";

// Containers
export { Card, CardHeader } from "./Card";
export { Section } from "./Section";
export { Tabs, tabPanelProps, type TabItem } from "./Tabs";
export { Accordion, type AccordionItem } from "./Accordion";
export { Disclosure } from "./Disclosure";

// Page structure
export { Eyebrow } from "./Eyebrow";
export { PageHeader, PageTabs, type PageTab } from "./PageHeader";
export { Steps, type StepItem } from "./Steps";
export { Terminal, type TerminalLine, type TerminalLineState } from "./Terminal";
export { Triangle, type TriangleDirection } from "./Triangle";
export { APP_NAME, Logo, drawLogo, type LogoProps } from "./Logo";

// Overlays (one layer manager)
export { useLayer, usePresence, useFocusTrap, focusableIn, type DismissReason } from "./overlay/layers";
export { useAnchoredPosition, type Placement } from "./overlay/position";
export { Popover, type TriggerProps } from "./overlay/Popover";
export { Menu, type MenuItem } from "./overlay/Menu";
export { Tooltip } from "./overlay/Tooltip";
export { Dialog } from "./overlay/Dialog";
export { Sheet, type SheetSide } from "./overlay/Sheet";

// Feedback
export { toast, dismissToast, useToast, ToastViewport, type ToastOptions, type ToastAction, type ToastTone } from "./Toast";
export { Skeleton } from "./Skeleton";
export { Spinner } from "./Spinner";
export { ProgressBar } from "./ProgressBar";
export { EmptyState } from "./EmptyState";
export { ErrorState } from "./ErrorState";

// Identity
export { Avatar, initials } from "./Avatar";
export { ArmBadge } from "./ArmBadge";
export { Kbd } from "./Kbd";
export { Tag, type TagTone } from "./Tag";

// Data honesty primitives (spec 6.4, 9)
export { MetricValue, type MetricLike, type MetricValueProps } from "./honesty/MetricValue";
export { IntervalBar, type IntervalBarReference } from "./honesty/IntervalBar";
export { StatusBadge, STATUS_STYLE } from "./honesty/StatusBadge";
export { ViewQuality, VIEW_QUALITY_LEGEND } from "./honesty/ViewQuality";
export { Refusal } from "./honesty/Refusal";
export { ChangeBadge, CHANGE_RULE } from "./honesty/ChangeBadge";

// Charts (SVG on d3-scale and d3-shape)
export { ChartFrame, ChartTooltip, type ChartContext, type ChartEvent } from "./charts/ChartFrame";
export { TimeSeries, type TimeSeriesLine, type TimePoint } from "./charts/TimeSeries";
export { IntervalDots, type IntervalDot } from "./charts/IntervalDots";
export { SmallMultiples, type SmallMultiplePanel } from "./charts/SmallMultiples";
export { ScatterEllipse, type ScatterPoint, type Ellipse } from "./charts/ScatterEllipse";
export { PitchMap, PITCH, type PitchMapPoint } from "./charts/PitchMap";
export { StackedPhaseBar, type Phase, type PhaseReference } from "./charts/StackedPhaseBar";
export { KinematicLanes, type KinematicLane } from "./charts/KinematicLanes";
export { Legend } from "./charts/Legend";
export { seriesColour, seriesDashes, extent, type SeriesColour } from "./charts/series";
export { useMeasure } from "./charts/useMeasure";
