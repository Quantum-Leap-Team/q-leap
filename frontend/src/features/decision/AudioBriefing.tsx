import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, FileText, Headphones, Play, Square } from "lucide-react";
import { fetchBriefAudio, type BriefVoice } from "../../api/client";
import { Button } from "../../components/ui/Button";
import styles from "./decision.module.css";
import { briefingScript, type BriefingEntry } from "./briefingScript";

export function AudioBriefing({
  scope,
  entries,
  nextStep,
  onOpenTextBrief,
}: {
  scope: string;
  entries: BriefingEntry[];
  nextStep?: string;
  onOpenTextBrief?: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const audio = useRef<{ player: HTMLAudioElement; url: string } | null>(null);
  const [voice, setVoice] = useState<BriefVoice>("xenia");
  const timer = useRef<number | undefined>(undefined);
  const script = briefingScript(scope, entries, nextStep);

  function releaseAudio() {
    if (!audio.current) return;
    audio.current.player.pause();
    URL.revokeObjectURL(audio.current.url);
    audio.current = null;
  }

  useEffect(
    () => () => {
      request.current?.abort();
      window.clearTimeout(timer.current);
      releaseAudio();
    },
    []
  );

  function stop() {
    window.clearTimeout(timer.current);
    releaseAudio();
    setPlaying(false);
  }

  async function playLocalFile() {
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const blob = await fetchBriefAudio(script, voice, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const player = new Audio(url);
      audio.current = { player, url };
      player.onended = stop;
      await player.play();
      if (controller.signal.aborted) return;
      setPlaying(true);
      timer.current = window.setTimeout(stop, 120_000);
    } catch {
      if (controller.signal.aborted) return;
      releaseAudio();
      setStatus("Не удалось озвучить брифинг выбранным голосом. Попробуйте ещё раз.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  if (!entries.length) return null;

  return (
    <details className={`panel ${styles.audio}`}>
      <summary>
        <span className={styles.audioSumLeft}>
          <Headphones size={16} aria-hidden="true" style={{ color: "var(--red)" }} />
          <span>Аудиобрифинг до 2 минут</span>
        </span>
        <ChevronDown size={16} className={styles.audioChev} aria-hidden="true" />
      </summary>

      <div className={styles.audioControls}>
        <div className={styles.audioLeftBtns}>
          <div className="seg" role="group" aria-label="Голос аудиобрифинга">
            {(
              [
                ["xenia", "Женский"],
                ["eugene", "Мужской"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="seg__btn"
                aria-pressed={voice === value}
                onClick={() => {
                  if (voice === value) return;
                  request.current?.abort();
                  stop();
                  setLoading(false);
                  setStatus("");
                  setVoice(value);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <Button
            compact
            variant="secondary"
            disabled={loading}
            onClick={
              playing
                ? stop
                : () => {
                    setStatus("");
                    void playLocalFile();
                  }
            }
          >
            {playing ? <Square size={14} /> : <Play size={14} />}{" "}
            {playing ? "Остановить" : loading ? "Готовим аудио…" : "Слушать"}
          </Button>

          {status && (
            <span className="small muted" role="status">
              {status}
            </span>
          )}
        </div>

        {onOpenTextBrief && (
          <div className={styles.audioRightLinks}>
            <button
              type="button"
              className={styles.audioTextLink}
              onClick={onOpenTextBrief}
            >
              <FileText size={14} aria-hidden="true" />
              <span>Текстовый разбор</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
