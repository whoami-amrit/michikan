import { ALLOW_UNVERIFIED_TAG } from '@common/constants';
import { SetMetadata } from '@nestjs/common';

export const AllowUnverified = () => SetMetadata(ALLOW_UNVERIFIED_TAG, true);
