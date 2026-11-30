import type {
  ItemKind,
  Point,
  Room,
  SearchEvent,
  SearchSession,
  SoundSource,
} from "../../../shared/types";
import { listenAt } from "../../rooms/lib/acoustics";
import { EVIDENCE_RULES } from "./evidenceRules";

/** 一段时间窗（秒，会话时间轴） */
export interface TimeSegment {
  start: number;
  end: number;
}

/** 一个入耳片段的归类，决定它能否充当证据 */
export type SegmentKind =
  | "clear" // 够清楚，且未被其它短音盖住
  | "weak" // 增益低于清晰门限（距离、遮挡或快速移动所致）
  | "overlap" // 与另一个同样清楚的短音重叠，无法分辨
  | "after-press"; // 按键后才抵达，尾音不得补足门槛

export interface HeardSegment extends TimeSegment {
  kind: SegmentKind;
  /** 该窗中点处重算的入耳增益 */
  gain: number;
  occluded: boolean;
}

export type CueVerdict = "sufficient" | "insufficient" | "contested";

/** 对一次引擎调度响声（sound 事件）重建出的证据 */
export interface CueEvidence {
  sourceId: string;
  kind: ItemKind;
  sourceName: string;
  color: string;
  /** 响声的物理发声窗口（引擎调度时间点 + 轮询抖动） */
  emission: TimeSegment;
  /** 叠加输出延迟后的入耳窗口 */
  inEar: TimeSegment;
  /** 调度时音频上下文是否真正在运行；暂停/未启动时响声没送进耳机 */
  delivered: boolean;
  /** 逐窗重建的入耳片段 */
  segments: HeardSegment[];
  /** 按键前清晰可辨的累计秒数 */
  clearBeforePress: number;
  /** 按键后才入耳的尾音秒数（展示用，永不计入门槛） */
  tailAfterPress: number;
  /** 按键时听者是否正快速移动（会把本可清晰的片段压成弱音） */
  movingFast: boolean;
  verdict: CueVerdict;
  reasons: string[];
}

export type BuzzVerdict = "sufficient" | "insufficient" | "contested";

export interface BuzzRuling {
  buzz: SearchEvent;
  verdict: BuzzVerdict;
  matched: CueEvidence[];
  otherCues: CueEvidence[];
  reasons: string[];
}

interface Pose {
  position: Point;
  heading: number;
}

// sound 事件也带调度瞬间的听者位姿，可作为轨迹样本
const POSE_EVENTS = new Set(["move", "turn", "found", "buzz", "hint", "sound"]);

/** 按事件轨迹重建任意会话时刻听者的位置与朝向 */
export function poseAt(session: SearchSession, t: number): Pose {
  let pose: Pose | null = null;
  for (const e of session.events) {
    if (e.time > t) break;
    if (POSE_EVENTS.has(e.type)) pose = { position: e.position, heading: e.heading };
  }
  if (pose) return pose;
  return {
    position: { x: 235, y: 275 },
    heading: 0,
  };
}

/**
 * 响声入耳窗口内是否发生快速移动。只统计真正的 move 事件：
 * 与上一个位姿样本的位移除以时间，超过门限即认为窗口被位移压缩。
 */
function movingFastDuring(
  session: SearchSession,
  span: TimeSegment,
): boolean {
  let prev: SearchEvent | null = null;
  for (const e of session.events) {
    if (e.type === "move" && e.time >= span.start && e.time <= span.end) {
      if (prev) {
        const dt = e.time - prev.time;
        if (dt > 0) {
          const speed =
            Math.hypot(
              e.position.x - prev.position.x,
              e.position.y - prev.position.y,
            ) / dt;
          if (speed > 260) return true;
        }
      }
    }
    if (POSE_EVENTS.has(e.type)) prev = e;
  }
  return false;
}

/** 取一次抢答事件记录的输出延迟范围，缺省回退到规程的保守范围 */
export function latencyRangeOf(buzz: SearchEvent): { min: number; max: number } {
  const min = buzz.latencyMin ?? EVIDENCE_RULES.fallbackLatency.min;
  const max = buzz.latencyMax ?? EVIDENCE_RULES.fallbackLatency.max;
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

function sourceOf(room: Room, id?: string): SoundSource | undefined {
  return room.sources.find((s) => s.id === id);
}

/**
 * 收集本局所有"引擎已安排"的响声。sound 事件只记录调度时间点，
 * 物理发声窗口按声源时长与轮询抖动还原：[t, t + duration + jitter]。
 */
export function scheduledCues(session: SearchSession, room: Room) {
  return session.events
    .filter((e): e is SearchEvent => e.type === "sound" && !!sourceOf(room, e.sourceId))
    .map((e) => {
      const source = sourceOf(room, e.sourceId)!;
      const emission: TimeSegment = {
        start: e.time,
        end: e.time + source.duration + EVIDENCE_RULES.scheduleJitter,
      };
      return { event: e, source, emission };
    });
}

function overlap(a: TimeSegment, b: TimeSegment): TimeSegment | null {
  const lo = Math.max(a.start, b.start),
    hi = Math.min(a.end, b.end);
  return hi > lo ? { start: lo, end: hi } : null;
}

/**
 * 在给定输出延迟下，逐采样窗重建一次响声真正入耳的片段。
 * 不相信引擎的"已调度"标记：每个窗口都按当时听者位置重算增益，
 * 快速移动、遮挡、走出听感范围都会反映成 weak 片段。
 */
function reconstructSegments(
  room: Room,
  session: SearchSession,
  cue: ReturnType<typeof scheduledCues>[number],
  latency: number,
  pressTime: number,
  allCues: ReturnType<typeof scheduledCues>,
): HeardSegment[] {
  const inEar: TimeSegment = {
    start: cue.emission.start + latency,
    end: cue.emission.end + latency,
  };
  const segments: HeardSegment[] = [];
  const step = EVIDENCE_RULES.sampleStep;
  let windowStart = inEar.start;
  while (windowStart < inEar.end - 1e-9) {
    const windowEnd = Math.min(windowStart + step, inEar.end);
    const mid = (windowStart + windowEnd) / 2;
    const pose = poseAt(session, mid);
    const sample = listenAt(room, cue.source, pose.position, pose.heading);
    let kind: SegmentKind;
    if (windowStart >= pressTime - 1e-9) kind = "after-press";
    else if (sample.gain < EVIDENCE_RULES.clearGain) kind = "weak";
    else {
      const covered = allCues.some((other) => {
        if (other.source.id === cue.source.id) return false;
        const otherEar: TimeSegment = {
          start: other.emission.start + latency,
          end: other.emission.end + latency,
        };
        const hit = overlap({ start: windowStart, end: windowEnd }, otherEar);
        if (!hit) return false;
        const otherPose = poseAt(session, (hit.start + hit.end) / 2);
        const otherSample = listenAt(
          room,
          other.source,
          otherPose.position,
          otherPose.heading,
        );
        return otherSample.gain >= sample.gain * EVIDENCE_RULES.overlapGainRatio;
      });
      kind = covered ? "overlap" : "clear";
    }
    const last = segments.at(-1);
    if (last && last.kind === kind) last.end = windowEnd;
    else
      segments.push({
        start: windowStart,
        end: windowEnd,
        kind,
        gain: sample.gain,
        occluded: sample.occluded,
      });
    windowStart = windowEnd;
  }
  return segments;
}

function sumBeforePress(segments: HeardSegment[], kind: SegmentKind, press: number) {
  return segments.reduce(
    (acc, s) =>
      s.kind === kind ? acc + Math.max(0, Math.min(s.end, press) - s.start) : acc,
    0,
  );
}

/**
 * 为一次响声在延迟范围两端各重建一次，再按"两端都达标才充分、
 * 都不达标才不足、跨门槛则争议"的规则给出裁定。
 */
export function evaluateCue(
  room: Room,
  session: SearchSession,
  cue: ReturnType<typeof scheduledCues>[number],
  buzz: SearchEvent,
  allCues: ReturnType<typeof scheduledCues>,
): CueEvidence {
  const range = latencyRangeOf(buzz);
  const atMin = reconstructSegments(
    room,
    session,
    cue,
    range.min,
    buzz.time,
    allCues,
  );
  const atMax = reconstructSegments(
    room,
    session,
    cue,
    range.max,
    buzz.time,
    allCues,
  );
  const clearMin = sumBeforePress(atMin, "clear", buzz.time);
  const clearMax = sumBeforePress(atMax, "clear", buzz.time);
  const threshold = EVIDENCE_RULES.minClearSeconds;
  const segments = clearMin >= clearMax ? atMin : atMax;
  const clearBeforePress = Math.max(clearMin, clearMax);
  const tailAfterPress = segments
    .filter((s) => s.end > buzz.time)
    .reduce((acc, s) => acc + (s.end - Math.max(s.start, buzz.time)), 0);
  const movingFast = movingFastDuring(session, {
    start: cue.emission.start + range.min,
    end: cue.emission.end + range.max,
  });
  const delivered = cue.event.delivered !== false;

  let verdict: CueVerdict;
  if (!delivered) {
    // 引擎虽安排了响声，但音频上下文未运行，音节从未进入耳机
    verdict = "insufficient";
  } else if (clearMin >= threshold && clearMax >= threshold) {
    verdict = "sufficient";
  } else if (clearMin < threshold && clearMax < threshold) {
    verdict = "insufficient";
  } else {
    verdict = "contested";
  }

  const reasons: string[] = [];
  if (!delivered) {
    reasons.push("调度时音频上下文未运行，响声没有真正送进耳机，整体不计证据");
  } else if (verdict !== "sufficient") {
    reasons.push(
      `按键前清晰入耳 ${clearMin.toFixed(2)}–${clearMax.toFixed(2)}s，门槛 ${threshold}s`,
    );
  } else {
    reasons.push(`按键前清晰入耳 ≥ ${threshold}s（区间两端均达标）`);
  }
  if (movingFast) reasons.push("发声时正在快速移动，入耳窗口被位移压缩");
  if (segments.some((s) => s.kind === "overlap"))
    reasons.push("存在与其它短音重叠的段落，该段无法分辨物件");
  if (tailAfterPress > 0.001)
    reasons.push(`${tailAfterPress.toFixed(2)}s 尾音在按键后才抵达，未计入`);

  return {
    sourceId: cue.source.id,
    kind: cue.source.kind,
    sourceName: cue.source.name,
    color: cue.source.color,
    emission: cue.emission,
    inEar: {
      start: cue.emission.start + range.min,
      end: cue.emission.end + range.max,
    },
    delivered,
    segments,
    clearBeforePress,
    tailAfterPress,
    movingFast,
    verdict,
    reasons,
  };
}

/** 裁定一次抢答：只有声称类型与响声一致的线索才能为它背书 */
export function adjudicateBuzz(
  room: Room,
  session: SearchSession,
  buzz: SearchEvent,
): BuzzRuling {
  // 关联窗口：按键前一个回溯窗内的响声都要复核；按键后短时间内调度的
  // 响声也保留用于展示"到得太晚"，它们会在逐窗重建中整体归入 after-press。
  const all = scheduledCues(session, room).filter(
    (c) =>
      c.event.time >= buzz.time - EVIDENCE_RULES.recentWindowSeconds &&
      c.event.time <= buzz.time + EVIDENCE_RULES.afterPressLookahead,
  );
  const evidence = all.map((cue) => evaluateCue(room, session, cue, buzz, all));
  const matched = evidence.filter((c) => c.kind === buzz.claim);
  const otherCues = evidence.filter((c) => c.kind !== buzz.claim);

  let verdict: BuzzVerdict;
  const reasons: string[] = [];
  if (matched.length === 0) {
    verdict = "insufficient";
    reasons.push("按键前没有与所指物件同类的响声记录");
  } else if (matched.some((c) => c.verdict === "contested")) {
    // 延迟范围内既可能达标也可能过早：不得直接判有效，单列争议成绩
    verdict = "contested";
    reasons.push("延迟范围内既可能达标也可能过早，列为争议成绩");
  } else if (matched.some((c) => c.verdict === "sufficient")) {
    verdict = "sufficient";
    reasons.push("存在按键前清晰时长达标的同类响声");
  } else {
    verdict = "insufficient";
    reasons.push("同类响声在按键前的清晰时长均不足门槛");
  }
  if (otherCues.some((c) => c.verdict === "sufficient"))
    reasons.push("按键前另有它物的清晰响声，可能与所指物件混淆");
  return { buzz, verdict, matched, otherCues, reasons };
}

export function adjudicateSession(room: Room, session: SearchSession): BuzzRuling[] {
  return session.events
    .filter((e) => e.type === "buzz")
    .map((buzz) => adjudicateBuzz(room, session, buzz));
}
