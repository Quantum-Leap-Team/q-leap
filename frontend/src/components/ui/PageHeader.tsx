import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  status?: ReactNode;
}

export function PageHeader({ title, description, actions, status }: PageHeaderProps) {
  return (
    <header className="page-head">
      <div className="page-head__copy">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
        {status}
      </div>
      {actions && <div className="page-head__btns">{actions}</div>}
    </header>
  );
}
