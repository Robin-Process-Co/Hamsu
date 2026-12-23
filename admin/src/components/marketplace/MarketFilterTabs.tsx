import { tabIds } from "../../lib/admin-tabs";
import { Tabs } from "../ui/Tabs";

type Option = { value: string; label: string };

type Props = {
  /** Names the set of views for assistive technology. */
  label: string;
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  idPrefix: string;
};

/** An empty value is the "all" view; element ids need a name for it. */
const ALL = "all";
const idOf = (value: string) => value || ALL;

/**
 * Views of one list, drawn with the shared Admin tabs. The marketplace lists keep one panel
 * whose content follows the selected view, so the panel takes the id of the selected tab's
 * panel through {@link marketTabPanel}.
 */
export function MarketFilterTabs({ label, options, value, onChange, idPrefix }: Props) {
  return (
    <Tabs
      items={options.map((option) => ({ id: idOf(option.value), label: option.label }))}
      value={idOf(value)}
      onChange={(id) => onChange(options.find((option) => idOf(option.value) === id)?.value ?? "")}
      label={label}
      idBase={idPrefix}
    />
  );
}

/** Attributes of the single panel the selected tab controls. */
export function marketTabPanel(idPrefix: string, options: readonly Option[], value: string) {
  const found = options.find((option) => option.value === value) ?? options[0];
  const ids = tabIds(idPrefix, idOf(found.value));
  return { id: ids.panel, role: "tabpanel", "aria-labelledby": ids.tab } as const;
}
