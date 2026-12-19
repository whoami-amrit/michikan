import { Public } from '@common/decorators/public.decorator';
import { Controller, Get } from '@nestjs/common';

import { AppService } from './app.service';
import { IHealthCheckResponse } from './types';

@Public()
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  getHealth(): Promise<IHealthCheckResponse> {
    return this.appService.checkHealth();
  }
}
