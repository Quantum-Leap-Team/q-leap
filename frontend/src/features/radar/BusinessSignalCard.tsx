import { Link } from "react-router-dom";
import { ImpactTag } from "../../components/Widgets/Badges";
import type { ScoredEventItem } from "../../types/api";
import { unent } from "../../utils/format";

export function BusinessSignalCard({ company, item, pending, failed, retry }: {
  company: string;
  item?: ScoredEventItem;
  pending?: boolean;
  failed: boolean;
  retry: () => void;
}) {
  const signal = item?.business_signal;
  return (
    <section className="hero__card promo home-signal" aria-labelledby="home-signal-title">
      <h3 id="home-signal-title">Бизнес-радар</h3>
      <div className="home-signal__meta small">
        <span>{company}</span>
        {item && signal && <ImpactTag impact={signal.impact} />}
        {item?.event.is_synthetic && <span className="demo-tag">Демо</span>}
      </div>
      {failed ? (
        <p role="status">Сигнал не загрузился. <button type="button" className="linklike" onClick={retry}>Повторить</button></p>
      ) : pending ? (
        <p role="status">Подбираем главный сигнал…</p>
      ) : (
        <p className="home-signal__headline">
          {signal ? unent(signal.headline) : "За этот период значимых персональных сигналов нет"}
        </p>
      )}
      <div className="home-signal__actions">
        {item && signal && <Link className="btn btn--small" to={`/event/${item.event.id}`}>Открыть разбор</Link>}
        <Link to="/radar">Вся лента</Link>
        {item && signal && <Link to={`/radar?ask=${encodeURIComponent(item.event.id)}`}>Уточнить у AI</Link>}
      </div>
    </section>
  );
}
