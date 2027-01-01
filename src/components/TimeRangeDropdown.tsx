import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RANGES, type RangeId } from "@/lib/period";

type TimeRangeDropdownProps = {
  value: RangeId;
  onChange: (id: RangeId) => void;
  className?: string;
  /** Defaults to the full RANGES list. Pass a filtered subset to hide
   *  ranges the archive can't actually answer yet (e.g. "1Y" before the
   *  archive is a year old) — see Holders.tsx. */
  options?: typeof RANGES;
};

/**
 * Page-wide timeframe control, shown once in the sticky bar. Every section
 * reads the same period — sections themselves only display a
 * "Showing: {label}" note, so changing the period never requires scrolling.
 */
export const TimeRangeDropdown = ({ value, onChange, className, options = RANGES }: TimeRangeDropdownProps) => {
  const label = RANGES.find((r) => r.id === value)?.label ?? value;
  return (
    <Select value={value} onValueChange={(v) => onChange(v as RangeId)}>
      <SelectTrigger
        aria-label={`Time range: ${label}`}
        className={`h-8 max-xl:h-11 w-auto gap-1.5 rounded-md border-border bg-card px-2.5 text-[13px] font-medium text-foreground hover:border-border-strong focus:ring-ring ${className ?? ""}`}
      >
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id} className="text-sm">
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
