import { fetchTasksAndRequests } from "../api/tasks";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { StatusResponse, UserMeResponse } from "../types/api";
import { useAppStore } from "../store/useAppStore";

export function useBootstrapSession() {
  const token = useAppStore((s) => s.token);
  const setMe = useAppStore((s) => s.setMe);
  const setStatus = useAppStore((s) => s.setStatus);
  const setFactors = useAppStore((s) => s.setFactors);
  const setTasksAndRequests = useAppStore((s) => s.setTasksAndRequests);
  const [bootError, setBootError] = useState("");
  const [booting, setBooting] = useState(true);

  const bootstrapSession = useCallback(async () => {
    setBooting(true);
    setBootError("");
    try {
      const st = await api<StatusResponse>("/api/v2/status");
      setStatus(st);
      if (!useAppStore.getState().token) {
        setBooting(false);
        return;
      }
      const [meRes, factorsRes] = await Promise.all([
        api<UserMeResponse>("/api/v2/me"),
        api<Record<string, { label?: string; short?: string }>>("/api/v2/factors").catch(
          () => ({})
        ),
      ]);
      setMe(meRes);
      setFactors(factorsRes);

      fetchTasksAndRequests()
        .then(({ tasks, requests }) => setTasksAndRequests(tasks, requests))
        .catch(() => {});
    } catch (e) {
      setBootError((e as Error).message);
    } finally {
      setBooting(false);
    }
  }, [setStatus, setMe, setFactors, setTasksAndRequests]);

  useEffect(() => {
    bootstrapSession();
  }, [token, bootstrapSession]);

  return { token, booting, bootError, bootstrapSession };
}
