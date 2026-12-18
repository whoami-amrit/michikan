import { z } from 'zod';

import { emailSchema, nameSchema } from '../../common.zod';

const schema = z.object({
  name: nameSchema,
  email: emailSchema,
});

export { schema as CreateUserDto };
