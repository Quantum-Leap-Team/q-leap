import type { PortfolioEventItem } from "../../types/api";
import { IMPACT } from "../../utils/format";
import { RadarEventCard } from "../radar/RadarEventCard";

interface Props {
  item: PortfolioEventItem;
  storyExpanded?: boolean;
  onToggleStory?: () => void;
  onOpenReport: (companyId: string, eventId: string, title: string) => void;
}

export function PortfolioEventCard({
  item,
  storyExpanded = false,
  onToggleStory,
  onOpenReport,
}: Props) {
  const { event, companies } = item;
  const primaryCompany = companies[0];
  const open = (companyId: string) => onOpenReport(companyId, event.id, event.title);
  return (
    <RadarEventCard
      item={item}
      selected={false}
      isNew={false}
      storyExpanded={storyExpanded}
      onToggleStory={onToggleStory || (() => undefined)}
      onSelect={(click) => {
        if (primaryCompany && click.target instanceof Element && !click.target.closest("a, button")) {
          open(primaryCompany.id);
        }
      }}
      onOpenReport={primaryCompany ? () => open(primaryCompany.id) : undefined}
      affectedCompanies={companies.length > 0 && (
        <div className="hits" role="group" aria-label="Затронутые компании">
          {companies.map((company) => (
            <button key={company.id} type="button" className="hit" title={IMPACT[company.impact]}
              onClick={() => open(company.id)}>
              <span className={`dot dot--${company.impact}`} aria-hidden="true" />{company.label}
            </button>
          ))}
        </div>
      )}
    />
  );
}
