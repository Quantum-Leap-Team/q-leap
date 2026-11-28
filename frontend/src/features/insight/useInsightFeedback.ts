import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { InsightReport } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import type { UserMeResponse } from "../../types/api";

type FeedbackRating = 1 | -1;
type FeedbackState = { rating: FeedbackRating | null };

const FB_STORAGE_KEY = "qleap_insight_fb_v1";

function readCachedRating(user: string | undefined, iid: string | undefined): FeedbackRating | null {
  if (!user || !iid) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(FB_STORAGE_KEY) || "{}") as Record<string, FeedbackRating>;
    const v = raw[`${user}:${iid}`];
    return v === 1 || v === -1 ? v : null;
  } catch {
    return null;
  }
}

function writeCachedRating(user: string, iid: string, rating: FeedbackRating | null) {
  try {
    const raw = JSON.parse(localStorage.getItem(FB_STORAGE_KEY) || "{}") as Record<string, FeedbackRating>;
    const key = `${user}:${iid}`;
    if (rating === 1 || rating === -1) raw[key] = rating;
    else delete raw[key];
    localStorage.setItem(FB_STORAGE_KEY, JSON.stringify(raw));
  } catch {
    // ignore storage errors
  }
}

export function useInsightFeedback(
  report: InsightReport | null,
  me: UserMeResponse | null
) {
  const queryClient = useQueryClient();
  const showToast = useAppStore((state) => state.showToast);

  const feedbackId = report?.id;
  const feedbackUser = me?.user.id;
  const reportCompanyId = report?.company_id || report?.company?.id;
  const canRate = Boolean(
    feedbackId &&
      feedbackUser &&
      reportCompanyId &&
      me?.companies.some((c) => c.id === reportCompanyId)
  );
  const cachedRating = canRate ? readCachedRating(feedbackUser, feedbackId) : null;
  const feedbackQuery = useQuery<FeedbackState>({
    queryKey: ["insight-feedback", feedbackUser, feedbackId],
    enabled: canRate,
    staleTime: 0,
    retry: false,
    placeholderData: cachedRating ? { rating: cachedRating } : undefined,
    queryFn: async ({ signal }) => {
      const res = await api<FeedbackState>(
        `/api/v2/feedback/${encodeURIComponent(feedbackId!)}`,
        { signal }
      );
      if (feedbackUser && feedbackId) {
        writeCachedRating(feedbackUser, feedbackId, res.rating ?? null);
      }
      return res;
    },
  });
  const feedbackRating = feedbackQuery.data?.rating ?? null;
  const feedbackInFlight = useRef(false);
  const feedbackMutation = useMutation({
    mutationFn: ({
      insightId,
      rating,
    }: {
      insightId: string;
      login: string;
      rating: FeedbackRating;
    }) =>
      api<FeedbackState>("/api/v2/feedback", {
        method: "POST",
        body: { insight_id: insightId, rating },
      }),
    onMutate: (vote) => {
      writeCachedRating(vote.login, vote.insightId, vote.rating);
      queryClient.setQueryData(["insight-feedback", vote.login, vote.insightId], {
        rating: vote.rating,
      });
      return queryClient.cancelQueries({
        queryKey: ["insight-feedback", vote.login, vote.insightId],
      });
    },
    onSuccess: (result, vote) => {
      writeCachedRating(vote.login, vote.insightId, result.rating ?? vote.rating);
      queryClient.setQueryData(["insight-feedback", vote.login, vote.insightId], result);
      const affected = ["feed", "portfolio", "portfolio-matrix", "quality-dashboard"];
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) => affected.some((key) => key === queryKey[0]),
      });
      showToast("Оценка сохранена и учтена в рекомендациях");
    },
    onError: (err, vote) => {
      writeCachedRating(vote.login, vote.insightId, null);
      void queryClient.invalidateQueries({
        queryKey: ["insight-feedback", vote.login, vote.insightId],
      });
      showToast(`Не удалось сохранить оценку: ${err.message}`, true);
    },
    onSettled: () => {
      feedbackInFlight.current = false;
    },
  });
  const feedbackDisabled =
    !canRate ||
    feedbackQuery.isPending ||
    feedbackQuery.isError ||
    feedbackMutation.isPending;

  const handleFeedback = (rating: FeedbackRating) => {
    if (
      feedbackDisabled ||
      feedbackInFlight.current ||
      feedbackRating === rating ||
      !feedbackUser ||
      !feedbackId
    )
      return;
    feedbackInFlight.current = true;
    feedbackMutation.mutate({ insightId: feedbackId, login: feedbackUser, rating });
  };

  return {
    canRate,
    busy: canRate && (feedbackQuery.isPending || feedbackMutation.isPending),
    loadFailed: feedbackQuery.isError,
    retry: feedbackQuery.refetch,
    feedbackRating,
    feedbackDisabled,
    handleFeedback,
  };
}
