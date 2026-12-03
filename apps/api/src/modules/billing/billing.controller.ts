import { CurrentUser } from '@common/decorators/current-user.decorator';
import { Public } from '@common/decorators/public.decorator';
import type { IJwtAccessPayload } from '@common/types/jwt-payload.interface';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import {
  CreateCheckoutSessionSchema,
  ICheckoutSessionResponse,
  ICustomerPortalResponse,
} from 'shared';

import { IWebhookHeaders } from '@/infra/payments/dodo-payments.service';

import { BillingService } from './billing.service';

class CreateCheckoutSessionDto extends createZodDto(CreateCheckoutSessionSchema) {}

function readWebhookHeader(req: Request, name: keyof IWebhookHeaders): string {
  const value = req.headers[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new UnauthorizedException('Invalid webhook signature');
  }
  return value;
}

@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  createCheckoutSession(
    @CurrentUser() user: IJwtAccessPayload,
    @Body() dto: CreateCheckoutSessionDto,
  ): Promise<ICheckoutSessionResponse> {
    return this.billingService.createCheckoutSession(user.sub, dto);
  }

  @Post('portal')
  @HttpCode(HttpStatus.OK)
  createCustomerPortalSession(
    @CurrentUser() user: IJwtAccessPayload,
  ): Promise<ICustomerPortalResponse> {
    return this.billingService.createCustomerPortalSession(user.sub);
  }

  @Public()
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async handleWebhook(@Req() req: RawBodyRequest<Request>): Promise<{ received: boolean }> {
    if (!req.rawBody) {
      throw new BadRequestException('Missing raw request body');
    }

    const headers: IWebhookHeaders = {
      'webhook-id': readWebhookHeader(req, 'webhook-id'),
      'webhook-signature': readWebhookHeader(req, 'webhook-signature'),
      'webhook-timestamp': readWebhookHeader(req, 'webhook-timestamp'),
    };

    await this.billingService.handleWebhook(req.rawBody.toString('utf8'), headers);
    return { received: true };
  }
}
