import { api, type ApiRequestOptions } from "./client";
import type { BankRequestRecord, TaskRecord } from "../types/api";

export async function fetchTasks(options?: ApiRequestOptions) {
  const response = await api<{ tasks: TaskRecord[] }>("/api/v2/tasks", options);
  return response.tasks;
}

export async function fetchTasksAndRequests() {
  const [tasks, requestResponse] = await Promise.all([
    fetchTasks(),
    api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
  ]);
  return { tasks, requests: requestResponse.items };
}
