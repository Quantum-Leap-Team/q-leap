import type { ReactNode } from "react";

export function DataTable({ children }: { children: ReactNode }) {
  return (
    <div className="table-scroll" tabIndex={0}>
      <table className="t">{children}</table>
    </div>
  );
}
