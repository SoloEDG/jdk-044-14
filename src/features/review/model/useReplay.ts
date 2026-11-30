import { useCallback, useEffect, useRef, useState } from "react";
import type { SearchSession } from "../../../shared/types";

/**
 * 回顾回放：除自动播放外，支持直接跳到任意会话时刻，
 * 以便从一条抢答裁定直接定位到按键前后的声迹。
 */
export function useReplay(session: SearchSession | null) {
  const [time, setTime] = useState<number | null>(null);
  const timer = useRef<number | null>(null);
  const end = session?.events.at(-1)?.time ?? 0;

  const stop = useCallback(() => {
    if (timer.current !== null) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, []);

  const play = useCallback(
    (from = 0) => {
      if (!session) return;
      stop();
      setTime(from);
      let t = from;
      timer.current = window.setInterval(() => {
        t += 0.25;
        if (t >= end) {
          stop();
          setTime(null);
        } else setTime(t);
      }, 250);
    },
    [end, session, stop],
  );

  const seek = useCallback(
    (t: number) => {
      stop();
      setTime(Math.max(0, Math.min(t, end)));
    },
    [end, stop],
  );

  const close = useCallback(() => {
    stop();
    setTime(null);
  }, [stop]);

  useEffect(() => stop, [stop]);

  return { time, end, play, seek, close };
}
