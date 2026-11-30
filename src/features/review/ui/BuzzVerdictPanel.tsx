import type { Room, SearchSession } from "../../../shared/types";
import { ITEM_KIND_LABEL } from "../../../shared/types";
import {
  adjudicateSession,
  type BuzzRuling,
  type CueEvidence,
} from "../lib/adjudication";
import { EVIDENCE_RULES } from "../lib/evidenceRules";

const VERDICT_COPY = {
  sufficient: { label: "证据足够", cls: "v-sufficient" },
  insufficient: { label: "证据不足", cls: "v-insufficient" },
  contested: { label: "争议成绩", cls: "v-contested" },
} as const;

const SEGMENT_COPY = {
  clear: "清晰",
  weak: "过弱",
  overlap: "短音重叠",
  "after-press": "按键后尾音",
} as const;

function CueTimeline({
  cue,
  span,
  press,
}: {
  cue: CueEvidence;
  span: { start: number; end: number };
  press: number;
}) {
  const pct = (t: number) =>
    ((t - span.start) / (span.end - span.start || 1)) * 100;
  return (
    <div className="cue-timeline" style={{ position: "relative" }}>
      <div className="cue-track">
        {cue.segments.map((s, i) => (
          <span
            key={i}
            className={`seg seg-${s.kind}`}
            style={{ left: `${pct(s.start)}%`, width: `${pct(s.end) - pct(s.start)}%` }}
            title={`${SEGMENT_COPY[s.kind]} ${s.start.toFixed(2)}–${s.end.toFixed(2)}s · 增益 ${s.gain.toFixed(2)}${s.occluded ? " · 隔隔断" : ""}`}
          />
        ))}
        <span className="press-mark" style={{ left: `${pct(press)}%` }} />
      </div>
      <div className="cue-scale mono">
        <span>{span.start.toFixed(2)}s</span>
        <span>{span.end.toFixed(2)}s</span>
      </div>
    </div>
  );
}

function CueCard({
  cue,
  span,
  press,
  matched,
}: {
  cue: CueEvidence;
  span: { start: number; end: number };
  press: number;
  matched: boolean;
}) {
  const v = VERDICT_COPY[cue.verdict];
  return (
    <div className={`cue-card ${matched ? "cue-matched" : "cue-other"}`}>
      <div className="cue-card-head">
        <i style={{ background: cue.color }} />
        <b>{cue.sourceName}</b>
        <small>{ITEM_KIND_LABEL[cue.kind]}</small>
        {!matched && <em className="cue-role">非所指物件</em>}
        <span className={`cue-verdict ${v.cls}`}>{v.label}</span>
      </div>
      <CueTimeline cue={cue} span={span} press={press} />
      <div className="cue-figures">
        <span>
          按键前清晰 <b>{cue.clearBeforePress.toFixed(2)}s</b>
        </span>
        <span>
          尾音(不计) <b>{cue.tailAfterPress.toFixed(2)}s</b>
        </span>
        {cue.movingFast && <span className="flag">快速移动</span>}
        {!cue.delivered && <span className="flag warn">未送入耳机</span>}
      </div>
      <ul className="cue-reasons">
        {cue.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
    </div>
  );
}

function RulingBlock({
  ruling,
  onSeek,
}: {
  ruling: BuzzRuling;
  onSeek: (t: number) => void;
}) {
  const v = VERDICT_COPY[ruling.verdict];
  const cues = [...ruling.matched, ...ruling.otherCues];
  // 时间轴按本条裁定涉及的响声窗口自适应缩放，并始终把按键时刻框进来
  const span =
    cues.length === 0
      ? null
      : (() => {
          const bounds = cues.flatMap((c) => [c.inEar.start, c.inEar.end]);
          const lo = Math.min(ruling.buzz.time, ...bounds);
          const hi = Math.max(ruling.buzz.time, ...bounds);
          const pad = Math.max(0.08, (hi - lo) * 0.15);
          return { start: Math.max(0, lo - pad), end: hi + pad };
        })();
  return (
    <article className={`ruling ${v.cls}`}>
      <header>
        <div>
          <span className="mono">{ruling.buzz.time.toFixed(2)}s</span>
          <b>抢答指认：{ruling.buzz.claim ? ITEM_KIND_LABEL[ruling.buzz.claim] : "—"}</b>
        </div>
        <span className={`ruling-badge ${v.cls}`}>{v.label}</span>
      </header>
      <div className="ruling-actions">
        <button onClick={() => onSeek(Math.max(0, ruling.buzz.time - 2))}>
          ◧ 跳到按键前 2s
        </button>
        <button onClick={() => onSeek(ruling.buzz.time)}>
          ◧ 定位按键时刻
        </button>
        <small className="mono">
          延迟 {ruling.buzz.latencyMin?.toFixed(3) ?? "?"}–
          {ruling.buzz.latencyMax?.toFixed(3) ?? "?"}s
        </small>
      </div>
      {cues.length === 0 || !span ? (
        <p className="ruling-empty">按键附近没有引擎安排的响声。</p>
      ) : (
        <div className="ruling-cues">
          {cues.map((cue) => (
            <CueCard
              key={cue.sourceId}
              cue={cue}
              span={span}
              press={ruling.buzz.time}
              matched={ruling.matched.includes(cue)}
            />
          ))}
        </div>
      )}
      <ul className="ruling-reasons">
        {ruling.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
    </article>
  );
}

/**
 * 抢答证据裁定：每条抢答给出足够 / 不足 / 争议三档，
 * 并把对应响声的逐片段时间轴直接展开，清晰段、弱音段、
 * 重叠段与按键后尾音分色显示，可一键跳回该时刻回放。
 */
export function BuzzVerdictPanel({
  room,
  session,
  onSeek,
}: {
  room: Room;
  session: SearchSession;
  onSeek: (t: number) => void;
}) {
  const rulings = adjudicateSession(room, session);
  if (rulings.length === 0) return null;
  const counts = rulings.reduce(
    (acc, r) => {
      acc[r.verdict] += 1;
      return acc;
    },
    { sufficient: 0, insufficient: 0, contested: 0 },
  );
  return (
    <section className="buzz-review">
      <div className="buzz-review-head">
        <div className="eyebrow">抢答裁定 / EVIDENCE</div>
        <div className="ruling-summary">
          <span className="v-sufficient">足够 {counts.sufficient}</span>
          <span className="v-contested">争议 {counts.contested}</span>
          <span className="v-insufficient">不足 {counts.insufficient}</span>
        </div>
      </div>
      <p className="caption">
        清晰门限增益 {EVIDENCE_RULES.clearGain}、最短清晰时长{" "}
        {EVIDENCE_RULES.minClearSeconds}s；仅统计按键前入耳部分。
      </p>
      <div className="ruling-list">
        {rulings.map((r) => (
          <RulingBlock key={r.buzz.id} ruling={r} onSeek={onSeek} />
        ))}
      </div>
    </section>
  );
}
