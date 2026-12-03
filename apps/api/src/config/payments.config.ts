import { registerAs } from '@nestjs/config';
import { z } from 'zod';

const schema = z.object({
  apiKey: z.string().default(''),
  webhookKey: z.string().default(''),
  environment: z.enum(['test_mode', 'live_mode']).default('test_mode'),
  proProductId: z.string().min(1).default('pdt_0NtFBLbXal7jMBZyYG0Aa'),
  appUrl: z.string().min(1),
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
  const configuredProProductId = process.env.DODO_PAYMENTS_PRO_PRODUCT_ID?.trim();

  return schema.parse({
    apiKey: process.env.DODO_PAYMENTS_API_KEY ?? '',
    webhookKey: process.env.DODO_PAYMENTS_WEBHOOK_KEY ?? '',
    environment: process.env.DODO_PAYMENTS_ENVIRONMENT === 'live_mode' ? 'live_mode' : 'test_mode',
    proProductId:
      configuredProProductId && configuredProProductId.length > 0
        ? configuredProProductId
        : 'pdt_0NtFBLbXal7jMBZyYG0Aa',
    appUrl: resolveAppUrl(),
  });
});
