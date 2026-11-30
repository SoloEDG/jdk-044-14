import type {
  ItemKind,
  Room,
  SearchSession,
} from "../../../shared/types";
import { ITEM_KIND_LABEL } from "../../../shared/types";
import { appendEvent } from "../../movement";

/**
 * 抢答（buzz）：允许玩家在拾取前先按键，并指出刚听到的是哪种物件声。
 * 记录按键时刻的位置、朝向、所指类型与当时可测的输出延迟范围；
 * 是否成立由回顾端的证据裁定决定，这里不做任何判定。
 */
export function recordBuzz(
  session: SearchSession,
  room: Room,
  claim: ItemKind,
  latency: { min: number; max: number } | null,
): SearchSession {
  return appendEvent(
    session,
    "buzz",
    room,
    `抢答：指认听到「${ITEM_KIND_LABEL[claim]}」`,
    undefined,
    {
      claim,
      latencyMin: latency?.min,
      latencyMax: latency?.max,
    },
  );
}
