import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export function InsightDetail({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="ins-detail">
      <summary className="ins-detail__summary">
        <span>{title}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="ins-detail__body">{children}</div>
    </details>
  );
}
