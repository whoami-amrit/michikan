import { registerAs } from '@nestjs/config';
import { z } from 'zod';

const TEST_PRO_PRODUCT_ID = 'pdt_0NtFBLbXal7jMBZyYG0Aa';

const schema = z
  .object({
    apiKey: z.string().default(''),
    webhookKey: z.string().default(''),
    environment: z.enum(['test_mode', 'live_mode']).default('test_mode'),
    proProductId: z.string().min(1),
    appUrl: z.string().min(1),
  })
  .superRefine((val, ctx) => {
    if (val.environment === 'live_mode' && val.proProductId === TEST_PRO_PRODUCT_ID) {
      ctx.addIssue({
        code: 'custom',
        path: ['proProductId'],
        message: 'DODO_PAYMENTS_PRO_PRODUCT_ID must not use the test product ID in live_mode',
      });
    }
  });

export interface IPaymentsConfig extends z.infer<typeof schema> {}

function resolveAppUrl(): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }

  if (process.env.ENV === 'development') {
    return 'http://localhost:5173';
  }

  const hostname = process.env.HOSTNAME?.trim();
  if (hostname) {
    return `https://${hostname.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  }

  return 'http://localhost:5173';
}

export default registerAs('payments', () => {
  const environment =
    process.env.DODO_PAYMENTS_ENVIRONMENT === 'live_mode' ? 'live_mode' : 'test_mode';
  const configuredProProductId = process.env.DODO_PAYMENTS_PRO_PRODUCT_ID?.trim();
  const proProductId =
    environment === 'live_mode'
      ? (configuredProProductId ?? '')
      : configuredProProductId && configuredProProductId.length > 0
        ? configuredProProductId
        : TEST_PRO_PRODUCT_ID;

  return schema.parse({
    apiKey: process.env.DODO_PAYMENTS_API_KEY ?? '',
    webhookKey: process.env.DODO_PAYMENTS_WEBHOOK_KEY ?? '',
    environment,
    proProductId,
    appUrl: resolveAppUrl(),
  });
});
