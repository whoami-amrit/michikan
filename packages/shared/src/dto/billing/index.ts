import { z } from 'zod';

export const BILLING_PLANS = ['pro'] as const;

export const CreateCheckoutSessionSchema = z.object({
  plan: z.enum(BILLING_PLANS),
});

export type BillingPlanSlug = (typeof BILLING_PLANS)[number];

export interface ICreateCheckoutSessionDto extends z.infer<typeof CreateCheckoutSessionSchema> {}
