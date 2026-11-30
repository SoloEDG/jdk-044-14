import { useCallback, useEffect, useRef } from "react";
import type { Room } from "../../../shared/types";
import { listenAt } from "../../rooms";
import { sourceIsAudible, toneForSource } from "../lib/oscillator";
export interface SoundDispatch {
  sourceId: string;
  occluded: boolean;
  gain: number;
  /** 响声是否真的送入了耳机（上下文运行才算数） */
  delivered: boolean;
}
export function useAudioEngine(
  room: Room,
  enabled: boolean,
  onSound: (dispatch: SoundDispatch) => void,
) {
  const ctx = useRef<AudioContext | null>(null),
    timer = useRef<number | null>(null),
    last = useRef(new Map<string, number>());
  const stop = useCallback(() => {
    if (timer.current !== null) clearInterval(timer.current);
    timer.current = null;
  }, []);
  const tick = useCallback(
    (time: number) => {
      if (!ctx.current || !enabled) return;
      const running = ctx.current.state === "running";
      for (const s of room.sources) {
        if (s.found || !sourceIsAudible(s, time)) continue;
        const sample = listenAt(room, s, room.listener, room.heading),
          prior = last.current.get(s.id) ?? -10;
        if (!sample.heard || time - prior < s.duration * 0.8) continue;
        last.current.set(s.id, time);
        // 先登记"引擎已安排"这一刻的声学事实；裁定端会按听者轨迹再逐窗复核
        onSound({
          sourceId: s.id,
          occluded: sample.occluded,
          gain: sample.gain,
          delivered: running,
        });
        if (!running) continue;
        const c = ctx.current,
          b = c.createBuffer(
            1,
            Math.max(1, Math.floor(s.duration * c.sampleRate)),
            c.sampleRate,
          );
        b.getChannelData(0).set(toneForSource(s, c.sampleRate));
        const src = c.createBufferSource(),
          g = c.createGain(),
          p = c.createStereoPanner();
        src.buffer = b;
        g.gain.value = sample.gain;
        p.pan.value = sample.pan;
        src.connect(g).connect(p).connect(c.destination);
        src.start();
        src.onended = () => {
          src.disconnect();
          g.disconnect();
          p.disconnect();
        };
      }
    },
    [enabled, onSound, room],
  );
  useEffect(() => {
    if (!enabled) {
      stop();
      return;
    }
    ctx.current ??= new AudioContext();
    void ctx.current.resume();
    timer.current = window.setInterval(
      () => tick(performance.now() / 1000),
      70,
    );
    return stop;
  }, [enabled, room, tick, stop]);
  /**
   * 系统输出延迟通常只能给一个估计值；不同浏览器把它暴露为
   * baseLatency（固定下限）与 outputLatency（实时估计）。
   * 取不到时由裁定端回退到规程的保守范围。
   */
  const latencyRange = useCallback((): { min: number; max: number } | null => {
    const c = ctx.current;
    if (!c) return null;
    const base = Number.isFinite(c.baseLatency) ? c.baseLatency : NaN,
      out = Number.isFinite(c.outputLatency) ? c.outputLatency : NaN;
    if (Number.isNaN(base) && Number.isNaN(out)) return null;
    const min = Number.isNaN(base) ? out : base,
      max = Number.isNaN(out) ? Math.max(base, 0.12) : Math.max(out, base);
    return { min, max };
  }, []);
  return {
    start: () => {
      ctx.current ??= new AudioContext();
      void ctx.current.resume();
    },
    stop,
    latencyRange,
  };
}
