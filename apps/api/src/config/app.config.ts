import { registerAs } from '@nestjs/config';
import { z } from 'zod';

const guestAiAnalysisUngatedUntilSchema = z
  .string()
  .trim()
  .transform((value) => {
    const normalized = value.toLowerCase();
    if (normalized === 'disabled' || normalized === 'false' || normalized === '0') {
      return 'disabled';
    }
    return value;
  })
  .refine((value) => value === 'disabled' || !Number.isNaN(Date.parse(value)), {
    message: 'GUEST_AI_ANALYSIS_UNGATED_UNTIL must be a valid ISO timestamp or "disabled"',
  })
  .optional();

const schema = z.object({
  jwtSecret: z.string().min(32),
  renderOutputPath: z.string().default('/tmp/michi-renders'),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  env: z.enum(['development', 'production', 'test']).default('production'),
  hostname: z.string(),
  port: z.string(),
  guestAiAnalysisUngatedUntil: guestAiAnalysisUngatedUntilSchema,
});

export interface IAppConfig extends z.infer<typeof schema> {}

export default registerAs('app', () => {
  const rawGuestAiAnalysisUngatedUntil = process.env.GUEST_AI_ANALYSIS_UNGATED_UNTIL?.trim();

  return schema.parse({
    jwtSecret: process.env.JWT_SECRET,
    renderOutputPath: process.env.RENDER_OUTPUT_PATH ?? '/tmp/michikan-renders',
    logLevel: process.env.LOG_LEVEL,
    env: process.env.ENV,
    hostname:
      process.env.HOSTNAME === 'localhost'
        ? `${process.env.HOSTNAME}:${process.env.API_PORT}`
        : process.env.HOSTNAME,
    port: process.env.API_PORT,
    guestAiAnalysisUngatedUntil:
      rawGuestAiAnalysisUngatedUntil && rawGuestAiAnalysisUngatedUntil.length > 0
        ? rawGuestAiAnalysisUngatedUntil
        : undefined,
  });
});
