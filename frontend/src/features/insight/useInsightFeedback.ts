import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { InsightReport } from "../../types/api";
import { useAppStore } from "../../store/useAppStore";
import type { UserMeResponse } from "../../types/api";

type FeedbackRating = 1 | -1;
type FeedbackState = { rating: FeedbackRating | null };

export function useInsightFeedback(
  report: InsightReport | null,
  me: UserMeResponse | null
) {
  const queryClient = useQueryClient();
  const showToast = useAppStore((state) => state.showToast);

  const feedbackId = report?.id;
  const feedbackUser = me?.user.id;
  const canRate = Boolean(
    feedbackId && feedbackUser && me?.companies.some((c) => c.id === report?.company_id)
  );
  const feedbackQuery = useQuery({
    queryKey: ["insight-feedback", feedbackUser, feedbackId],
    enabled: canRate,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      api<FeedbackState>(`/api/v2/feedback/${encodeURIComponent(feedbackId!)}`, { signal }),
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
    onMutate: (vote) =>
      queryClient.cancelQueries({
        queryKey: ["insight-feedback", vote.login, vote.insightId],
      }),
    onSuccess: (result, vote) => {
      queryClient.setQueryData(["insight-feedback", vote.login, vote.insightId], result);
      const affected = ["feed", "portfolio", "portfolio-matrix", "quality-dashboard"];
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) => affected.some((key) => key === queryKey[0]),
      });
      showToast("Оценка сохранена");
    },
    onError: (err, vote) => {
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
