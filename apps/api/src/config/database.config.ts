import { registerAs } from '@nestjs/config';
import { z } from 'zod';

const schema = z.object({
  url: z.string(),
});

export default registerAs('database', () => {
  return schema.parse({
    url: process.env.DB_URL,
  });
});
