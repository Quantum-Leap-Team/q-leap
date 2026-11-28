import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface BriefDisclosureProps {
  label: string;
  children: ReactNode;
  count?: number;
  section?: boolean;
}

export function BriefDisclosure({ label, children, count, section }: BriefDisclosureProps) {
  return (
    <details className={`executive-brief__disclosure${section ? " executive-brief__section" : ""}`}>
      <summary>
        <span>{label}</span>
        {count !== undefined && <span className="executive-brief__count">{count}</span>}
        <ChevronDown className="executive-brief__chevron" size={section ? 18 : 15} aria-hidden="true" />
      </summary>
      <div className="executive-brief__disclosure-body">{children}</div>
    </details>
  );
}
