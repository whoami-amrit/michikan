import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { DodoPaymentsService } from './dodo-payments.service';

@Module({
  imports: [ConfigModule],
  providers: [DodoPaymentsService],
  exports: [DodoPaymentsService],
})
export class PaymentsModule {}
