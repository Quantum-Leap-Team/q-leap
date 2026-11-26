import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { InsightReport } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import type { CompanyContextResponse } from "../../types/api";

export function useCalculatorInputs(companyContext?: CompanyContextResponse) {
  // What-If interactive state
  const [wiDebt, setWiDebt] = useState<number>(0);
  const [wiRate, setWiRate] = useState<number>(1);
  const [wiImp, setWiImp] = useState<number>(0);
  const [wiFx, setWiFx] = useState<number>(10);
  const [wiCov, setWiCov] = useState<number>(60);

  // Initialize What-If defaults when companyContext loads
  useEffect(() => {
    if (!companyContext?.company) return;
    const rev =
      companyContext.company.effective_revenue ?? companyContext.company.revenue ?? 0;
    const mln = (v: number) => Math.round(v / 1e6);
    const flags = (companyContext.company.profile_flags || {}) as Record<string, boolean>;
    const hasCredit =
      Boolean(flags.has_credit) ||
      (companyContext.company.products || []).some((p) =>
        /кредит|лизинг|овердрафт/i.test(p)
      );
    const hasFts =
      Boolean(flags.has_fts) || (companyContext.company.fts_countries || []).length > 0;
    const impShare = (companyContext.company.user_overrides?.import_share_pct ?? 20) / 100;
    setWiDebt(hasCredit ? Math.max(20, mln(rev * 0.15)) : 0);
    setWiImp(hasFts && impShare > 0 ? Math.max(20, mln(rev * impShare)) : 0);
  }, [companyContext]);

  return {
    wiDebt,
    setWiDebt,
    wiRate,
    setWiRate,
    wiImp,
    setWiImp,
    wiFx,
    setWiFx,
    wiCov,
    setWiCov,
  };
}

interface InsightCalculatorProps {
  insight: InsightReport;
  companyContext?: CompanyContextResponse;
  role: string;
  controls: ReturnType<typeof useCalculatorInputs>;
}

export function InsightCalculator({
  insight,
  companyContext,
  role,
  controls,
}: InsightCalculatorProps) {
  const openDrawer = useAppStore((state) => state.openDrawer);
  const {
    wiDebt,
    setWiDebt,
    wiRate,
    setWiRate,
    wiImp,
    setWiImp,
    wiFx,
    setWiFx,
    wiCov,
    setWiCov,
  } = controls;
  // What-If check
  const factorSet = new Set(
    (insight.relevance?.reasons || [])
      .filter((r) => r.type === "factor")
      .map((r) => r.factor)
  );
  const showRate = factorSet.has("key_rate") || factorSet.has("bond_market");
  const showFx =
    factorSet.has("fx_rub") || factorSet.has("fx_cny") || factorSet.has("import_costs");

  const rev = companyContext?.company?.revenue || 0;
  const rateCost = showRate ? (wiDebt * wiRate) / 100 : 0;
  const fxCost = showFx ? (wiImp * wiFx) / 100 : 0;
  const totalWiCost = rateCost + fxCost;
  const fmtWiRub = (m: number) =>
    `${m >= 0 ? "−" : "+"}${Math.abs(m).toLocaleString("ru-RU", {
      maximumFractionDigits: 1,
    })} млн ₽`;
  const wiShare = rev
    ? ` (${(((totalWiCost * 1e6) / rev) * 100).toLocaleString("ru-RU", {
        maximumFractionDigits: 1,
      })}% выручки)`
    : "";

  if (!showRate && !showFx) return null;
  const wiInner = (
    <>
      <div className="ins-wi-fields">
        {showRate && (
          <>
            <label className="ins-wi-lbl">
              <span>Долг с плавающей ставкой, млн ₽</span>
              <input
                className="alfa-input"
                type="number"
                min={0}
                step={10}
                value={wiDebt}
                onChange={(e) => setWiDebt(parseFloat(e.target.value) || 0)}
              />
            </label>
            <label className="ins-wi-lbl">
              <span>
                Сдвиг ставки:{" "}
                <b>
                  {wiRate > 0 ? "+" : ""}
                  {wiRate} п.п.
                </b>
              </span>
              <input
                type="range"
                min={-3}
                max={3}
                step={0.25}
                value={wiRate}
                onChange={(e) => setWiRate(parseFloat(e.target.value) || 0)}
              />
            </label>
          </>
        )}
        {showFx && (
          <>
            <label className="ins-wi-lbl">
              <span>Валютные закупки в год, млн ₽</span>
              <input
                className="alfa-input"
                type="number"
                min={0}
                step={10}
                value={wiImp}
                onChange={(e) => setWiImp(parseFloat(e.target.value) || 0)}
              />
            </label>
            <label className="ins-wi-lbl">
              <span>
                Сдвиг курса:{" "}
                <b>
                  {wiFx > 0 ? "+" : ""}
                  {wiFx}%
                </b>
              </span>
              <input
                type="range"
                min={-20}
                max={20}
                step={1}
                value={wiFx}
                onChange={(e) => setWiFx(parseFloat(e.target.value) || 0)}
              />
            </label>
          </>
        )}
        <label className="ins-wi-lbl">
          <span>
            Доля защиты (хедж): <b>{wiCov}%</b>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={10}
            value={wiCov}
            onChange={(e) => setWiCov(parseFloat(e.target.value) || 0)}
          />
        </label>
      </div>

      <div className="ins-wi-res">
        <div className="ins-wi-res__row">
          <span>Без защиты (год)</span>
          <b className={totalWiCost > 0 ? "wi-bar__bad" : ""}>
            {fmtWiRub(totalWiCost)}
            {wiShare}
          </b>
        </div>
        {(() => {
          const cov = wiCov / 100;
          const prod =
            showRate && showFx
              ? "Хеджирование ставки (IRS) и курса (форвард)"
              : showRate
                ? "Процентный своп (IRS) / кэп по ставке"
                : "Валютный форвард / опцион Альфа-Банка";
          const fmtAbs = (m: number) =>
            `${Math.abs(m).toLocaleString("ru-RU", {
              maximumFractionDigits: 1,
            })} млн ₽`;
          if (totalWiCost > 0.05 && cov > 0) {
            const grossProtected = totalWiCost * cov;
            const hedgeFee = Math.round(grossProtected * 0.12 * 10) / 10;
            const netSaved = Math.max(0, grossProtected - hedgeFee);
            const residual = Math.max(0, totalWiCost - netSaved);
            const summary = `По расчёту в разборе: открытый риск ≈ ${fmtAbs(
              totalWiCost
            )}/год. При хеджировании ${wiCov}% через «${prod}» защищённый поток ≈ ${fmtAbs(
              netSaved
            )}/год. Просим индикативные условия.`;
            return (
              <>
                <div className="ins-wi-res__row">
                  <span>С защитой ({wiCov}%)</span>
                  <b className="wi-bar__ok">−{fmtAbs(residual)}</b>
                </div>
                <div className="ins-wi-res__saved">
                  Защищённый поток: <b>+{fmtAbs(netSaved)} / год</b>
                </div>
                <button
                  className="btn btn--small"
                  style={{ width: "100%", marginTop: 8 }}
                  type="button"
                  onClick={() =>
                    openDrawer({
                      kind: "bank_request",
                      title: `Заявка: ${prod}`,
                      bankRequest: {
                        kind: "application",
                        product: prod,
                        companyId: insight.company.id,
                        eventId: insight.event_id,
                        headline: insight.headline,
                        defaultMessage: summary,
                      },
                    })
                  }
                >
                  Запросить условия защиты
                </button>
              </>
            );
          }
          return null;
        })()}
      </div>
    </>
  );

  if (role === "accountant") {
    return (
      <details className="panel ins-wi-card ins-wi-card--fold">
        <summary className="panel__title ins-wi-fold__sum">
          <span>Калькулятор хеджирования (для CFO и казначея)</span>
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="ins-wi-fold__body">{wiInner}</div>
      </details>
    );
  }
  return (
    <div className="panel ins-wi-card">
      <div className="panel__title">Оценка эффекта в ₽ (Что если)</div>
      {wiInner}
    </div>
  );
}
