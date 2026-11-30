import type { ItemKind } from "../../../shared/types";
import { ITEM_KIND_LABEL } from "../../../shared/types";

const KINDS: ItemKind[] = ["radio", "clock", "toy", "jar"];

/**
 * 抢答条：拾取前先按抢答，并指出刚听到的物件声。
 * 裁定权在回顾端，这里只负责登记按键时刻。
 */
export function BuzzBar({
  disabled,
  onBuzz,
}: {
  disabled: boolean;
  onBuzz: (claim: ItemKind) => void;
}) {
  return (
    <section className="card buzz-card">
      <div className="card-heading">
        <div>
          <div className="eyebrow">抢答 / BUZZER</div>
          <h2>先按键，再指认</h2>
        </div>
        <span className="buzz-hint">拾取前可用</span>
      </div>
      <div className="buzz-grid">
        {KINDS.map((kind) => (
          <button
            key={kind}
            className="buzz-key"
            disabled={disabled}
            onClick={() => onBuzz(kind)}
          >
            {ITEM_KIND_LABEL[kind]}
          </button>
        ))}
      </div>
      <p className="caption">
        仅按键前已清晰入耳的音节可作证据；按键后才到的尾音不计，延迟存疑时列为争议。
      </p>
    </section>
  );
}
