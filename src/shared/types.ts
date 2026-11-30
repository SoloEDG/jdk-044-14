export interface Point {
  x: number;
  y: number;
}
export type Material = "plaster" | "curtain" | "glass" | "wood";
export type ItemKind = "radio" | "clock" | "toy" | "jar";
export const ITEM_KIND_LABEL: Record<ItemKind, string> = {
  radio: "旧收音机",
  clock: "黄铜钟",
  toy: "发条玩具",
  jar: "玻璃罐",
};
export interface Wall {
  id: string;
  a: Point;
  b: Point;
  material: Material;
  door: boolean;
  open: boolean;
}
export interface SoundSource {
  id: string;
  name: string;
  kind: ItemKind;
  position: Point;
  radius: number;
  interval: number;
  duration: number;
  phase: number;
  active: boolean;
  found: boolean;
  color: string;
  pitch: number;
  volume: number;
}
export interface Room {
  id: string;
  name: string;
  width: number;
  height: number;
  walls: Wall[];
  sources: SoundSource[];
  listener: Point;
  heading: number;
}
export interface Challenge {
  id: string;
  title: string;
  roomId: string;
  targetIds: string[];
  timeLimit: number;
  hintAfter: number;
  seed: number;
}
export interface SearchEvent {
  id: string;
  type: "move" | "turn" | "sound" | "found" | "hint" | "buzz";
  time: number;
  position: Point;
  heading: number;
  sourceId?: string;
  detail: string;
  /** sound：调度时刻量到的入耳机增益；buzz：抢答时刻最近的线索增益 */
  gain?: number;
  /** sound：调度时是否隔着隔断 */
  occluded?: boolean;
  /** sound：调度时音频上下文是否处于运行（暂停则响声并未真正送出） */
  delivered?: boolean;
  /** buzz：抢答声称听到的物件类型 */
  claim?: ItemKind;
  /** buzz：记录到的系统输出延迟范围（秒），仅范围可测 */
  latencyMin?: number;
  latencyMax?: number;
}
export interface SearchSession {
  id: string;
  challengeId: string;
  startedAt: number;
  endedAt: number | null;
  events: SearchEvent[];
  foundIds: string[];
  status: "active" | "won" | "timeout" | "abandoned";
}
export interface GameDocument {
  version: 1;
  rooms: Room[];
  challenges: Challenge[];
}
