export const recommendationQueryKeys = {
  context: (userId: string) => [userId, 'tool-recommendation-context'] as const,
};
