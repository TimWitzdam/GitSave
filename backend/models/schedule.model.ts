import { z } from "zod";

export const postScheduleRequest = z.object({
  name: z.string(),
  repository: z.string(),
  every: z.number(),
  timespan: z.enum(["minutes", "hours", "days"]),
  private: z.string().nullable(),
  accessTokenId: z.string().nullable(),
  keepLast: z.number(),
});

export const putScheduleRequest = z.object({
  name: z.string(),
  repository: z.string(),
  every: z.number(),
  timespan: z.enum(["minutes", "hours", "days"]),
  accessTokenId: z.string().regex(/^\d+$/).nullable().optional(),
  keepLast: z.number(),
});
