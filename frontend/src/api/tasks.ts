import { api } from "./client";
import type { BankRequestRecord, TaskRecord } from "../types/api";

export async function fetchTasksAndRequests() {
  const [taskResponse, requestResponse] = await Promise.all([
    api<{ tasks: TaskRecord[] }>("/api/v2/tasks"),
    api<{ items: BankRequestRecord[] }>("/api/v2/requests"),
  ]);
  return { tasks: taskResponse.tasks, requests: requestResponse.items };
}
