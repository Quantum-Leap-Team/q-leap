export interface ScenarioSession {
  running: boolean;
  arrived: number;
  total: number;
  elapsed_sec: number;
  items: Array<{
    title: string;
    status: "waiting" | "processing" | "ready" | "merged" | "noise" | "error" | string;
    due_sec: number;
    insight_id?: string;
    steps: Array<{
      t: string;
      text: string;
      ok: boolean;
    }>;
  }>;
}
