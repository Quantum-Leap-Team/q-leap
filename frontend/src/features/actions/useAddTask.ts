import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";
import type { TaskRecord } from "../../types/api";
import { fmtDay } from "../../utils/format";

interface TaskDraft {
  company_id: string;
  text: string;
  owner: string;
  priority?: string;
  event_id: string;
  insight_id?: string;
}

export function useAddTask() {
  const queryClient = useQueryClient();
  const showToast = useAppStore((state) => state.showToast);
  const inFlight = useRef(false);
  const [addingTask, setAddingTask] = useState(false);

  const addTask = async (draft: TaskDraft) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setAddingTask(true);
    try {
      const { task, duplicate } = await api<{ task: TaskRecord; duplicate: boolean }>(
        "/api/v2/tasks",
        { method: "POST", body: draft }
      );
      useAppStore.setState(({ tasks }) => ({
        tasks: tasks.some((item) => item.id === task.id)
          ? tasks.map((item) => (item.id === task.id ? task : item))
          : [...tasks, task],
      }));
      for (const key of ["tasks-requests", "calendar", "calendar-widget"]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      showToast(
        duplicate ? "Уже в «Моих действиях»" : `Добавлено в задачи до ${fmtDay(task.due)}`,
        false,
        { label: "Открыть", href: "#/actions" }
      );
    } catch (error) {
      showToast(`Не удалось добавить: ${(error as Error).message}`, true);
    } finally {
      inFlight.current = false;
      setAddingTask(false);
    }
  };

  return { addTask, addingTask };
}
